# Dépendances : délai de maturité, audit, OpenTelemetry, peer dependencies et scripts d'installation

Ce que le dépôt fait pour qu'une version de dépendance **fraîchement publiée** n'entre pas dans l'application avant d'avoir été éprouvée, pour que les dépendances qui ont un avis de sécurité connu se voient, pour que les paquets OpenTelemetry restent dans ce que `@vercel/otel` supporte, pour qu'aucun paquet ne soit installé hors des versions que ses dépendants déclarent supporter, et pour qu'aucun code d'une dépendance ne s'exécute à l'installation. Tout est dans le dépôt : aucun réglage de GitHub ni de compte externe n'est en jeu.

## Le délai de maturité : 3 jours

Les versions compromises d'un paquet sont en général trouvées et retirées du registre en quelques heures. Attendre quelques jours avant d'adopter une version laisse ce temps.

| Où                                                 | Réglage                                                                | Effet                                                                                                                                                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm-workspace.yaml`                              | `minimumReleaseAge: 4320` (**minutes** : 3 jours)                      | pnpm n'installe pas une version publiée il y a moins de 3 jours, dépendances indirectes comprises. Le réglage est strict : sans version assez ancienne, l'installation **échoue** au lieu de prendre une plus récente. |
| `.github/dependabot.yml`, chaque écosystème        | `cooldown` : `default-days: 3` (et `semver-major-days: 7` pour npm)    | Dependabot ne propose une version que 3 jours après sa publication (7 pour une version majeure de npm).                                                                                                       |

Les deux délais sont égaux exprès : une mise à jour proposée par Dependabot passe le contrôle de pnpm. Le `cooldown` ne s'applique **qu'aux mises à jour de version**, pas aux mises à jour de sécurité (documentation de Dependabot) : un correctif de sécurité n'est donc pas retardé par Dependabot.

**Ce que pnpm contrôle aussi** : le fichier de verrouillage (`pnpm-lock.yaml`). `pnpm install --frozen-lockfile` (celui de la CI et de Vercel) refuse un fichier qui contient une version plus jeune que le délai, et le dit : `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, suivi de chaque `paquet@version`, de sa date de publication et de la limite. Vérifié en local sur le fichier actuel : il passe à 3 jours (« Lockfile passes supply-chain policies ») et échoue avec un délai plus long, en nommant les entrées refusées.

## Faire entrer une version urgente malgré le délai

Cas : un correctif de sécurité, ou un correctif d'un défaut qui touche l'application, publié il y a moins de 3 jours. L'installation (et donc la CI) le refuse tant que le délai n'est pas passé, à moins d'une **exception explicite, visible et datée** :

1. Dans `pnpm-workspace.yaml`, ajouter le paquet **et sa version exacte** à `minimumReleaseAgeExclude`, avec un commentaire qui dit pourquoi et jusqu'à quand :

   ```yaml
   minimumReleaseAgeExclude:
     # Security fix of the 2026-12-26 advisory; remove after 2026-12-29.
     - example-package@1.2.3
   ```

   Avec la version exacte, seule cette version est exemptée (`1.2.4` resterait soumise au délai). Plusieurs versions : `example-package@1.2.3 || 1.2.4`.

2. Mettre à jour le paquet (`pnpm update example-package@1.2.3`, ou la PR de Dependabot) : le fichier de verrouillage change, et la PR dit pourquoi l'exception existe.
3. **Retirer la ligne** quand le délai est passé (une PR de nettoyage suffit). Une exception oubliée n'est pas dangereuse (elle ne vise qu'une version), mais elle cache que la règle a été contournée.

