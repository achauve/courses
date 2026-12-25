# Sauvegarde et restauration de la base

Ce guide est écrit pour Adrien. Il dit comment **revenir en arrière** si la base de production est abîmée (migration fautive, suppression par mégarde, import raté), et comment faire une **copie** avant une opération risquée. Il suppose le guide de déploiement ([`deployment.md`](deployment.md)) déjà suivi : la base est une base **Neon** créée depuis Vercel.

> **Ce que ce guide n'est pas.** Il a été écrit **sans ouvrir ni toucher le moindre compte** : d'après la documentation de Neon lue le 25 décembre 2026, et par un essai de `pg_dump` et `pg_restore` sur un Postgres local de test. Les noms de boutons et de menus de Neon viennent de cette documentation, **pas d'un écran vu** : tout libellé marqué _(à constater)_ est à comparer à l'écran. L'**essai réel** est à faire par vous, au dernier chapitre ; il dira ce qui diffère.
>
> Les termes techniques restent en anglais (_point-in-time restore_, _branch_, _dump_…) : ce sont ceux des écrans de Neon et des commandes.

## À retenir d'abord

1. **La base Postgres est la seule copie durable des données.** Les appareils n'en gardent qu'une copie de travail : ils ne sont **pas** une sauvegarde (un appareil qui se resynchronise reprend l'état du serveur, voir « Après une restauration : les appareils »).
2. **Neon garde de lui-même un historique, mais court sur l'offre gratuite** : d'après sa documentation, la _history window_ (la durée pendant laquelle on peut remonter dans le temps) est de **6 heures au plus** sur l'offre gratuite, 7 jours au plus sur l'offre Launch, 30 jours sur Scale. **Une erreur remarquée le lendemain n'est plus récupérable par Neon sur l'offre gratuite** : c'est pour cela que la copie à la demande (`pg_dump`) existe, et qu'on la fait **avant** une opération risquée, pas après.
3. **Les migrations s'appliquent pendant le build**, donc dès que la PR qui les contient est mergée (`pnpm build:vercel`, voir `deployment.md`). La copie de précaution se fait **avant le merge**, pas après.
4. **Une copie contient des données personnelles** (les plats, les menus, les listes de courses, les prénoms des membres ; leurs adresses n'y sont que sous forme de _HMAC_, jamais en clair, mais la copie reste personnelle). Elle ne va **jamais** dans le dépôt, ni dans un service tiers (messagerie, cloud public, ticket, conversation).
5. **L'adresse de la base ne se tape et ne se colle jamais.** Elle vit dans le presse-papiers, lue par `pbpaste` (macOS), et **seulement dans des commandes de lecture** : `pg_dump` et `psql` avec un `select`. **Jamais** dans `pg_restore`, `pnpm db:migrate`, `pnpm db:import-menus` ni dans aucune commande qui écrit : une faute de frappe y écrirait dans la production.
6. **La copie `pg_dump` est un filet de sécurité, pas une procédure de restauration de la production.** Neon sait revenir en arrière (chapitre « Restaurer à un instant donné ») ; rejouer une copie dans la production n'est **pas décrit ici** et demande une décision avec l'équipe (voir « Restaurer une copie dans la production »).

## Ce que Neon garde de lui-même

D'après la documentation de Neon (pages « Instant restore », « History window », « Backup strategies » et « Plans », lues le 25 décembre 2026) :

| | Offre gratuite (Free) | Launch | Scale |
| --- | --- | --- | --- |
| _History window_ (remonter dans le temps) | **6 heures** (et au plus 1 Go de changements gardés par projet) | 1 jour par défaut, 7 jours au plus | 1 jour par défaut, 30 jours au plus |
| _Snapshots_ (copies nommées que vous déclenchez) | 1 | 100 | 100 |
| Sauvegardes programmées | non | oui (branches racines) | oui (branches racines) |

- La fonction s'appelle **Instant restore** (aussi dite _point-in-time restore_). Elle est active sur tous les projets, sans réglage. Le réglage de la durée est dans la console : **Settings → Postgres → History window** _(à constater)_.
- **Quelle offre avez-vous ?** Le guide de déploiement (étape 2) vous fait choisir l'offre gratuite : si vous l'avez gardée, la _history window_ est de 6 heures. La base est facturée par Vercel (Marketplace) : l'offre choisie à l'installation s'applique à toutes les bases de l'installation (**Vercel → Storage → votre base → Settings** _(à constater)_). La documentation de Neon ne dit pas quelle offre Vercel propose par défaut : regardez la valeur maximale de la _History window_ dans la console de Neon, elle vous dit où vous en êtes.
- **Les chiffres de Neon changent** (durées, nombres de snapshots, limites de stockage et de branches) : les tableaux et les limites de ce guide sont ceux de la documentation du 25 décembre 2026, _à constater_ dans la page des offres de Neon avant de vous y fier.
- **Rien de tout cela n'est un export** : l'historique vit **dans** Neon. Si le compte Neon lui-même était perdu, il ne reste que vos copies `pg_dump`.
- Un projet supprimé reste récupérable **7 jours** (console : page **Projects**, bandeau, puis **Manage → Recover** _(à constater)_). Au-delà, la suppression est définitive.

## Faire une copie à la demande (`pg_dump`)

À faire **avant** : une migration qui supprime ou transforme des données, un import (`pnpm db:import-menus`), toute opération que vous ne savez pas défaire.

### Ce qu'il faut

- **Un `pg_dump` au moins aussi récent que le serveur.** `pg_dump` refuse de copier un serveur dont la version majeure est plus récente que la sienne. D'après `deployment.md` (qui reprend la documentation de Neon), une base créée par Vercel est en **Postgres 18** ; **à constater** : avec l'adresse directe de la base dans le presse-papiers (voir ci-dessous), `psql "$(pbpaste)" -Atc "select version()"` donne la version réelle. Vérifiez ensuite celle de votre outil :

  ```bash
  pg_dump --version
  ```

  Si son numéro majeur est inférieur à celui du serveur, installez des outils plus récents avec Homebrew (le paquet `libpq` apporte `pg_dump`, `pg_restore` et `psql`) :

  ```bash
  brew install libpq
  export PATH="$(brew --prefix libpq)/bin:$PATH"
  pg_dump --version
  ```

  (`export` ne vaut que pour le terminal en cours ; Homebrew ne met pas `libpq` dans le `PATH` de lui-même, d'où cette ligne.)

- **L'adresse directe de la base**, jamais celle avec _pooler_ : Neon déconseille `pg_dump` sur l'adresse avec pooler (le pooler est en mode transaction, il ne tient pas l'état de session que `pg_dump` utilise). Pour la récupérer **sans l'écrire nulle part** : exactement comme à l'étape 8 de `deployment.md` (Vercel → **Storage** → votre base Neon → **Open in Neon**, bouton **Connect**, désactivez **Connection pooling**, copiez la chaîne de connexion). Elle est maintenant dans le presse-papiers : **ne la collez nulle part**.

### La commande

Dans le terminal, **dans un dossier hors du dépôt** (voir « Où la ranger »). L'adresse est lue dans le presse-papiers par `pbpaste` : elle n'est ni tapée ni gardée dans l'historique du terminal.

```bash
pg_dump -Fc -v -d "$(pbpaste)" -f courses-2026-12-25.dump
```

`-Fc` demande le format **custom** (compressé, relisible par `pg_restore`), `-v` affiche ce qui se passe, `-f` donne le nom du fichier : mettez la **date** dans le nom. Les mêmes options sont celles de la documentation de Neon. La commande se termine sans message d'erreur ; un fichier apparaît (quelques dizaines de Ko pour une base de démonstration, davantage pour la vôtre : **notez sa taille**).

### Où la ranger

- **Hors du dépôt.** Le dossier du projet n'est pas un endroit possible : rien n'empêche git de prendre un fichier de copie qui s'y trouverait. Rangez la copie dans un dossier **ailleurs**.
- **Sur un disque chiffré** que vous maîtrisez (FileVault activé sur le Mac, ou un disque externe chiffré). **Pas** dans un service tiers : messagerie, ticket, conversation, dossier synchronisé avec un cloud public ou partagé.
- **Gardez peu de copies, et supprimez les vieilles** : une copie est une deuxième exposition des données personnelles.
- Notez, à côté (dans le nom du fichier ou un fichier `.txt` voisin), **la date, la raison, et la version de l'application déployée** (le numéro de commit affiché par Vercel).

### La relire, pour s'assurer qu'elle est bonne

Une copie qu'on n'a jamais relue n'est pas une sauvegarde. Deux niveaux :

1. **Voir ce qu'elle contient**, sans toucher à aucune base :

   ```bash
   pg_restore --list courses-2026-12-25.dump | head -30
   ```

   La liste doit nommer les tables du modèle (`dishes`, `meal_dishes`, `shopping_items`, `sync_journal`, `schema_migrations`…).

2. **La restaurer dans une base à part** et compter les lignes. Il faut un Postgres sans importance : un Postgres local, ou **une base vide d'un autre projet Neon de test** (jamais la production). Avec un Postgres local, base vide `courses_copie` :

   ```bash
   createdb courses_copie
   pg_restore --no-owner --no-acl -d courses_copie courses-2026-12-25.dump
   psql courses_copie -c "select count(*) from dishes"
   ```

   `--no-owner --no-acl` évitent que la restauration cherche le rôle propriétaire de la base de production, qui n'existe pas ailleurs. **Un message** peut apparaître et n'est pas une panne : si votre serveur de test est plus ancien que votre `pg_dump`, `pg_restore` signale « unrecognized configuration parameter "transaction_timeout" » et termine par « errors ignored on restore: 1 » (un `pg_dump` plus récent que le serveur de test) ; les données sont là. Lisez tout autre message.

## Avant chaque migration qui supprime ou transforme des données

Une migration fusionnée **n'est jamais modifiée** : on en ajoute une nouvelle. Et elle s'applique **dès le déploiement** de la version qui la contient. Donc, avant de **merger** une PR qui contient une migration qui supprime une colonne, une table ou des lignes, ou qui réécrit des données (`update`, `delete`, `alter … type`) :

1. **La copie** : `pg_dump` comme ci-dessus, **avant le merge**. Nommez-la d'après la PR. Ce qui est écrit entre la copie et le déploiement n'y est pas : faites-la au plus près du merge.
2. **Un _snapshot_ Neon**, si votre offre en permet un (1 sur l'offre gratuite, 100 sur les offres payantes) : un point de restauration **nommé**, qui ne dépend pas de la _history window_ _(menu **Backup & Restore** → **Snapshots**, à constater)_. Sur l'offre gratuite, la limite est de 1.
3. **Noter l'état** : l'heure exacte, et quelques nombres de lignes avec la valeur du compteur de synchronisation. Ce sont des requêtes en **lecture seule** (même adresse directe, toujours dans le presse-papiers) :

   ```bash
   psql "$(pbpaste)" -Atc "select count(*) from dishes" -c "select last_value from sync_version_seq"
   ```

   Ce sont les chiffres à retrouver après une restauration (voir « Après une restauration »).
4. **Vérifier que la migration reste compatible avec la version précédente de l'application** (règle de `deployment.md` : ajouter d'abord, supprimer dans une version suivante) : sinon un retour arrière de la version laisserait une application qui ne comprend plus la base.
5. **Prévenir les personnes** qui utilisent l'application, et choisir un moment calme.
6. Après le déploiement, **regarder** que l'application répond et que les nombres sont ceux attendus.

## Restaurer à un instant donné (Neon)

Il y a **deux** façons, de la plus douce à la plus lourde. **Commencez toujours par la première.**

### A. Voir les données d'avant, sans rien changer (une _branch_ à un instant passé)

Sert à répondre à « ça existait-il hier à 10 h ? » et à **récupérer quelques lignes** par une requête SQL, sans toucher à la production. D'après la documentation de Neon _(à constater)_ :

1. Console de Neon, projet de la base. Menu **Branches** → **New branch**.
2. Choisissez la branche parente (la branche de production), puis **Branch data and schema from a past point in time**.
3. Choisissez la date et l'heure, **dans la _history window_** (6 heures sur l'offre gratuite).
4. **Create**. Une branche créée ainsi dans la console est **supprimée automatiquement après 1 jour** par défaut (réglable dans la même fenêtre).
5. La nouvelle branche a **sa propre adresse de connexion** (bouton **Connect**, en choisissant cette branche ; désactivez **Connection pooling** pour l'adresse directe). Interrogez-la avec `psql`. La production n'a **pas bougé**.
6. Quand c'est fini : menu **Branches** → la branche → **⋮** → **Delete** (suppression définitive). Sur l'offre gratuite, un projet est limité à 10 branches et 1 Go : ne laissez pas de branche traîner.

Neon propose aussi **Time Travel** (requêtes en lecture seule sur un instant passé depuis le **SQL Editor** : icône d'horloge, choix de l'heure, **Run**) _(à constater)_ : plus rapide quand on veut seulement lire.

### B. Remettre la base de production dans l'état d'un instant passé (Instant restore, en place)

C'est **destructeur** : tout ce qui a été écrit **après** l'instant choisi disparaît de la base, schéma compris. D'après la documentation de Neon _(à constater)_ :

1. Console de Neon → le projet → la branche de production → **Postgres database** → **Backup & Restore** → **Restore from history**.
2. Onglet **From history**, choisissez l'instant (ou son LSN). **Next**. Une fenêtre de confirmation s'ouvre.
3. **Restore**. L'opération dure quelques secondes.

Ce que fait Neon, d'après sa documentation :

- Toutes les bases de la branche sont remises dans l'état choisi, **données et schéma**.
- Une **branch de sauvegarde** est créée automatiquement avec l'état d'**avant** la restauration, nommée `<nom_de_la_branche>_old_<date>` : **gardez-la** tant que vous n'êtes pas sûr du résultat, puis supprimez-la (elle compte dans les limites de branches et de stockage).
- **L'adresse de connexion ne change pas** (la branche garde son identifiant et son nom) : les variables de Vercel restent valables. Les connexions ouvertes sont brièvement coupées.

#### Ce que cela implique pour l'application

C'est la partie que Neon ne peut pas décider pour vous :

- **Les migrations déjà appliquées.** La table `schema_migrations` fait partie de la base : elle revient en arrière avec le reste. Après une restauration **avant** une migration, la base ne connaît plus cette migration, alors que la **version déployée** la contient et attend ce schéma : la synchronisation peut échouer (l'application signale « Synchronisation impossible »). Et **tout déploiement** (même un redéploiement, même un merge sans rapport) **rejouerait** la migration, car le build applique celles qui manquent (`pnpm db:migrate` de `build:vercel`). Donc :
  - **si la migration était fautive** : remettez d'abord en ligne la version précédente (Vercel → **Deployments** → **⋯ → Instant Rollback**, voir « Revenir en arrière » dans `deployment.md`) ; **ne redéployez rien et ne mergez rien** tant que la migration de correction n'est pas prête (une nouvelle migration, par la voie ordinaire d'une PR : on ne modifie jamais l'ancienne). Après un retour arrière, Vercel ne met plus en ligne les nouveaux merges tout seul (voir `deployment.md`) : l'étape de reprise y est décrite ;
  - **si la migration était bonne** (la restauration est due à autre chose, par exemple une suppression par mégarde) : le redéploiement de la version courante réapplique la migration, c'est voulu.
- **Les appareils.** Voir le chapitre suivant : c'est le point le plus délicat.
- **Les données saisies depuis l'instant choisi** sont perdues du serveur. Si certaines sont nécessaires, **récupérez-les avant** par la méthode A sur l'état d'avant, ou depuis la branche de sauvegarde `_old_`.

Contrôles après une restauration (en lecture seule) : `select name from schema_migrations order by name desc limit 3`, quelques nombres de lignes, `select last_value from sync_version_seq`, à comparer aux chiffres notés.

## Restaurer une copie dans la production : pas décrit ici

Quand l'historique de Neon n'existe plus (offre gratuite : au-delà de 6 heures), la copie `pg_dump` est ce qui reste. **Ce guide ne décrit volontairement pas comment la rejouer dans la production** : il faudrait créer une base vide (une branche ou un projet Neon), y restaurer la copie, puis y faire pointer l'application, alors que les variables de connexion posées par l'intégration Neon de Vercel ne se modifient pas (voir `deployment.md`, étape 2). C'est une opération à décider avec le chef de projet, **à écrire et à essayer dans un ticket à part** avant d'en avoir besoin. En attendant : **n'improvisez jamais** un `pg_restore` sur l'adresse de la production. Une copie permet déjà, sans risque, de **relire** les données d'avant (restauration dans une base de test, puis `select`) et d'en **recopier quelques lignes** à la main.

## Après une restauration : les appareils

> **Cette partie est tirée de la lecture du code** (`docs/sync.md`, `docs/auth.md`, migration `0001`) **et relue une seconde fois, indépendamment de son auteur** ; elle n'a pas été jouée sur de vrais appareils : l'essai du chapitre suivant ne la couvre pas. À constater lors de la première restauration réelle. Elle vaut **autant** après une restauration de Neon qu'après le rejeu d'une copie `pg_dump` (la copie contient aussi la valeur du compteur).

Comment la synchronisation fonctionne, ce qui compte ici :

- Chaque ligne porte un numéro de version posé par le serveur (`serverVersion`), tiré d'un **compteur global** (`sync_version_seq`) qui ne fait que croître.
- Chaque appareil retient un **curseur** : la plus haute version reçue, qui ne recule jamais. Il ne demande au serveur que les lignes de version **supérieure** à son curseur, et la réponse ne lui dit pas où en est le compteur du serveur.
- Le compteur est **dans la base** : une restauration le remet à sa valeur de l'instant choisi (à constater : Neon pourrait le laisser un peu plus haut, il est écrit à l'avance dans le journal de Postgres).

Conséquence : un appareil qui a **synchronisé après l'instant restauré** a un curseur plus haut que le compteur du serveur. Tant que le compteur n'a pas rattrapé ce curseur :

- cet appareil **ne reçoit pas** ce que les autres écrivent (les nouvelles lignes ont des versions inférieures à son curseur) ;
- il **garde des lignes que le serveur n'a plus** ; la première fois qu'on en modifie une, le serveur la rejette (« ligne inconnue ») et l'appareil la **retire**, sans explication ;
- ses versions, plus hautes que celles du serveur, peuvent faire passer pour « déjà vues » des écritures des autres : une modification ancienne peut alors **écraser** une écriture récente **sans signaler de conflit**.

Ce n'est pas une panne visible : rien n'avertit de l'écart.

**À faire, appareil par appareil (téléphones, ordinateurs), après la restauration :**

1. **Se déconnecter, puis se reconnecter.** L'avatar mène à l'écran de connexion, qui propose **Se déconnecter** (`docs/auth.md`, « Se déconnecter efface l'appareil »). La déconnexion **envoie d'abord les modifications en attente** (jusqu'à 10 secondes), **demande confirmation** si certaines ne peuvent pas partir en disant combien seraient perdues, puis **vide l'appareil** (tables, file, curseur, identifiant d'appareil). À la reconnexion par e-mail, tout revient du serveur, avec un nouvel identifiant d'appareil. Lisez la confirmation avant de valider : c'est elle qui dit ce qui sera perdu.
2. **Sur iPhone, Safari et l'application installée ont chacun leur stockage** : si les deux servent, se déconnecter dans **chacun**.
3. **Vérifier** : une modification faite sur un appareil apparaît sur l'autre, et les nombres de lignes sont ceux de l'état restauré.

Tant qu'un appareil n'a pas été reconnecté, **ne l'utilisez pas** pour modifier des données.

**Pour l'équipe, pas pour vous :** une autre voie existe, qui n'a pas été décidée : après une restauration, remonter le compteur du serveur à la plus haute valeur vue avant l'incident (`setval('sync_version_seq', …)`, d'après le chiffre noté avant l'opération). Elle rendrait la réception de nouvelles lignes à nouveau sûre, mais **écrit dans la production** et laisse les lignes fantômes sur les appareils : à décider dans un ticket. Une correction durable demanderait que la réponse de lecture donne le compteur du serveur, pour qu'un appareil détecte tout seul qu'il est en avance : ticket à ouvrir.

## L'essai réel : à faire par vous, avec ce guide

But : vérifier que le guide est juste, **sans toucher aux données de production** (aucune écriture dans la base : de la lecture, une copie, et une branche jetable, qui consomme un peu de quota Neon). Comptez 30 à 45 minutes. **Notez tout ce qui diffère du guide** (libellés, étapes manquantes, durées) : c'est le résultat de l'essai, à écrire dans le ticket #217.

**Avant de commencer** : ouvrez l'application **Terminal** (Spotlight, puis « Terminal »). Les commandes de ce guide s'y tapent. Il vous faut aussi un Postgres local pour restaurer la copie (`brew install postgresql@18` puis `brew services start postgresql@18`, _à constater_) ou une base vide d'un projet Neon **de test**. Relevez la valeur maximale de la _History window_ de votre projet (étape « Ce que Neon garde de lui-même » : **Settings → Postgres → History window** _(à constater)_). L'essai A doit se faire **dans** cette fenêtre : sur l'offre gratuite, choisissez un instant d'il y a **20 à 60 minutes**, pas plus de 6 heures.

### Essai 1 : la copie à la demande

1. `pg_dump --version` : au moins la version du serveur (`select version()`, voir plus haut). Sinon, installez-en un plus récent (voir plus haut).
2. Copiez l'adresse **directe** (Vercel → **Storage** → **Open in Neon** → **Connect** → **Connection pooling** désactivé).
3. Lancez la commande `pg_dump -Fc -v -d "$(pbpaste)" -f …` dans un dossier **hors du dépôt**. **Notez la durée** et la **taille du fichier**.
4. `pg_restore --list` sur le fichier : la liste nomme les tables.
5. Restaurez dans une **base à part** (Postgres local ou base vide d'un projet de test), comptez les lignes de `dishes` et comparez au nombre noté côté production (`psql "$(pbpaste)" -Atc "select count(*) from dishes"` avec l'adresse directe copiée de nouveau).
6. Supprimez la base de test, et **le fichier** si vous n'en avez plus besoin (il contient des données personnelles).

### Essai 2 : la branch à un instant passé (méthode A)

1. **Notez l'heure** et le nombre de lignes de `dishes` en production (même requête qu'au-dessus).
2. Console de Neon → **Branches** → **New branch** → _Branch data and schema from a past point in time_ → un instant d'il y a 20 à 60 minutes → **Create**. **Notez la durée** de création.
3. Copiez l'adresse **directe** de cette nouvelle branche (bouton **Connect**, choix de la branche) et comptez les lignes de `dishes` sur elle. Le nombre doit correspondre à l'état de la production à cet instant.
4. **Vérifiez que la production n'a pas bougé** (même nombre qu'à l'étape 1).
5. **Supprimez la branche** (**⋮ → Delete**) et vérifiez qu'elle a disparu de la liste.

### Ce qu'on ne fait **pas** à l'essai

- **Pas de restauration en place (méthode B)** sur la production : c'est destructeur, et ce n'est pas un essai. Pour la jouer sans risque, créez d'abord une branche de test **à partir** de la production, et restaurez **cette** branche-là, jamais la branche de production.
- Pas de `pnpm db:migrate`, d'import ou de déploiement sur une base de test dont l'adresse pourrait être confondue avec celle de la production : une adresse de test se reconnaît à son nom d'hôte, **vérifiez-le avant chaque commande**.

### À écrire dans le ticket

La durée de chaque essai, la taille de la copie, la valeur de la _History window_ constatée, les libellés qui ne correspondent pas à ce guide, et toute étape qui manquait. Une correction du guide suit, dans une PR.

## Ce qui n'a pas pu être vérifié sans le compte

- Tous les libellés de la console de Neon et de Vercel de ce guide _(à constater)_, et la durée de chaque opération.
- L'offre de la base créée par Vercel, et donc la _History window_ réellement disponible.
- Le comportement des appareils après une restauration (chapitre précédent) : déduit du code, pas joué.
- Que `pg_dump`, dans la version du serveur ou plus récent, prenne la base de production **sans** avertissement : l'essai de ce guide a été fait sur un Postgres local de test, pas contre Neon.

## Sources

- Neon : [Instant restore](https://neon.com/docs/postgres/backup-restore/branch-restore), [History window](https://neon.com/docs/postgres/backup-restore/history-window), [Time Travel](https://neon.com/docs/postgres/backup-restore/time-travel-assist), [Backup strategies](https://neon.com/docs/manage/backups), [Backup with `pg_dump`](https://neon.com/docs/manage/backup-pg-dump), [Plans](https://neon.com/docs/introduction/plans), [Branches](https://neon.com/docs/manage/branches), [Connection pooling](https://neon.com/docs/connect/connection-pooling), [Intégration gérée par Vercel](https://neon.com/docs/guides/vercel-managed-integration).
- Le dépôt : [`deployment.md`](deployment.md) (adresses de la base, migrations au build), [`sync.md`](sync.md) (curseur, versions), [`auth.md`](auth.md) (appareil jamais connecté).