Une PR de Dependabot pour un correctif de sécurité récent peut donc être **rouge** (`Quality checks`, étape d'installation) tant que cette exception n'est pas ajoutée : Dependabot ne la crée pas lui-même (voir la section suivante pour le premier cas réel). Le chef de projet décide de l'urgence ; ce n'est jamais un contournement silencieux.

**Ce qu'on ne fait pas** : mettre `minimumReleaseAge: 0`, ou une liste d'exceptions par motif (`*`) : cela supprime la protection pour tout le monde.

### Dependabot et une dépendance transitive

Premier cas réel (30 et 31 décembre 2026, `minimatch`, qui n'est amenée que par d'autres paquets) : la mise à jour de sécurité de Dependabot échoue sans ouvrir de PR. Ce que dit son journal :

- une mise à jour **de sécurité** lève le délai de maturité (« `minimumReleaseAge` … is bypassed for this security update ») ;
- Dependabot demande la version la plus récente qui a plus de 3 jours (son `cooldown`), ici `minimatch` 11.0.28 ;
- pnpm ne fixe pas la version d'une dépendance transitive : il la met à ce qu'une installation neuve résoudrait, donc, le délai levé, à la toute dernière version (11.0.31, publiée deux jours plus tôt) ;
- Dependabot refuse l'écart (`dependency_file_not_resolvable`), et notre délai strict aurait de toute façon refusé cette version à l'installation.

Cela se reproduit pour toute dépendance transitive dont une version a moins de 3 jours. La correction se fait à la main dans le fichier de verrouillage, sous le délai, sans exception ni `override` : `pnpm update --depth Infinity <paquet>` résout la version la plus récente qui a plus de 3 jours, et le fichier de verrouillage corrigé ferme l'alerte. Vérifier que cette version est au moins celle qui corrige l'avis (« Fixed in » de `pnpm audit`) ; sinon, voir la section précédente.

### `glob` reste en version 14

Deux avis sont ouverts sur `glob` 14.0.9 (corrigés à partir de la 15.0.14 ; aucune version 14.x n'a de correctif). Les deux paquets qui l'amènent demandent la version 14 : `@sentry/bundler-plugins` (`^14.0.6`, y compris sa version 11.30.0 du 29 décembre 2026) et `@serwist/build` (`~14.0.6`, version 9.6.0). `glob` 14 reste donc dans le fichier de verrouillage, sans `override`.

Ce qui a été essayé (31 décembre 2026) : un `override` vers `glob` 15.0.17, sur un arbre d'essai qui ressemble à la sortie de `next build`, en appelant telles quelles les fonctions de recherche de fichiers du plugin Sentry (avec les motifs que `@sentry/nextjs` lui donne) et `getManifest` de `@serwist/build` (avec les options de `scripts/build-service-worker.mjs`). Les listes de fichiers sont identiques entre 14.0.9 et 15.0.17 (suppression des source maps après l'envoi : 15 fichiers ; fichiers à envoyer en webpack : 20 côté client, 14 côté serveur ; manifeste du _service worker_ : 23 entrées). Le filtre d'envoi du plugin Sentry 11.29.0 (`createUploadFilter`, `core/upload-filter.js`) ne fonctionne pas avec `glob` 15 : il lève `TypeError: e.isDirectory is not a function` pour chaque fichier testé.

Où ces paquets s'exécutent : au build seulement (envoi des source maps, manifeste du _service worker_, lint, commande `shadcn`), d'après le code ; rien n'est importé par `src/`. Ce n'est pas vérifié sur une image construite. La comparaison ne remplace pas le build de Vercel, seul endroit où l'envoi des source maps a lieu.

Quand cela se règle : une mise à jour de `@sentry/nextjs` et de `@serwist/build` qui amène un `glob` corrigé ferme les deux avis, sans autre changement. **Ne pas ajouter d'`override` de `glob` sans refaire cette comparaison** (listes de fichiers et filtre d'envoi du plugin, avec la version du plugin alors installée).

## L'audit en CI

Le _workflow_ **Dependency audit** (`.github/workflows/audit.yml`) regarde chaque version du fichier de verrouillage dans la base d'avis du registre npm (`pnpm audit`). Il tourne à chaque PR, à chaque push sur `main` et **une fois par semaine** (le lundi : un avis nouveau sur une version déjà présente apparaît sans qu'aucune PR ne le déclenche).

- **Informatif.** Il n'est pas dans les contrôles obligatoires de `main`, et un avis ne le fait jamais échouer : le check est vert quoi qu'il trouve. Un registre qui ne répond pas donne aussi un check vert, avec un avertissement qui dit que rien n'a été vérifié.
- **Comment lire le résultat** : ouvrir le run « Dependency audit » (onglet **Checks** de la PR, ou **Actions**). Chaque avis est une **annotation d'avertissement** « Dependency advisory (high) » (au plus 10) ; la page **Summary** du run en donne un tableau complet : gravité, paquet, version, version corrigée, « production » ou « development only » (le paquet n'est utilisé que par les outils de développement), et le lien vers l'avis. « No known vulnerability » veut dire que le fichier de verrouillage ne contient aucune version avec un avis connu **à cette date**.
- **Ce que ça envoie** : les noms et les versions du fichier de verrouillage, au registre que l'installation utilise déjà. Pas de secret, pas de compte, pas de code du dépôt ni des dépendances (le _workflow_ n'installe rien).
- **Premier audit** (26 décembre 2026, sur `main` à `18b282c`) : 857 dépendances (330 de production, 388 de développement, 198 optionnelles), **aucun avis connu**.
- **Que faire d'un avis** : le dire au chef de projet. Une version corrigée existe-t-elle (« Fixed in ») ? Est-ce du code de production ou seulement de développement ? Les mises à jour de sécurité de Dependabot (activées sur le dépôt) ouvrent d'elles-mêmes une PR quand un correctif existe ; si la version corrigée est plus jeune que 3 jours, voir la section précédente.

## OpenTelemetry : rester dans ce que `@vercel/otel` supporte

**La règle** : les versions des paquets `@opentelemetry/*` du fichier de verrouillage restent dans les bornes que `@vercel/otel` déclare en `peerDependencies`. Pour `@vercel/otel` 2.3.0 (sa dernière version au 27 décembre 2026) :

| Paquet                                                               | Versions supportées |
| -------------------------------------------------------------------- | ------------------- |
| `@opentelemetry/api`                                                 | `>=1.9.0 <2.0.0`    |
| `@opentelemetry/api-logs`, `instrumentation`, `sdk-logs`             | `>=0.200.0 <0.300.0` |
| `@opentelemetry/resources`, `sdk-metrics`, `sdk-trace-base`          | `>=2.0.0 <3.0.0`    |

**Pourquoi** : en dehors de ces bornes, pnpm ne fait qu'avertir, et aucun test de la CI n'envoie de vrais _logs_ ni de vraies _traces_ : une mise à jour au-delà (par exemple `@opentelemetry/resources` 3.x) passe toute la CI au vert, puis casse la télémétrie en production sans bruit. C'est ce qui s'est passé sur quatre PR de Dependabot (#260 à #263), toutes vertes, toutes hors bornes. Le propriétaire a décidé de laisser OpenTelemetry de côté tant que `@vercel/otel` ne suit pas.

**Ce qui l'impose** (trois pièces, qui disent la même chose) :

| Pièce                                                    | Rôle                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ignore` de `.github/dependabot.yml`, une règle par paquet | Dependabot ne propose plus les versions **au-dessus** de la borne (`versions: [">=3.0.0"]` pour `resources`, etc.). Les versions dans les bornes restent proposées : seules celles que `@vercel/otel` ne supporte pas sont cachées.                                                          |
| Groupe `opentelemetry` du même fichier                   | Les paquets `@opentelemetry/*` et `@vercel/otel` sont mis à jour **dans une seule PR**, quel que soit le type de mise à jour, et non dans le groupe `minor-and-patch`. Le jour où `@vercel/otel` élargit ses bornes, une PR apporte les deux.                                                |
| `scripts/check-otel-peers.mjs`, joué par `pnpm test`     | **Le filet de la CI.** Il lit le fichier de verrouillage seul (sans réseau, sans installation) : les bornes viennent de l'entrée `@vercel/otel` du fichier, et chaque version installée d'un paquet que cette entrée nomme doit y rester. Sinon `Quality checks` échoue et le test nomme le paquet. |

Le contrôle ne dépend donc pas de la liste de `dependabot.yml` : une PR qui n'est pas de Dependabot (une mise à jour à la main, un `pnpm add`) est arrêtée de la même façon. Il échoue aussi, par prudence, si `@vercel/otel` n'est plus dans le fichier, s'il y est en deux versions ou s'il ne déclare plus de paquet OpenTelemetry : dans ces cas il n'a plus de borne à tenir, et il faut le revoir. Pour le jouer à la main : `node scripts/check-otel-peers.mjs` lit le fichier de verrouillage du dépôt ; pour en contrôler un autre (celui d'une PR, par exemple, lu avec `git show <commit>:pnpm-lock.yaml`), le donner sur l'entrée standard : `node scripts/check-otel-peers.mjs --stdin < autre-pnpm-lock.yaml`. Le script ne prend aucun chemin en argument. Code de sortie 1 en cas d'écart.

**Mises à jour de sécurité** : la documentation de Dependabot dit que les règles `ignore` valent pour les mises à jour de version **et** de sécurité ; elle ne précise pas si une règle `versions` s'applique aussi aux mises à jour de sécurité (à constater sur un cas réel). Les règles ci-dessus ne cachent que les versions hors bornes : un correctif de sécurité **dans** les bornes (par exemple `@opentelemetry/resources` 2.12.3) n'est pas visé. Un correctif qui n'existerait qu'au-delà des bornes ne serait de toute façon pas installable sans casser `@vercel/otel` : voir le cas urgent ci-dessous. L'audit (section précédente) montre l'avis dans les deux cas.

**Si une PR échoue sur ce contrôle** : ne pas la fusionner. Une version dans les bornes existe-t-elle ? La demander à la main (`pnpm update` d'une version précise). Éviter la commande `@dependabot ignore` dans un commentaire de PR : elle enregistre un réglage hors du dépôt, qu'aucun fichier ne montre et que « lever la règle » ci-dessous ne retire pas.

### Un plafond plus bas pour `@opentelemetry/api`

Une règle `ignore` de plus que celles de `@vercel/otel` : `@opentelemetry/api` **`>=1.10.0`**, alors que `@vercel/otel` accepte jusqu'à `<2.0.0`. Le plafond ne vient pas de `@vercel/otel` mais des paquets du SDK installés (`core`, `resources`, `sdk-logs`, `sdk-metrics`, `sdk-trace`, `sdk-trace-base`), qui déclarent tous en peer `@opentelemetry/api` **`<1.10.0`** (de `>=1.0.0` à `>=1.9.0` selon le paquet). Une `api` 1.10 directe serait liée à eux, hors de leur borne : sur la PR #260 (qui la proposait), `pnpm peers check --lockfile-only` nomme les six paquets. Ce que cela casserait à l'exécution n'est pas mesuré ; la CI, elle, ne le verrait pas, comme pour les PR #260 à #263. Le contrôle de la CI de la section précédente ne le voit pas non plus : `api` 1.10 est dans les bornes de `@vercel/otel`. Seule la règle `ignore` retient donc Dependabot ; une mise à jour à la main passerait.

**Pour savoir si le plafond a été levé** : lire les peers du SDK installé, sans réseau. Dans `pnpm-lock.yaml`, l'entrée de `@opentelemetry/sdk-trace-base@<version>` (section `packages:`) donne `peerDependencies`, et `pnpm view @opentelemetry/sdk-trace-base@<version-plus-récente> peerDependencies` (lecture du registre public) dit ce que dit la version suivante. Une montée de version du SDK n'est utile que si ses peers acceptent `api` 1.10 ou plus. Une fois levé : retirer ou relever `>=1.10.0` dans `.github/dependabot.yml`, et mettre à jour cette section.

**Une seconde copie d'`api` (1.10.0) est déjà dans le fichier de verrouillage, et ce n'est un écart pour personne.** Les paquets `@opentelemetry/api-logs` 0.223.0 et 0.223.3 déclarent `@opentelemetry/api` comme dépendance **propre** (`^1.3.0`, pas un peer) ; pnpm l'a résolue à la version la plus haute au moment de l'installation (1.10.0) au lieu de réutiliser notre 1.9.1. Dans la section `snapshots:`, tous les paquets du SDK, `@vercel/otel` et `@sentry/opentelemetry` sont liés à la 1.9.1 : aucun peer n'est hors borne, et `pnpm peers check` ne signale rien d'OpenTelemetry sur `main`. Deux copies de `api` dans l'arbre sont donc normales ici ; que les deux cohabitent proprement à l'exécution n'a pas été mesuré (à constater : les traces et les _logs_ arrivent toujours dans Sentry).

### Lever la règle

Le moment : une version de `@vercel/otel` dont les `peerDependencies` couvrent les versions voulues (à lire sur la page du paquet, ou dans `pnpm view @vercel/otel peerDependencies`).

1. Fusionner la PR de Dependabot qui monte `@vercel/otel` (le groupe `opentelemetry` la propose seule tant que les `ignore` cachent le reste). Le contrôle de la CI suit : il lit les nouvelles bornes dans le fichier de verrouillage, sans rien à changer.
2. Dans `.github/dependabot.yml`, remonter les seuils des règles `ignore` d'OpenTelemetry aux nouvelles bornes, ou les **retirer** si `@vercel/otel` supporte désormais tout. Dependabot propose alors, dans une seule PR du groupe `opentelemetry`, les versions devenues supportées.
3. Mettre à jour le tableau de bornes de cette section.

**Cas urgent** (correctif de sécurité hors bornes) : le dire au chef de projet. Choix possibles, du plus prudent au moins prudent : attendre la version de `@vercel/otel` qui suit, mesurer la télémétrie sur une version précise avant de décider, ou accepter l'écart pour une version précise. Le contrôle de la CI n'a pas d'exception volontaire : l'écart se décide dans une PR visible qui modifie le script ou le test, jamais par un contournement silencieux.

## Peer dependencies : aucun écart non décidé

**La règle** : un paquet déclare, en `peerDependencies`, avec quelles versions d'un autre paquet il fonctionne (`eslint-plugin-react` : ESLint 3 à 9). Le fichier de verrouillage ne contient aucun paquet installé **hors** de ces bornes, sauf écart **accepté, justifié et daté** dans `scripts/peer-exceptions.json`.

**Pourquoi** : hors des bornes, pnpm installe quand même et n'écrit qu'un avertissement que la CI ne lit pas. Une PR de mise à jour (Dependabot ou non) peut donc être verte alors qu'elle installe un ensemble que ses propres paquets ne déclarent pas supporter, et ce qui casse ne se voit qu'à l'exécution. C'est ce qui s'est passé avec OpenTelemetry (section précédente).

**Le contrôle** : `scripts/check-peers.mjs`, joué par `pnpm test` (donc par `Quality checks`, sans étape ni contrôle obligatoire de plus). Il lance `pnpm peers check --lockfile-only --json`, qui lit le fichier de verrouillage seul (sans réseau, sans installation, sans rien changer) et lit les bornes écrites à la façon de npm (`^2 || ^3`, `>=1.3.0 <1.10.0`…), puis compare ce qu'il trouve à la liste d'exceptions :

| Cas                                                                   | Résultat                                                                        |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Un écart (version installée hors de la borne) qui n'est pas listé     | **Échec**, avec le message ci-dessous.                                          |
| Une exception listée dont l'écart n'existe plus                       | **Échec** : retirer l'entrée (la liste ne doit pas vieillir).                   |
| Un peer **obligatoire** absent, ou un conflit entre peers             | **Échec**, sans exception possible : corriger les dépendances.                  |
| Une exception utilisée dont la date de revue est passée               | **Avertissement** seulement (texte « Warning: … » dans la sortie), pas d'échec. |
| Un peer **optionnel** absent                                          | Rien (pnpm ne le signale pas). Un peer optionnel installé hors borne échoue.    |

**Lire un échec** : le message dit, pour chaque écart, le paquet qui déclare la borne, sa version, le paquet concerné, la borne et la version installée :

```text
1. eslint-plugin-example@1.2.3 supports "eslint" ^9, and the lockfile installs 10.17.0.
```

Ici, `eslint-plugin-example` 1.2.3 ne supporte qu'ESLint 9, et le fichier de verrouillage installe ESLint 10.17.0. Les écarts viennent le plus souvent d'une PR de Dependabot qui monte une version majeure d'un côté seulement. Dans l'ordre : (1) une version **dans** la borne existe-t-elle ? la demander à la main plutôt que la version majeure ; (2) le dépendant a-t-il une version plus récente qui supporte la nouvelle (`pnpm view <dépendant> peerDependencies`) ? la mettre à jour dans la même PR ; (3) sinon, attendre, ou accepter l'écart (ci-dessous). Pour jouer le contrôle à la main : `node scripts/check-peers.mjs` lit le fichier de verrouillage du dépôt ; pour en contrôler un autre (celui d'une PR, par exemple, lu avec `git show <commit>:pnpm-lock.yaml`), le donner sur l'entrée standard : `node scripts/check-peers.mjs --stdin < autre-pnpm-lock.yaml`. Le script ne prend aucun chemin en argument. Codes de sortie : 0 (rien à dire), 1 (échec du contrôle), 2 (le contrôle n'a pas pu tourner : pnpm absent, sortie illisible, liste d'exceptions mal formée ; jamais un faux « vert »).

**Accepter un écart** : ajouter une entrée à `scripts/peer-exceptions.json`, dans la PR qui crée l'écart (le chef de projet décide) :

```json
{
  "dependent": "eslint-plugin-example",
  "peer": "eslint",
  "installedMajor": 10,
  "reason": "Pourquoi l'écart est sans danger, et ce qui permettra de le retirer.",
  "reviewBy": "2027-03-27"
}
```

- `dependent` : le paquet qui déclare la borne (celui du message, avant le `@`) ; `peer` : le paquet installé hors borne ; `installedMajor` : la version **majeure** installée. L'exception ne couvre pas la majeure suivante : ESLint 11 sera un nouvel écart à décider. Une montée mineure ou corrective (10.17 → 10.18) ne change rien. La version du dépendant n'est pas dans la clé : une nouvelle version qui a le même écart reste couverte ; dès qu'elle le supprime, l'entrée devient inutile et le contrôle échoue (voir le tableau).
- `reason` : en une ou deux phrases, pourquoi l'écart est accepté (qu'est-ce qui a été constaté) et la condition pour retirer l'entrée. Elle est reprise dans le message quand l'entrée devient inutile.
- `reviewBy` : une date `AAAA-MM-JJ`, **trois mois** au plus après l'ajout. Passée, le contrôle avertit sans échouer : relire l'écart (le dépendant a-t-il suivi ?), puis repousser la date ou retirer l'entrée.
- Le fichier est vérifié à chaque exécution : une entrée sans raison, sans date ou mal datée fait échouer le contrôle avec le numéro de l'entrée.

**Départ** : les trois écarts de `main` au 27 décembre 2026. Le projet utilise ESLint 10 ; `eslint-config-next` 16.5.3 amène `eslint-plugin-import`, `eslint-plugin-jsx-a11y` et `eslint-plugin-react`, qui déclarent ESLint 9 au plus. `pnpm lint` passe avec cet ensemble ; revue au 27 mars 2027.

**À ne pas faire** : régler `allowedVersions` ou `peerDependencyRules` dans `pnpm-workspace.yaml` pour faire taire un écart. Cela cache l'écart au contrôle sans trace de la raison ni de la date ; l'exception, elle, est visible, justifiée et datée.

**Ce que cela coûte** : une PR qui monte une version majeure d'un côté seulement (Dependabot, par exemple) échoue tant que le dépendant ne suit pas ; il faut une petite PR (une exception, ou une mise à jour groupée), ou attendre. C'est voulu : c'était déjà un écart, mais invisible. Un changement de la **forme** de la sortie JSON de pnpm (non documentée à ce jour : la page de `pnpm peers` dit seulement « Print the issues in JSON format ») fait échouer le test sur le fichier d'exemple lors d'une montée de pnpm : la PR de pnpm doit alors adapter `collectIssues` dans le script.

**Rapport avec le contrôle d'OpenTelemetry** : ce contrôle général aurait arrêté chacune des quatre PR de Dependabot #260 à #263 (vérifié sur leurs fichiers de verrouillage : il nomme les paquets `@opentelemetry/*` hors borne), et la PR #260 aussi pour `@opentelemetry/api` 1.10, que celui d'OpenTelemetry ne voit pas. Il ne le remplace pourtant pas tout à fait : `scripts/check-otel-peers.mjs` (section précédente) refuse **toute** version installée hors des bornes de `@vercel/otel`, même une seconde copie qui ne sert pas de peer à `@vercel/otel`, et n'a pas de liste d'exceptions ni besoin de pnpm. Les deux sont gardés ; le second pourra être retiré si le premier suffit, sur décision du chef de projet.

## L'image Postgres de la CI

`ci/postgres/Dockerfile` épingle l'image des jobs de la CI par son _digest_ (`postgres:17.12@sha256:…`) ; `.github/scripts/start-postgres.sh` la construit et la démarre. Dependabot (écosystème `docker`, `.github/dependabot.yml`) la surveille chaque lundi à 07:00 (Europe/Paris), avec le même `cooldown` de 3 jours que le reste, et propose deux sortes de PR : une **version 17.x plus récente**, ou un **nouveau _digest_ de la même étiquette** (l'image a été reconstruite : la PR est alors titrée « bump postgres from 17.12 to 17.12 », ce qui est normal). **La version majeure reste ignorée** (`ignore` de `semver-major`) : passer à Postgres 18 est une décision à part, avec le choix de l'hébergement (`docs/deployment.md` : Neon utilise Postgres 18, la CI Postgres 17.12).

**Pourquoi ce dossier n'est pas sous `.github/`** (ticket #304). Le Dockerfile était dans `.github/postgres/`. Dependabot y trouvait bien la mise à jour (même version, nouveau _digest_) mais échouait à **créer sa PR** : `POST …/create_pull_request` répondait `400 « The request contains invalid or unauthorized changes »`, que Dependabot affiche comme `dependency_file_not_supported`. Les quatre runs « docker in /.github/postgres » du 26 au 28 décembre 2026 ont le même échec, à la même étape ; les deux runs précédents (20 et 21 décembre) étaient verts parce qu'il n'y avait alors rien à proposer (les deux disent « Skipping tag 17.12 due to cooldown period », puis « No update needed »). Aucune PR de cet écosystème n'avait donc jamais été créée : ce n'est pas une régression de la configuration, c'est le premier cas où il y avait quelque chose à proposer.

La **cause probable** est que l'API de création de PR de Dependabot refuse de modifier un fichier sous `.github/` pour un écosystème autre que `github-actions` (le dossier est protégé et seul cet écosystème reçoit la portée nécessaire). C'est ce que décrit un ticket public de Dependabot (`dependabot/dependabot-core#15237`, ouvert, avec le même message pour `npm` et `docker` sous `.github/actions/` ; `#17252` pour `bun`). **À constater** : Dependabot ne documente pas cette règle ; la preuve sera la réussite du prochain run (voir ci-dessous). Le Dockerfile a donc été déplacé hors de `.github/`, et son commentaire le dit pour qu'on ne le remette pas.

**Comment savoir que c'est réparé** (sans attendre une semaine) : Dependabot relit un écosystème quand `.github/dependabot.yml` change sur `main` (on l'a vu à chaque PR qui l'a modifié). Après le merge de la PR qui déplace le dossier, un run **« docker in /ci/postgres »** apparaît dans **Actions → Dependabot Updates** (ou **Insights → Dependency graph → Dependabot**), et doit être **vert**, avec dans son log soit « Submitting postgres pull request for creation » suivi d'une PR « ci(deps): bump postgres from 17.12 to 17.12 », soit « No update needed ». S'il échoue encore avec le même `400`, la cause n'est pas celle-là : ne pas remettre le dossier sous `.github/`, ouvrir un ticket avec le log du run.

**Quand la PR arrive** : la lire comme n'importe quelle PR de Dependabot. Elle change une seule ligne du Dockerfile ; les jobs de la CI démarrent leur base avec cette image, donc `Quality checks` et `E2E tests` la testent. Une PR qui change la version **majeure** ne doit pas arriver (règle `ignore`) ; si elle arrive, la signaler au chef de projet.

## Les scripts d'installation : aucune dépendance n'a le droit d'en exécuter

Un paquet peut faire exécuter du code à l'installation (`postinstall`, etc.) : c'est la voie la plus courante des paquets compromis. pnpm ne les exécute **que pour les paquets listés à `true` dans `allowBuilds`** (`pnpm-workspace.yaml`), et fait échouer l'installation quand un paquet avec script n'est pas listé du tout (`strictDepBuilds`, actif par défaut).

Inventaire (`pnpm ignored-builds`, version de pnpm et dépendances du 26 décembre 2026) : trois paquets ont un script d'installation, **aucun n'est autorisé** (`false`) :

| Paquet                       | Ce que fait son script                                                   | Pourquoi il n'est pas autorisé, et ce qui marche sans lui                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `esbuild` (`tsx`, build du _service worker_) | `postinstall` : vérifie que le binaire de la plateforme est bien là. | Le binaire arrive comme dépendance optionnelle de la plateforme (`@esbuild/<plateforme>`), sans le script. Les scripts de la base de données et le build du _service worker_ tournent (CI et Vercel). |
| `sharp` (`next`)             | Script `build` : prépare la bibliothèque de traitement d'images.         | L'application n'utilise pas `next/image` (aucune image à optimiser côté serveur) ; la bibliothèque arrive de toute façon en binaire précompilé (`@img/sharp-*`).                                                  |
| `unrs-resolver` (ESLint)     | Script `build` : compilation du module natif. | Outil de développement seulement (`pnpm lint`) ; le binaire précompilé arrive en dépendance optionnelle (`@unrs/resolver-binding-*`).                                                                             |

**Ajouter une dépendance qui a un script** : l'installation échoue en nommant le paquet. Ne pas le passer à `true` par réflexe : lire ce que fait le script, essayer sans, et ne l'autoriser qu'avec une phrase de justification dans `pnpm-workspace.yaml` et dans ce tableau.
