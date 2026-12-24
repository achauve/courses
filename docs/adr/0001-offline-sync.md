# ADR 0001 — Synchronisation hors ligne et stockage des données

- **Statut** : accepté le 2026-12-19 par Adrien (décisions au § 8, points de détail tranchés au § 9)
- **Date** : 2026-12-19
- **Ticket** : #4
- **Décisions déjà prises dont dépend cet ADR** : hébergement sur Vercel + Postgres managé (#5), connexion par lien magique envoyé par email via Resend, liste blanche de deux adresses (#6)
- **Tickets débloqués par cet ADR** : #9 (modèle de données), #10 (authentification), #8 (déploiement), #18 (mode hors ligne)

Les versions, licences et tarifs cités ont été relevés le 2026-12-19 sur les sources listées en fin de document (références entre crochets). Ce domaine bouge vite : trois des outils du ticket ont changé de statut en 2026 (voir § 4).

## 1. En bref

**Décision : option A — base locale IndexedDB avec Dexie, et une API de synchronisation maison dans les route handlers Next.js, adossée à Postgres chez Neon.**

- Elle tient **entièrement dans Vercel + un Postgres managé**, sans troisième service à héberger ou à payer. Tous les moteurs de synchro Postgres demandent au contraire un processus long (réplication logique, connexions persistantes) que les fonctions Vercel ne peuvent pas porter.
- Coût attendu : **0 €/mois** (Vercel Hobby + Neon Free). L'alternative « produit » la plus crédible, PowerSync Cloud, revient à 49 $/mois dès qu'on veut éviter la désactivation de l'offre gratuite, plus un Postgres payant.
- Le volume (quelques milliers de lignes, deux personnes) rend la synchro maison simple : journal de mutations idempotentes à l'envoi, lecture incrémentale par numéro de version au retour, détection des conflits par version et par champ.
- **Règle de conflit décidée par Adrien : rien n'est écrasé ni supprimé.** Quand deux personnes modifient le même champ du même élément sans avoir vu la modification de l'autre, la version arrivée en second est conservée dans un doublon marqué « conflit », et le foyer fait le tri à la main (§ 6.2). Seule exception : l'état coché d'un article de liste de courses, où le dernier geste gagne.
- Contrepartie : on écrit et on teste nous-mêmes le code de synchro et de détection des conflits (ordre de grandeur : 6 à 9 jours avec les tests, estimation), plus l'interface de tri des doublons.

Les décisions prises par Adrien sont au § 8, les points de détail tranchés ensuite au § 9.

## 2. Contexte et contraintes

### 2.1 Besoin

- Application pour **un seul foyer** : 2 comptes, quelques appareils (téléphones, ordinateurs).
- Usage hors ligne réel : en magasin, sans réseau, il faut pouvoir **ouvrir l'application à froid**, lire la liste de courses, cocher des articles, en ajouter, puis tout synchroniser au retour du réseau, sans perte (#18).
- Données minuscules : quelques centaines de plats, des repas par date et créneau, des listes de courses. Tout l'historique est conservé.
- Conflits réalistes : deux personnes modifient le même repas ; deux personnes cochent la même liste de courses en même temps, dont l'une hors ligne.

### 2.2 Contraintes de la plateforme web (valables pour toutes les options)

Ces points ne dépendent pas de la techno de synchro, mais ils cadrent ce qu'« hors ligne » veut dire dans un navigateur.

- **Pas de synchro en arrière-plan sur iPhone.** L'API Background Sync n'existe que dans les navigateurs Chromium ; ni Safari ni Firefox ne l'implémentent [8]. La synchro doit donc tourner **pendant que l'application est ouverte** (au lancement, au retour du réseau, au retour au premier plan). C'est une déduction de l'absence de l'API, pas une déclaration d'Apple.
- **Éviction du stockage sur iOS.** Safari efface le stockage d'un site (IndexedDB, caches, service worker) après 7 jours sans interaction. Une application **installée sur l'écran d'accueil** est exemptée de cette limite [5][7][17]. Il faut donc installer la PWA sur les iPhone, et considérer le serveur comme la seule copie durable.
- **Chargement sans réseau.** Next.js ne fournit pas de cache hors ligne ; son guide PWA renvoie vers Serwist pour cela [2]. Next.js 16 utilise Turbopack par défaut et webpack sera retiré dans la version 17 [1] : il faut la variante `@serwist/turbopack` (9.6.0, publiée le 2026-11-25) [3]. Une route App Router n'est disponible hors ligne que si elle a été mise en cache à l'installation ou déjà visitée.
- **WebSockets sur Vercel.** Ils sont disponibles depuis le 2026-10-20 [9], mais une connexion est liée à une instance de fonction et suit les mêmes limites de durée que les autres fonctions : 300 s au maximum sur l'offre Hobby, 800 s sur Pro [10]. Vercel ne peut donc pas héberger un processus de synchro permanent ni un consommateur de réplication logique.

### 2.3 Critères de comparaison

Ceux du ticket : fonctionnement hors ligne réel, gestion des conflits, sécurité et authentification, compatibilité Next.js App Router, contraintes d'hébergement sur Vercel (et portabilité vers Docker en une ligne), coût, maturité, complexité pour une petite équipe.

## 3. Comparatif synthétique

| | A. Dexie + synchro maison | B. PowerSync | B. ElectricSQL | B. Zero | C. RxDB | C. Dexie Cloud | C. CRDT (Yjs, Automerge) |
|---|---|---|---|---|---|---|---|
| Lecture et écriture hors ligne, démarrage à froid | Oui | Oui | Lecture oui ; écriture via TanStack DB (RC) | **Non** : pas d'écritures hors ligne | Oui | Oui | Oui |
| Conflits, face à la règle décidée (doublon marqué « conflit », rien d'écrasé, § 6.2) | Règle écrite par nous, côté serveur | Possible : même règle à écrire dans notre endpoint d'écriture | Possible : même règle à écrire dans notre API | Possible dans nos mutateurs serveur | Difficile : résolution côté client, par défaut le serveur gagne | **Non conforme** : fusion imposée, la dernière écriture d'une propriété gagne | **Non conforme** : fusion automatique, une valeur concurrente est écartée sans trace visible |
| Tient dans Vercel seul | **Oui** | Non : service à part | Non : conteneur à part | Non : conteneur à part | Oui (réplication HTTP) | Oui (service hébergé par l'éditeur) | Non : serveur WebSocket permanent |
| Données dans notre Postgres, en tables lisibles | Oui | Oui | Oui | Oui | Oui | **Non** (Azure, États-Unis) | Non (blobs binaires) |
| Authentification (détail au § 4.5) | Session de l'application, sans contrainte | JWT à émettre pour le service | Proxy par nos routes | Cookie ou jeton transmis | Session de l'application | Code par email intégré, ou jeton émis par nous | À écrire soi-même |
| Coût mensuel pour ce foyer | 0 € | 0 € avec désactivation après inactivité, sinon dès 49 $ + Postgres payant | Hébergement du conteneur | 30 $ (Cloud Zero) ou conteneur | 0 € (stockages rapides : 1 188 $/an) | 0 € (≤ 3 utilisateurs) | Hébergement du serveur |
| Maturité au 2026-12-19 | Dexie 4.4.7, très diffusé | SDK web GA, service 1.31 | Racheté, cloud fermé, client en RC | GA depuis mars 2026 | v17, un mainteneur | Lancé en 2024, peu diffusé | Yjs stable ; automerge-repo 3.0 sorti la veille |
| Code à écrire et à maintenir | Client + serveur de synchro | Endpoint d'écriture + règles de synchro | Écritures, file hors ligne, proxy | — | Endpoints de réplication + résolution | Très peu | Serveur, auth, projection vers SQL |
| Verdict | **Retenue** | Second choix, non retenu | Écartée | Éliminée | Écartée | Écartée | Écartée |

## 4. Analyse détaillée des options

### 4.1 Option A — IndexedDB via Dexie + API de synchro maison

**Principe.** L'interface lit et écrit uniquement dans une base IndexedDB locale (Dexie). Chaque action utilisateur écrit la donnée et ajoute, dans la même transaction locale, une *mutation* dans une file d'attente persistante. Quand le réseau est là, l'application envoie les mutations dans l'ordre à une route Next.js (`push`), puis récupère ce qui a changé côté serveur depuis sa dernière version connue (`pull`). Postgres reste la source de vérité.

- **État de Dexie.** Version 4.4.7 (2026-10-19), licence Apache-2.0, environ 3,9 millions de téléchargements npm par semaine, dépôt actif [18]. Le projet repose essentiellement sur un mainteneur principal. Les anciens modules de synchro `dexie-syncable` et `dexie-observable` ne sont plus maintenus (dernière publication en janvier 2023) [20] : on ne s'appuie pas dessus, on écrit le protocole.
- **Hors ligne.** Complet : lectures, écritures et démarrage à froid ne dépendent d'aucun appel réseau. La file de mutations survit à la fermeture de l'application.
- **Conflits.** La règle est appliquée par le serveur, dans une transaction Postgres. Elle est décrite au § 6.2 : un conflit est détecté par version et par champ, et la version arrivée en second est conservée dans un doublon marqué « conflit » ; rien n'est écrasé ni supprimé. Deux personnes qui cochent des articles différents ne sont jamais en conflit, car chaque article est une ligne.
- **Sécurité et authentification.** Les routes de synchro sont des routes ordinaires, protégées par la session de l'application. Aucun jeton supplémentaire, aucun service tiers ne voit les données. Compatible avec toute méthode de connexion, donc avec le lien magique retenu.
- **Next.js App Router.** Dexie s'utilise dans des composants client ; `useLiveQuery` ne fait rien côté serveur, sans précaution particulière [19]. Les routes de synchro sont des route handlers classiques.
- **Vercel.** Requêtes HTTP courtes, sans état : c'est exactement ce que font les fonctions Vercel. Pas de WebSocket, pas de tâche planifiée. Quasi temps réel entre deux téléphones par interrogation périodique pendant que l'écran est visible.
- **Portabilité Docker.** Identique, sans changement : une image Next.js et un Postgres.
- **Coût.** 0 € (détail au § 6.4).
- **Complexité.** Nous écrivons le protocole (file d'attente, idempotence, curseur, rejeu des mutations en attente) et ses tests. Le risque propre à cette option est le bug de synchro maison ; il est contenu par la petite taille du modèle et par des tests automatisés des scénarios de conflit.

### 4.2 Option B — Moteurs de synchro adossés à Postgres

Ces moteurs lisent le journal de réplication de Postgres et le diffusent aux clients. Tous exigent la **réplication logique** et un **processus permanent**, donc un service en dehors de Vercel.

#### PowerSync

- **État.** Service 1.31.1 (2026-12-07), SDK web `@powersync/web` 2.7.2 en disponibilité générale, hooks React en GA, dépôts actifs [21]. Le service est passé de la licence FSL à **Apache-2.0** le 2026-11-03 ; les SDK sont en Apache-2.0 [22].
- **Hors ligne.** Complet. Les données vivent dans une base SQLite locale (WebAssembly) ; les écritures passent dans une file d'envoi persistante [26]. Points d'attention sur Safari et iOS : le mode multi-onglets est limité et la documentation signale un bogue WebKit pouvant empêcher l'ouverture de la base après rechargement [28].
- **Conflits.** PowerSync ne les résout pas : **nous écrivons l'endpoint qui reçoit les écritures** et y appliquons notre règle. Sans rien faire de particulier, on obtient une dernière écriture gagne par champ dans l'ordre d'arrivée, et la suppression gagne [26]. La règle décidée au § 6.2 serait donc à écrire dans cet endpoint, exactement comme pour l'option A.
- **Authentification.** Le client présente au service un JWT signé par notre application, vérifié par clé publique (JWKS) ; durée de vie courte recommandée, renouvelée à la reconnexion [27]. Il faut donc ajouter l'émission de ces jetons à notre authentification.
- **Next.js.** Guide officiel pour l'App Router : fournisseur en composant client, fichiers WebAssembly et workers copiés dans `public` par un script d'installation, Turbopack pris en charge à partir de Next 16 [28].
- **Vercel.** Le service est un processus long qui tient un slot de réplication et des flux HTTP persistants [24] : il ne peut pas tourner dans des fonctions Vercel (déduction : la documentation ne cite pas Vercel). Deux possibilités :
  - **PowerSync Cloud.** Offre gratuite : 2 Go synchronisés par mois, 500 Mo hébergés, 50 clients simultanés, mais **désactivation après une semaine d'inactivité** (la page tarifs mentionne aussi « deux semaines » à un autre endroit) [23]. Offre Pro à partir de 49 $/mois, sans désactivation.
  - **Auto-hébergement du service ailleurs** (image Docker `journeyapps/powersync-service`, au moins 1 vCPU et 512 Mio en configuration minimale, stockage dans Postgres possible sans MongoDB) [24]. C'est un second hébergeur à administrer.
- **Postgres.** Réplication logique obligatoire. Sur Neon, tant que PowerSync est connecté, la base ne se met jamais en veille et consomme du temps de calcul en continu [25] : à la taille minimale de 0,25 CU, cela fait environ 180 CU-heures par mois, au-delà des 100 offertes (calcul de notre part) [13][14].
- **Portabilité Docker.** Bonne : service et stockage tournent en conteneurs.
- **Verdict.** Second choix. C'est le produit le plus mûr de sa catégorie et il nous éviterait d'écrire la partie « lecture » de la synchro. Mais il ajoute un service, un jeton d'authentification et un coût récurrent, sans nous dispenser d'écrire la résolution des conflits.

#### ElectricSQL

- **État.** Electric a été **racheté par Databricks le 2026-08-11** et **Electric Cloud a été fermé** (constaté fermé au 2026-09-28) [29][30]. Le moteur reste open source (Apache-2.0), en version 1.8.1 du 2026-09-07 ; aucun engagement de maintenance n'est publié et l'activité du dépôt s'est arrêtée début octobre.
- **Hors ligne.** Electric ne synchronise que la lecture : pas d'écriture, pas de persistance locale, pas de file hors ligne, pas de résolution de conflits [31]. Il faut ajouter TanStack DB, dont la version 1.0 est encore en *release candidate*, avec ses modules de transactions hors ligne et de persistance SQLite [32].
- **Vercel.** Auto-hébergement obligatoire d'un conteneur avec disque persistant, plus un proxy d'authentification dans nos routes [31].
- **Verdict.** Écartée : avenir incertain, plus de service hébergé, et la moitié du besoin (écritures hors ligne) repose sur des briques pas encore stables.

#### Zero (Rocicorp)

- **État.** En disponibilité générale depuis mars 2026, version 1.13.0 (2026-12-11), licence Apache-2.0 [33].
- **Hors ligne.** La documentation est explicite : « Zero does not support offline writes » [34]. Les écritures ne sont mises en attente que pendant la minute de reconnexion ; au-delà, elles sont refusées. Zero se décrit lui-même comme n'étant pas *local-first*.
- **Vercel.** `zero-cache` est un conteneur permanent avec disque ; l'offre hébergée démarre à 30 $/mois sans palier gratuit [35].
- **Verdict.** Éliminée : elle ne couvre pas le cas d'usage central (cocher la liste en magasin sans réseau).

### 4.3 Option C — Bases local-first répliquées

#### RxDB

- **État.** Version 17.7.2 (2026-12-15), cœur en Apache-2.0, un seul mainteneur, une version majeure par an environ [36].
- **Hors ligne.** Complet.
- **Réplication vers Postgres.** Par le protocole HTTP : **nous écrivons les endpoints** `pull` et `push` et le serveur doit fournir un ordre déterministe des modifications, des suppressions logiques et la détection de conflit [37]. C'est le même travail serveur que l'option A, dans un cadre imposé. Le plugin Supabase évite ce travail mais impose Supabase, son temps réel et sa sécurité par lignes.
- **Conflits.** Résolus **sur le client** ; par défaut l'état du serveur gagne et la modification locale est abandonnée, ce qui n'est pas le comportement voulu pour une liste de courses. Il faut écrire un gestionnaire de conflit par collection [38].
- **Coût.** Le cœur est gratuit avec un stockage basé sur Dexie, documenté comme plus lent, et un plafond de 13 collections ouvertes. Les stockages rapides (IndexedDB natif, OPFS) sont payants : 1 188 $ par an au minimum [36][38].
- **Vercel.** Compatible en réplication HTTP. Portabilité Docker identique.
- **Verdict.** Écartée : elle ajoute une dépendance lourde et un modèle de conflit côté client, pour un travail serveur équivalent à l'option A.

#### Dexie Cloud

- **État.** Service ouvert à tous depuis mars 2024, module client 4.4.16 (2026-10-19), environ 2 500 téléchargements par semaine : base d'utilisateurs réduite [39].
- **Hors ligne et conflits.** Complet, et c'est l'option qui demande le moins de code : le serveur rejoue les opérations, fusionne par propriété et départage par horodatage corrigé [40].
- **Authentification.** Code à usage unique par email intégré, ou jetons émis depuis notre propre route [40].
- **Coût.** Gratuit jusqu'à 3 utilisateurs de production et 100 Mo [39].
- **Limites.** Les données sont hébergées par l'éditeur sur **Azure, région Est des États-Unis**, sans accès SQL documenté ; la résidence en Europe passe par l'auto-hébergement, dont la licence démarre à 3 495 € [39][41]. Le serveur n'est pas open source. Le Postgres managé décidé en #5 ne servirait plus à rien pour les données métier.
- **Verdict.** Écartée : contraire à la décision « nos données dans notre Postgres », dépendance forte à un petit éditeur, données aux États-Unis.

#### CRDT : Yjs, Automerge

- **État.** Yjs 13.6.33 stable, licence MIT, actif [42]. Automerge 3.6.0 ; `automerge-repo` 3.0.0 est sorti le 2026-12-18 avec une réécriture incompatible de ses adaptateurs [43].
- **Hors ligne et conflits.** Excellents : c'est leur raison d'être, la fusion est automatique.
- **Limites pour ce projet.**
  - Les données sont stockées en **blobs binaires opaques** : pas de requête SQL sans maintenir une projection séparée (déduction pour Yjs) [42].
  - Tous les serveurs de synchro (y-websocket, Hocuspocus, serveur Automerge) sont des **processus WebSocket permanents**, hors de portée des fonctions Vercel [42][43].
  - L'authentification et les autorisations sont à écrire soi-même ; le module d'autorisation d'Automerge n'est pas prêt pour la production [43].
  - Le modèle « document » convient à un texte édité à plusieurs, mal à des données relationnelles (plats, repas, articles). L'équipe de Jazz a publié un retour d'expérience expliquant son abandon du tout-CRDT pour un modèle relationnel à serveur autoritaire [44].
- **Verdict.** Écartée : puissance inutile pour deux utilisateurs, et incompatible avec « Vercel seul » et « tables Postgres ».

### 4.4 Autres moteurs vérifiés et écartés

| Outil | État au 2026-12-19 | Raison de l'exclusion |
|---|---|---|
| Replicache | Mode maintenance, gratuit, plus de nouveautés [45] | Projet en fin de vie, remplacé par Zero |
| Triplit | Dernier commit en septembre 2025, équipe partie chez Supabase [45] | Non maintenu |
| InstantDB | Cloud en cours de fermeture (arrêt le 2027-08-31) [45] | Service en extinction |
| Jazz 2 | Bêta [45] | Pas stable |
| LiveStore | 0.5.1, avant 1.0 [45] | Pas stable |
| Evolu | Actif ; le relais ne stocke que du chiffré [45] | Pas de données relationnelles côté serveur |
| Supabase | Pas d'offre de synchro hors ligne propre ; renvoie vers PowerSync, Electric, Zero [45] | Rien à évaluer |

### 4.5 Authentification : intégration du lien magique, option par option

Le choix de #6 fixe le point de départ : **l'application possède l'authentification**. Elle envoie le lien magique par l'API de Resend, vérifie la liste blanche de deux adresses et pose un cookie de session sur son propre domaine. Chaque option est évaluée sur quatre questions : comment cette session autorise la synchro, où vivent les règles d'accès, ce qui se passe hors ligne quand la session a expiré ou ne peut pas être revalidée, et si l'outil impose son propre système d'authentification.

| Option | Comment la session autorise la synchro | Où vivent les règles d'accès | Session expirée ou non revalidable hors ligne | Impose son authentification ? Lien magique via Resend possible ? |
|---|---|---|---|---|
| **A. Dexie + synchro maison** | Le cookie de session part directement avec les requêtes vers nos routes de synchro, sur le même domaine. Aucun jeton supplémentaire. | Dans notre API : liste blanche vérifiée à chaque requête, chaque mutation validée. | Lecture et écriture locales inchangées. La synchro se met en pause sur un refus, la file est conservée, l'envoi reprend après reconnexion (§ 6.3). | Non. Oui, sans adaptation. |
| **B. PowerSync** | Une de nos routes vérifie la session puis émet un **JWT de courte durée** pour le service (5 à 60 minutes recommandées, 24 h au plus), signé par une clé asymétrique publiée en JWKS, avec l'identifiant utilisateur en `sub` [27][46]. Les écritures vont à notre API avec le cookie, pas au service [46]. | Lecture : règles de synchro du service, filtrées par l'utilisateur du jeton. Écriture : notre API. Deux endroits à tenir cohérents. | Hors ligne, les écritures restent dans la file d'envoi [46]. Le jeton du service est distinct de la session de l'application [46]. Le comportement quand notre route ne peut plus fournir de jeton n'est pas documenté : à tester. | Non : Supabase Auth est proposé mais facultatif. Oui, au prix d'une paire de clés et d'une route d'émission de jetons à maintenir. |
| **B. ElectricSQL** | Nos routes servent de proxy : elles vérifient le cookie et fixent côté serveur la table et le filtre demandés ; le secret d'Electric ne quitte pas le serveur [31]. | Dans le proxy pour la lecture, dans notre API pour l'écriture. | Sur un refus, le client peut réessayer avec de nouveaux en-têtes [31]. La tenue hors ligne dépend de TanStack DB, encore en RC : non vérifiée. | Non. Oui. |
| **B. Zero** | `zero-cache` transmet les cookies à nos routes de lecture et d'écriture ; il doit tourner sur un sous-domaine et le cookie doit porter un attribut `Domain` [49]. | Dans nos routes. | Sur un refus, le client se déconnecte et passe en état « authentification requise » [49]. Sans objet de toute façon : pas d'écritures hors ligne. | Non. Oui. |
| **C. RxDB, réplication HTTP** | Comme l'option A : cookie de session vers nos endpoints. | Dans notre API. | Lecture et écriture locales inchangées ; la reprise après un refus est à écrire nous-mêmes. | Non. Oui. |
| **C. RxDB, plugin Supabase** | Le client parle directement à Supabase avec la clé publique ; l'accès repose sur des règles par ligne du type `auth.uid() = user_id` [37]. | Dans Supabase (sécurité par lignes). | Non documenté. | **Oui en pratique : Supabase Auth** (déduction : la page n'indique aucun moyen de présenter une session externe). Le lien magique reste possible, mais **émis par Supabase Auth** et non par notre application ; ses emails peuvent passer par Resend en SMTP ou par un hook d'envoi [47]. |
| **C. Dexie Cloud** | Deux modes. *Intégré* : code à usage unique par email, géré par Dexie Cloud. *Personnalisé* : le client appelle une de nos routes avec le cookie ; elle vérifie la session puis demande un jeton à Dexie Cloud de serveur à serveur, avec un identifiant et un secret [40][50]. | Dans Dexie Cloud (espaces, membres, rôles) ; en mode personnalisé, notre serveur décide qui obtient un jeton. | Jeton de rafraîchissement de longue durée lié à une clé non exportable ; l'authentification « dure des mois » [40]. Le cas d'un rafraîchissement impossible n'est pas documenté. | **Oui en mode intégré**, qui remplace notre lien magique par son propre code (expéditeur et personnalisation de l'envoi non vérifiés). **Non en mode personnalisé** : le lien magique via Resend reste la seule connexion. |
| **C. CRDT** | Le client envoie un jeton, validé dans une fonction que nous écrivons (`onAuthenticate` pour Hocuspocus) [48]. Le serveur WebSocket étant sur un autre hôte, notre application doit émettre ce jeton à partir de la session (déduction). Automerge n'a pas d'authentification par utilisateur, seulement une politique par pair [43]. | À écrire entièrement. | Lecture et écriture locales inchangées ; la reconnexion est à écrire. | Non. Oui, mais tout est à construire. |

**Ce qu'il faut en retenir.**
- Aucun moteur n'empêche le lien magique via Resend. Deux chemins déplacent toutefois l'authentification hors de notre application : le plugin Supabase de RxDB (Supabase Auth devient le système de connexion) et le mode intégré de Dexie Cloud (code par email de l'éditeur).
- Tous les moteurs à service séparé ajoutent un **second mécanisme** à côté du cookie : un jeton à émettre (PowerSync, CRDT, Dexie Cloud personnalisé), un proxy (Electric) ou un cookie partagé avec un sous-domaine (Zero).
- L'option A, comme RxDB en HTTP, n'ajoute rien : la session issue du lien magique est la seule autorisation, et les règles d'accès sont à un seul endroit.
- Pour toutes les options, l'usage hors ligne avec une session expirée repose sur le même principe : les données locales restent accessibles, seul l'échange avec le serveur attend la reconnexion. Seule l'option A nous laisse maîtres de ce comportement de bout en bout ; pour PowerSync et Dexie Cloud, le cas limite n'est pas documenté.

## 5. Décision

**Option A : Dexie côté client, API de synchro maison dans les route handlers Next.js, Postgres chez Neon.**

1. **Adéquation à l'hébergement décidé.** Seules trois options n'obligent pas à héberger nous-mêmes un service en dehors de Vercel : celle-ci, RxDB en réplication HTTP et Dexie Cloud. Dexie Cloud place les données chez son éditeur, hors de notre Postgres ; RxDB impose son cadre et son modèle de conflit pour un travail serveur équivalent.
2. **Proportion au besoin.** Deux utilisateurs et quelques milliers de lignes : la synchro peut rester naïve (tout renvoyer depuis un numéro de version, sérialiser les écritures) sans aucun problème de performance. Les moteurs du marché résolvent des problèmes d'échelle que nous n'avons pas.
3. **Pas de travail évité ailleurs.** Avec PowerSync, Electric ou RxDB, il faut de toute façon écrire l'endpoint d'écriture et la règle de conflit. L'option A ajoute seulement la partie lecture, triviale à cette échelle. La règle décidée par Adrien (doublon marqué, rien d'écrasé) renforce ce point : aucun outil ne la fournit, et Dexie Cloud comme les CRDT imposent une fusion automatique qui lui est contraire.
4. **Coût nul et aucun risque fournisseur.** En 2026, Electric Cloud a fermé, InstantDB ferme, Triplit n'est plus maintenu. Dexie est une bibliothèque locale sous licence Apache-2.0, sans service associé : si elle était abandonnée, l'application continuerait de fonctionner.
5. **Sortie possible.** Le modèle de données du § 6.1 (clé primaire `id` en UUID, suppressions logiques, tables Postgres ordinaires) est celui qu'attend PowerSync. Si le besoin grandissait, la migration porterait sur le client, pas sur les données.

**Ce que l'on accepte.**
- Nous sommes responsables du code de synchro et de ses tests.
- Aucun arbitrage automatique : un conflit produit un doublon que le foyer doit trier à la main (§ 6.2). La détection par version et par champ et l'interface de tri s'ajoutent au code à écrire.
- Pas de synchro quand l'application est fermée, quelle que soit l'option sur iPhone.

**Option non retenue par Adrien :** PowerSync Cloud (environ 49 $/mois, un Postgres payant et l'émission de JWT).

## 6. Conséquences concrètes

### 6.1 Sur le modèle de données (#9)

| Sujet | Règle |
|---|---|
| Identifiants | Chaque table synchronisée a une clé primaire `id` de type UUID, **générée sur l'appareil** avec `crypto.randomUUID()` (disponible dans tous les navigateurs actuels en contexte sécurisé [16]). Jamais d'auto-incrément : un appareil hors ligne doit pouvoir créer une ligne sans le serveur. |
| Unicité naturelle | Ce qui est unique par nature doit avoir un **identifiant déterministe**, calculé à partir de sa clé naturelle : sinon deux appareils hors ligne créent deux fois la même chose. Un repas (une date + un créneau) n'a pas de ligne propre : chaque plat d'un repas est une ligne dont l'identifiant dérive de la date, du créneau et du plat ; il en va de même du lien plat–catégorie et de l'état d'un ingrédient planifié dans la liste de courses (#9). Pas d'autre contrainte d'unicité côté serveur qu'un client hors ligne pourrait violer ; les copies en conflit sont exclues de toute contrainte d'unicité. |
| Granularité | **Une ligne par élément modifiable indépendamment** : un article de liste de courses, un plat dans un repas, un ingrédient d'un plat sont des lignes, pas des tableaux JSON dans leur parent. C'est ce qui évite la plupart des conflits. |
| Horodatage | `created_at` et `updated_at` sont posés **par le serveur**. L'horloge des téléphones n'est jamais utilisée pour ordonner. Le client peut envoyer l'heure réelle de l'action à titre d'information (« coché à 10 h 42 »). |
| Version | Chaque ligne porte un numéro de version `server_version` (entier 64 bits), tiré d'un compteur global incrémenté dans la transaction d'écriture. Il sert de curseur de lecture incrémentale. Les écritures de synchro sont sérialisées par un verrou, de sorte que l'ordre des versions est l'ordre de validation. |
| Version de base | L'appareil conserve la `server_version` de chaque ligne. Chaque mutation porte la **version de base** : celle que l'appareil connaissait au moment de l'action, figée même si l'envoi a lieu bien plus tard. |
| Marqueur de conflit | Chaque table synchronisée porte quatre colonnes, vides hors conflit : `conflict_of` (identifiant de la ligne d'origine, pour une copie), `conflict_kind` (`edit` ou `delete`), `conflict_by` (auteur de la version mise de côté ou de la suppression refusée), `conflict_at` (heure de l'action). L'identifiant d'une copie est dérivé de celui de la mutation, pour qu'un renvoi ne crée pas deux copies. |
| Suppressions | **Logiques uniquement** : colonne `deleted_at`. Aucune suppression physique ni cascade dans les tables synchronisées. Écrire dans un enfant (ajouter un ingrédient à un plat) compte comme une modification du parent pour la détection des conflits de suppression. Les lignes supprimées sont conservées indéfiniment, ce qui répond aussi à « tout l'historique est conservé » : un plat supprimé reste lisible dans les repas passés. |
| Dates de repas | Date civile sans fuseau (`date`) et créneau ; pas d'instant horodaté. |
| Ordre d'affichage | Pas de positions entières renumérotées à chaque insertion ; trier par catégorie ou date de création, ou utiliser un index fractionnaire si un ordre manuel est demandé. |
| Journal | Une table serveur conserve chaque écriture : identifiant de mutation, auteur, appareil, ligne, **champs touchés**, version attribuée, version de base, heure de l'action, date de réception. Elle sert à ignorer les renvois en double, à **détecter les conflits** (« ce champ a-t-il été écrit par un autre appareil depuis telle version ? ») et de trace d'audit. |
| Utilisateurs | Chaque compte a un prénom d'affichage, utilisé dans la mention de conflit. |
| Schéma | Les requêtes de synchro portent un numéro de version de schéma. Le serveur refuse un client trop ancien, qui doit se mettre à jour avant de renvoyer sa file, conservée intacte. |

### 6.2 Sur la synchronisation et les conflits (#18)

```mermaid
sequenceDiagram
    participant UI as Interface
    participant DB as Base locale (Dexie)
    participant API as Routes Next.js (Vercel)
    participant PG as Postgres (Neon)
    UI->>DB: écrit la donnée + ajoute une mutation à la file (même transaction)
    Note over DB,API: dès que le réseau est disponible et l'application ouverte
    DB->>API: push : mutations en attente, dans l'ordre
    API->>PG: une transaction, mutations déjà vues ignorées, conflits détectés, copie marquée si besoin
    API-->>DB: accusé de réception, mutations appliquées, mises en conflit ou rejetées
    DB->>API: pull : « quoi de neuf depuis la version N ? »
    API->>PG: lignes dont la version est supérieure à N, suppressions comprises
    API-->>DB: lignes modifiées + nouvelle version
    DB-->>UI: mise à jour réactive de l'affichage
```

- **L'interface ne parle qu'à la base locale.** Pas de Server Actions ni de chargement de données métier dans les Server Components pour les écrans utilisables hors ligne. C'est la contrainte la plus structurante pour les tickets de fonctionnalités (#11 à #17).
- **Déclenchement.** Au lancement, au retour du réseau, au retour au premier plan, après chaque écriture, et par interrogation périodique tant que l'écran est visible. L'interrogation s'arrête quand l'application est inactive, pour ne pas maintenir la base Neon éveillée inutilement.
- **Idempotence.** Chaque mutation a un identifiant unique ; le serveur ignore une mutation déjà traitée. Un envoi interrompu peut donc être rejoué sans risque.
- **Mutation rejetée.** Une mutation invalide (donnée refusée par la validation) reçoit la réponse « traitée, rejetée » ; le client la retire de sa file et reprend l'état du serveur. Elle ne bloque jamais les suivantes. Un conflit n'est pas un rejet : il suit la règle ci-dessous.
- **Affichage.** L'état local affiché est l'état du serveur sur lequel sont rejouées les mutations en attente. L'interface montre l'état de synchro, le nombre de modifications en attente et le nombre de conflits à trier (#18).

#### Règle de conflit (décision d'Adrien du 2026-12-19)

Dans les mots du client : « les éléments doivent être dupliqués en cas de conflit avec un ajout "- conflit XXX" ou quelque chose du genre, mais ni supprimés ni écrasés par le dernier qui a écrit la donnée ».

**Ce que porte une mutation.** Son identifiant, l'appareil, l'auteur, son type (création, modification, suppression), la ligne visée, la **version de base** de cette ligne (celle que l'appareil connaissait au moment de l'action ; zéro pour une création), les seuls champs modifiés avec leur valeur voulue, et l'heure de l'action sur l'appareil.

**Définition d'un conflit.** Une *écriture concurrente* est une écriture enregistrée au journal du serveur, sur la même ligne, avec une version supérieure à la version de base de la mutation, et faite par un autre appareil. Une mutation est en conflit quand l'une de ces trois conditions est vraie :

1. **Modification contre modification.** Elle modifie un champ qui a reçu une écriture concurrente, et la valeur actuelle du serveur pour ce champ est différente de la valeur voulue.
2. **Modification contre suppression.** Elle modifie une ligne, ou écrit dans un de ses enfants, alors qu'une écriture concurrente a supprimé cette ligne.
3. **Suppression contre modification.** Elle supprime une ligne qui a reçu une écriture concurrente autre qu'une suppression, sur elle-même ou sur un de ses enfants.

Ne sont **pas** des conflits, et sont fusionnés sans mention :

- des modifications de champs différents de la même ligne ;
- le même champ amené à la même valeur des deux côtés (comparaison après suppression des espaces en début et fin de texte) ;
- des créations, y compris la création des deux côtés d'un élément à identifiant déterministe avec les mêmes valeurs ;
- une suppression des deux côtés ;
- une modification faite en connaissant la dernière version du champ : c'est une modification normale, qui remplace l'ancienne valeur.

Cette définition confirme l'interprétation du chef de projet, avec deux précisions. La « version différente » se juge **champ par champ**, à l'aide du journal, et non sur la seule version de la ligne : sinon deux modifications de champs différents passeraient pour un conflit, et un champ modifié puis remis à sa valeur d'origine passerait inaperçu. Les écritures du **même appareil** ne sont jamais concurrentes entre elles.

**Exception : l'état coché d'un article de liste de courses (décision d'Adrien, § 9).** Pour ce seul champ, il n'y a jamais de conflit ni de doublon : **le dernier geste gagne**. Le dernier geste est le plus récent d'après l'heure de l'action sur l'appareil, enregistrée avec l'état coché ; une heure située dans le futur est ramenée à l'heure du serveur, et à heure égale la mutation arrivée en dernier l'emporte. C'est le seul endroit où l'horloge d'un appareil départage deux écritures.

**Résolution.**

- **Condition 1 : duplication.** La ligne du serveur n'est pas touchée. La mutation entière est appliquée à une **copie** : la ligne du serveur telle qu'elle est, avec tous les champs de la mutation, marquée « conflit » au nom de l'auteur de la mutation. La copie porte la ligne seule, pas ses enfants. La version arrivée la première reste l'original.
- **Conditions 2 et 3 : conservation.** Il n'y a qu'une version survivante, donc rien à dupliquer : l'élément reste vivant, avec la modification, et il est marqué « conflit de suppression » au nom de la personne qui voulait le supprimer. Le résultat est le même quel que soit l'ordre d'arrivée des deux mutations.
- **Une session hors ligne ne produit qu'une copie par ligne.** Les mutations en attente sur une même ligne sont regroupées avant l'envoi ; si l'une a été mise en conflit, les suivantes de la même file s'appliquent à la copie.
- **Le tri est manuel.** Résoudre un conflit se fait par des modifications ordinaires (supprimer la copie, retirer la mention, reporter une valeur), synchronisées comme les autres. Le serveur n'arbitre jamais seul.

**Ce que la règle garantit.** Aucune valeur écrite par un membre du foyer n'est perdue. Une modification faite sur une base périmée ne remplace jamais une valeur plus récente : soit les deux valeurs sont identiques, soit elle part dans une copie. L'anomalie de la règle précédente (« dernière arrivée gagne ») n'existe plus.

**La mention « conflit XXX ».**

- **Format proposé.** `<libellé> — conflit (<prénom>, <jour/mois> à <heure>)`, par exemple « Gratin de pommes de terre — conflit (Adrien, 19/12 à 18:42) ». Le prénom est celui de l'auteur de la version mise de côté ; la date est celle de son action. Pour un conflit de suppression : « Gratin — conflit (suppression par Adrien, 19/12 à 18:42) ».
- **Stockage recommandé : un marqueur structuré**, pas du texte ajouté au libellé. Les colonnes `conflict_of`, `conflict_kind`, `conflict_by` et `conflict_at` (§ 6.1) portent l'information ; l'interface compose la mention à l'affichage. Raisons : le libellé reste propre pour la recherche, le tri et la génération des listes de courses ; la mention fonctionne pour les éléments sans libellé ; résoudre un conflit revient à vider le marqueur, sans retoucher un texte ; on évite les mentions empilées (« … — conflit A — conflit B ») ; le format peut évoluer sans migration.

**Cas par cas.** Dans ce tableau, A et B sont les deux membres du foyer ; la mutation de A arrive la première au serveur, celle de B a été faite sans avoir vu celle de A.

| Situation | Conflit ? | Résultat visible |
|---|---|---|
| Plat renommé des deux côtés | Oui, condition 1 | Deux plats : celui de A, inchangé, avec ses ingrédients et ses repas ; et « nom choisi par B — conflit (B, date) », copie de la fiche seule, sans ingrédients. |
| Ligne d'ingrédient modifiée des deux côtés, sur le même champ | Oui, condition 1 | Deux lignes dans le plat : celle de A et « ligne de B — conflit (B, date) ». La copie n'entre pas dans les listes de courses tant qu'elle n'est pas triée. |
| Ligne d'ingrédient : A change le libellé, B la quantité | Non | Une seule ligne, avec le libellé de A et la quantité de B. |
| Catégorie renommée des deux côtés | Oui, condition 1 | Deux catégories : celle de A, à laquelle les plats restent rattachés, et « nom choisi par B — conflit (B, date) », sans plat. |
| Plat retiré d'un repas par A pendant que B modifie ce lien (par exemple un nombre de portions) | Oui, conditions 2 et 3 | Le plat reste dans le repas avec la modification de B, marqué « conflit (suppression par A, date) ». |
| Plat retiré d'un repas par A pendant que B modifie la fiche du plat | Non : deux lignes différentes | Le plat est retiré du repas ; sa fiche porte la modification de B. |
| Même créneau de repas rempli hors ligne des deux côtés | Non : ce sont des créations | Le créneau contient les plats de A et ceux de B. Un plat choisi des deux côtés n'apparaît qu'une fois. Aucune mention. |
| Article coché par l'un et par l'autre | Non : même valeur | Article coché. |
| Article coché par A hors ligne, pendant que B l'a coché puis décoché plus tard | Non : exception de l'état coché | Un seul article, dans l'état du geste le plus récent : décoché, puisque B a décoché après que A a coché. Aucun doublon. |
| Élément supprimé d'un côté et modifié de l'autre | Oui, conditions 2 et 3 | L'élément est conservé avec la modification, marqué « conflit (suppression par A, date) ». Pas de doublon. |
| Plat supprimé par A pendant que B lui ajoute un ingrédient | Oui, conditions 2 et 3 | Le plat est conservé avec le nouvel ingrédient, marqué « conflit (suppression par A, date) ». |
| Élément sans libellé (lien repas–plat) | Selon les lignes ci-dessus | La mention s'affiche à côté du nom du plat, dans le repas. Sans champ modifiable, un lien ne peut connaître qu'un conflit de suppression. |
| Version de B mise de côté, triée par A, puis B modifie encore la même ligne sans avoir reçu ni la mise de côté ni le tri (#185) | Oui, condition 2, sur la copie | La copie revient avec le dernier geste de B, à trier. La version gardée par A ne change pas. |
| Version de B mise de côté, renommée par A, puis B la renomme encore sans l'avoir su (#185) | Oui, condition 1, sur la copie | Le nom donné par A reste ; celui de B va dans une nouvelle copie à trier. |
| Repas déplacé par A pendant que B coche, passe en pas urgent, retire de la liste ou change de magasin un de ses articles (#180) | Non | Le geste de B suit le repas dans son nouveau créneau, quel que soit l'ordre d'arrivée. |
| Même repas déplacé par A et par B vers deux créneaux (#180) | Plats : non. Texte libre et note : oui, condition 1 | Les plats sont dans les deux créneaux, sans mention. Le texte reste où A l'a mis ; la version de B, avec son créneau, va dans une copie. |
| Même repas déplacé des deux côtés vers le même créneau, ou même échange (#180) | Non : même valeur | Le repas y est une seule fois. |
| Repas déplacé par A pendant que B en retire un plat (#180) | Non : deux lignes différentes | Le plat reste, dans le nouveau créneau, sans mention. |
| Repas déplacé par A vers un créneau où le même plat était déjà, pendant que B l'en retire (#180) | Oui, conditions 2 et 3 | Le plat y reste, marqué « conflit (suppression par B, date) ». |
| Texte libre ou note déplacé par A et corrigé par B (#180) | Non | Déplacé et corrigé. La date et le créneau comptent comme un seul champ. |

Deux personnes qui partent du même état d'une case ne peuvent faire que le même geste ; des gestes contraires supposent donc que la case ait changé deux fois d'un côté, comme dans la ligne ci-dessus.

**Conséquences pour l'interface (DESIGNER, #3 et #13).**

- **Signalement sur l'élément.** Une copie ou un élément en conflit de suppression s'affiche à sa place habituelle (liste des plats, plat, repas, liste de courses) avec la mention et un style distinct, juste après l'original quand il y en a un.
- **Signalement global.** Un compteur « conflits à trier » à côté de l'état de synchro, qui ouvre la liste de tous les conflits non triés : un doublon peut naître dans un écran que personne ne regarde.
- **Message à l'auteur.** Quand sa modification est mise en conflit, son appareil l'en informe : « Votre modification de … a été conservée à part ».
- **Fiche d'une copie d'élément parent** (plat, catégorie, liste). Elle se présente comme une version de l'original : on y voit ce qui diffère, pas une fiche vide.
- **Actions de tri.** Sur une copie : « Utiliser cette version » (reporte ses valeurs sur l'original et supprime la copie), « Supprimer cette version », « Garder les deux » (retire la mention). Sur un conflit de suppression : « Supprimer quand même » ou « Conserver » (retire la mention).
- **Hors ligne.** Le tri fonctionne hors ligne, puisqu'il ne produit que des modifications ordinaires.

**Effort.** La détection par version et par champ, la création des copies, le suivi des mutations en attente et l'interface de tri portent l'estimation de la synchro de 3 à 5 jours à **6 à 9 jours**, tests du tableau ci-dessus compris, hors travail de maquette.

### 6.3 Sur l'authentification (#10)

- **La session du lien magique est la seule autorisation.** Le lien magique, envoyé par l'API de Resend, aboutit à un cookie de session sur le domaine de l'application. Ce cookie accompagne les requêtes vers les routes de synchro ; il n'y a ni jeton supplémentaire ni règle d'accès ailleurs que dans notre API (comparaison avec les autres options au § 4.5).
- **Contrôle d'accès à chaque requête.** Le serveur vérifie la session et l'appartenance à la liste blanche à chaque `push` et `pull`. Retirer une adresse de la liste coupe la synchro dès la requête suivante.
- **Session longue et glissante : 90 jours**, renouvelée à chaque synchro (décision d'Adrien). Se reconnecter demande du réseau et l'accès à sa messagerie : c'est impossible en magasin.
- **Ouverture hors ligne sans vérification serveur.** Le cookie n'est pas lisible par le code de la page et ne peut pas être revalidé sans réseau. L'application enregistre donc localement, à la connexion, un marqueur « connecté sur cet appareil ». Hors ligne, ce marqueur suffit à ouvrir l'application et la base locale ; aucun écran ne dépend d'un appel au serveur.
- **Session expirée ou non revalidable.** L'application ne se verrouille pas : lecture et écriture locales continuent. Au premier refus du serveur, la synchro passe à l'état « reconnexion requise », affiché dans l'interface, et la file de mutations est conservée. Après une nouvelle connexion par lien magique, l'envoi reprend là où il s'était arrêté. On ne jette jamais des écritures locales sur une erreur d'authentification.
- **Limite assumée.** Un appareil dont la session est expirée ou révoquée garde sa copie locale lisible jusqu'à la déconnexion ou l'effacement des données du site. Acceptable pour un foyer ; c'est le prix de l'usage hors ligne.
- **Déconnexion.** Elle efface la base locale et le marqueur, après avertissement s'il reste des modifications non envoyées.
- **Données locales non chiffrées.** IndexedDB n'est pas chiffré par l'application ; la protection est le verrouillage de l'appareil. Accepté par Adrien pour des menus et des listes de courses.
- **Lien magique et code à usage unique dans le même email (décision d'Adrien).** Le foyer utilise des iPhone, et le stockage d'une application installée sur l'écran d'accueil est isolé de celui de Safari [17] : un lien magique ouvert depuis l'application Mail s'ouvre dans le navigateur, pas dans l'application installée, qui resterait déconnectée. Le code à usage unique, saisi dans l'application, est donc **indispensable** ; le lien reste utile sur ordinateur. Une recette sur iPhone réel est à prévoir dans #10.
- **Protection des routes de synchro.** Cookie de session `HttpOnly`, `Secure`, `SameSite=Lax`, vérification de l'origine sur les requêtes d'écriture, validation de chaque mutation côté serveur (le client n'est jamais cru sur parole).

### 6.4 Sur l'hébergement et le fournisseur Postgres (#8)

**Vercel.** L'offre Hobby (gratuite, réservée à un usage personnel ou non commercial, ce qui est le cas d'un foyer) suffit [11]. Ses plafonds mensuels sont d'un million d'invocations et de 4 heures de CPU actif ; deux appareils qui interrogent le serveur toutes les 30 secondes pendant une heure par jour font environ 7 000 requêtes par mois (estimation). Aucun WebSocket ni tâche planifiée n'est nécessaire. Placer la région des fonctions au plus près de la base.

**Postgres : Neon, offre gratuite.** « Vercel Postgres » n'existe plus ; les nouvelles bases passent par la Marketplace Vercel, où Neon est proposé [12].

| | Neon Free | Supabase Free |
|---|---|---|
| Stockage | 1 Go par projet [13] | 500 Mo [15] |
| Calcul | 100 CU-heures par mois, soit environ 400 h à la taille minimale [13] | — |
| Inactivité | Mise en veille après 5 minutes, **réveil automatique** en quelques centaines de millisecondes [13] | **Projet mis en pause après environ 7 jours** de faible activité, à relancer à la main [15] |
| Ce qu'on utiliserait | Postgres seul | Postgres seul ; l'authentification, le temps réel et la sécurité par lignes de Supabase resteraient inutilisés |

- **Neon est retenu** : la mise en veille est transparente, alors qu'une application familiale utilisée une ou deux fois par semaine risque la mise en pause chez Supabase. Le délai de réveil est invisible, car l'interface lit la base locale et la synchro se fait en arrière-plan.
- **L'offre gratuite suffit.** Quelques milliers de lignes pèsent quelques mégaoctets. Une heure d'usage par jour consomme environ 8 CU-heures par mois (estimation). Seul un onglet laissé ouvert en permanence avec interrogation continue pourrait dépasser le quota, d'où l'arrêt de l'interrogation à l'inactivité.
- **Avec l'option A, aucune réplication logique** n'est requise : n'importe quel Postgres convient et le fournisseur reste interchangeable.
- Choisir une région européenne pour la base.

**Portabilité.** L'ensemble (Next.js en image autonome, Postgres en conteneur) reste déployable en Docker sans modification du code.

### 6.5 Sur le mode hors ligne et la PWA (#18)

- Service worker avec Serwist (`@serwist/turbopack`) pour mettre en cache l'interface à l'installation [3]. Sa compatibilité avec Next.js 16.5 n'a pas été testée dans cette étude : prévoir un essai rapide au début de #18.
- Les écrans utilisables hors ligne sont des composants client rendus à partir de la base locale, derrière une coquille statique mise en cache [4].
- Demander le stockage persistant (`navigator.storage.persist()`), accordé par Safari notamment aux applications installées [6].
- **L'installation sur l'écran d'accueil est obligatoire sur iPhone** (décision d'Adrien, le foyer en utilise) : sans elle, Safari peut effacer les données locales après 7 jours sans usage. L'application doit guider cette installation, et la recette de #18 se fait sur iPhone réel.

## 7. Risques et parades

| Risque | Parade |
|---|---|
| Bug dans la synchro maison (perte ou duplication) | Mutations idempotentes, transaction unique côté serveur, journal des écritures, tests automatisés reprenant ligne à ligne le tableau des cas du § 6.2 |
| Doublons en conflit qui s'accumulent sans être triés | Compteur global « conflits à trier » à côté de l'état de synchro, écran qui les liste, copies exclues de la génération des listes de courses |
| Faux conflits (doublons créés à tort) | Détection par champ et non par ligne, écritures du même appareil jamais considérées comme concurrentes, valeurs identiques fusionnées |
| Éviction du stockage local avant synchro | Installation sur l'écran d'accueil, stockage persistant, indicateur visible des modifications en attente |
| Client trop ancien après une évolution du schéma | Numéro de version de schéma dans le protocole, mise à jour forcée, file conservée |
| Dexie repose sur un mainteneur principal | Bibliothèque locale sans service ; surface utilisée réduite ; remplacement possible sans toucher au serveur |
| Dépassement des quotas gratuits | Interrogation suspendue à l'inactivité ; passage à une offre payante possible sans changement d'architecture |
| Serwist incompatible avec une future version de Next.js | Essai au début de #18 ; à défaut, service worker écrit à la main comme dans le guide officiel [2] |

## 8. Décisions prises par Adrien (2026-12-19)

| # | Sujet | Décision |
|---|---|---|
| 1 | Option de synchro | **Option A validée** : Dexie + API de synchro maison. PowerSync Cloud n'est pas retenu. |
| 2 | Postgres | **Neon, offre gratuite**, créé via la Marketplace Vercel, en région européenne. |
| 3 | Règle de conflit | La règle « dernière écriture gagne » est **refusée**. Règle retenue : les éléments en conflit sont dupliqués avec une mention « conflit », rien n'est supprimé ni écrasé, le foyer trie à la main (§ 6.2). |
| 4 | Appareils | Le foyer utilise des **iPhone**. L'installation sur l'écran d'accueil est obligatoire et une recette sur iPhone réel est à prévoir (§ 6.5). |
| 5 | Connexion sur iPhone | L'email de connexion contient **le lien magique et un code à usage unique** ; le code est indispensable dans l'application installée (§ 6.3). |
| 6 | Session et données locales | Session de **90 jours glissants** ; données locales non chiffrées, protégées par le verrouillage de l'appareil. |
| 7 | Vercel | Offre **Hobby** (usage personnel non commercial). |

## 9. Points de détail tranchés par Adrien (2026-12-19)

Ces six points étaient restés ouverts à l'acceptation de l'ADR. Ils sont maintenant décidés ; le modèle de données du ticket #9 (`docs/data-model.md`) les applique.

| # | Sujet | Décision |
|---|---|---|
| 1 | Case cochée d'un côté, décochée de l'autre | **Le dernier geste gagne, sans doublon.** C'est la seule exception à la règle de duplication : elle ne vaut que pour l'état coché d'un article de liste de courses (§ 6.2). *Note du 2026-12-22 : elle vaut aussi, depuis #101 et #127, pour les deux réglages du foyer (magasin par défaut, durée de la période prévue), chacun réglé avec sa propre heure ; voir `docs/sync.md`.* |
| 2 | Copie d'un plat, d'une catégorie ou d'un magasin | La copie porte la **fiche seule**, sans ses ingrédients : un plat renommé des deux côtés donne un doublon présenté comme « l'autre version du nom ». |
| 3 | Même créneau de repas rempli des deux côtés | **Pas un conflit** : le créneau réunit les plats des deux personnes, sans mention. |
| 4 | Suppression contre modification | L'élément est **conservé avec la modification et signalé** « conflit (suppression par …) », sans doublon. |
| 5 | Liste de courses | Une ligne d'ingrédient en conflit **n'est pas reprise** dans la liste de courses tant qu'elle n'est pas triée. |
| 6 | Date de la mention | **L'heure de l'action** sur l'appareil de son auteur. |

## 10. Limites de cette étude

- Aucun prototype n'a été réalisé (hors périmètre du ticket) : la compatibilité de Serwist avec Next.js 16.5 et le comportement du lien magique dans une PWA iOS installée restent à vérifier sur appareil.
- La règle de conflit du § 6.2 n'a pas été éprouvée par du code : le tableau des cas en est la spécification, à transformer en tests dans #18.
- Les estimations de consommation (requêtes Vercel, CU-heures Neon) et d'effort sont des ordres de grandeur calculés par nous, pas des mesures.
- Il n'a pas été vérifié que les limites de Neon via la Marketplace Vercel sont identiques à celles de Neon en direct, ni ce qui se passe exactement en cas de dépassement du quota gratuit.
- La page tarifs de PowerSync est incohérente sur le délai de désactivation de l'offre gratuite (une ou deux semaines).
- La disponibilité de la réplication logique sur l'offre gratuite de Supabase n'a pas été confirmée ; elle est sans objet pour l'option A.
- Authentification : le comportement de PowerSync quand la route d'émission de jetons échoue, celui de Dexie Cloud quand le jeton ne peut pas être rafraîchi, l'expéditeur des codes de connexion intégrés de Dexie Cloud et l'emplacement du réglage Supabase qui ferme les inscriptions ne sont pas documentés sur les pages consultées.
- Le format de stockage de Dexie Cloud dans son Postgres et l'accès SQL en auto-hébergement ne sont pas documentés sur les pages consultées.

## 11. Sources

Toutes consultées le 2026-12-19.

**Plateforme**

1. Next.js 16 et retrait de webpack — <https://nextjs.org/blog/next-16>, <https://nextjs.org/blog/deprecating-webpack-support-as-nextjs-moves-to-turbopack>
2. Guide PWA de Next.js — <https://nextjs.org/docs/app/guides/progressive-web-apps>
3. Serwist pour Turbopack — <https://serwist.pages.dev/docs/next/turbo>, <https://github.com/serwist/serwist>
4. Guide « Single-page applications » de Next.js — <https://nextjs.org/docs/app/guides/single-page-applications>
5. WebKit, Tracking Prevention (limite de 7 jours) — <https://webkit.org/tracking-prevention/>
6. WebKit, politique de stockage — <https://webkit.org/blog/14403/updates-to-storage-policy/>
7. MDN, quotas et éviction du stockage — <https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria>
8. MDN, Background Synchronization API — <https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API>
9. Vercel, WebSockets — <https://vercel.com/docs/functions/websockets>, <https://vercel.com/changelog/websocket-support-is-now-generally-available>
10. Vercel, limites des fonctions — <https://vercel.com/docs/functions/limitations>
11. Vercel, offre Hobby et conditions — <https://vercel.com/docs/plans/hobby>, <https://vercel.com/legal/terms>
12. Vercel Postgres (remplacé par la Marketplace) — <https://vercel.com/docs/postgres>
13. Neon, offres et mise en veille — <https://neon.com/docs/introduction/plans>, <https://neon.com/docs/introduction/scale-to-zero>
14. Neon, réplication logique — <https://neon.com/docs/guides/logical-replication-neon>
15. Supabase, facturation et mise en pause des projets gratuits — <https://supabase.com/docs/guides/platform/billing-on-supabase>, <https://supabase.com/docs/guides/platform/free-project-pausing>
16. MDN, `crypto.randomUUID()` — <https://developer.mozilla.org/en-US/docs/Web/API/Crypto/randomUUID>
17. WebKit, exemption et isolation des applications de l'écran d'accueil — <https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/>

**Option A**

18. Dexie.js, versions et activité — <https://github.com/dexie/Dexie.js/releases>, <https://registry.npmjs.org/dexie>
19. Dexie, `useLiveQuery` sans effet côté serveur — <https://github.com/dexie/Dexie.js/releases/tag/v4.0.1-alpha.10>, <https://dexie.org/docs/dexie-react-hooks/useLiveQuery()>
20. Dexie.Syncable, état de maintenance — <https://github.com/dexie/Dexie.js/blob/master/addons/Dexie.Syncable/README.md>

**Option B**

21. PowerSync, versions et statut des fonctionnalités — <https://github.com/powersync-ja/powersync-service/releases>, <https://github.com/powersync-ja/powersync-js/releases>, <https://docs.powersync.com/resources/feature-status>
22. PowerSync, passage à Apache-2.0 — <https://powersync.com/blog/new-open-era-for-powersync>, <https://github.com/powersync-ja/powersync-service/commit/574ddbd69cc7e305d62f22a3e2ee5d97ff32d209>
23. PowerSync, tarifs et facturation — <https://www.powersync.com/pricing>, <https://docs.powersync.com/resources/usage-and-billing>
24. PowerSync, auto-hébergement — <https://docs.powersync.com/configuration/powersync-service/self-hosted-instances>, <https://docs.powersync.com/maintenance-ops/self-hosting/deployment-architecture>
25. PowerSync, base source et Neon — <https://docs.powersync.com/configuration/source-db/setup>, <https://docs.powersync.com/integrations/neon>
26. PowerSync, écritures et conflits — <https://docs.powersync.com/handling-writes/write-path/concepts>, <https://docs.powersync.com/handling-writes/handling-update-conflicts>
27. PowerSync, authentification — <https://docs.powersync.com/configuration/auth/custom>
28. PowerSync, Next.js et stockage web — <https://docs.powersync.com/client-sdks/frameworks/next-js>, <https://docs.powersync.com/client-sdks/reference/javascript-web-storage>
29. Electric rejoint Databricks — <https://electric.ax/blog/2026/08/11/electric-joining-databricks>
30. Electric Cloud fermé — <https://github.com/neondatabase/electric/pull/4812>
31. Electric, écritures, authentification, déploiement — <https://electric.ax/docs/sync/guides/writes>, <https://electric.ax/docs/sync/guides/auth>, <https://electric.ax/docs/sync/guides/deployment>
32. TanStack DB, transactions hors ligne et persistance — <https://tanstack.com/db/latest/docs/guides/offline-transactions>, <https://tanstack.com/db/latest/docs/guides/sqlite-persistence>, <https://tanstack.com/db/latest/docs/guides/migrate-to-1-0-rc>
33. Zero, statut et licence — <https://zero.rocicorp.dev/docs/status>, <https://zero.rocicorp.dev/docs/open-source>
34. Zero, connexion et hors ligne — <https://zero.rocicorp.dev/docs/connection>, <https://zero.rocicorp.dev/docs/when-to-use>
35. Zero, hébergement et tarifs — <https://zero.rocicorp.dev/docs/self-host>, <https://zero.rocicorp.dev/docs/connecting-to-postgres>, <https://zero.rocicorp.dev/#pricing>

**Option C**

36. RxDB, versions et offre Premium — <https://github.com/pubkey/rxdb/releases>, <https://rxdb.info/premium/>
37. RxDB, réplication — <https://rxdb.info/replication.html>, <https://rxdb.info/replication-http.html>, <https://rxdb.info/replication-supabase.html>
38. RxDB, conflits et stockages — <https://rxdb.info/transactions-conflicts-revisions.html>, <https://rxdb.info/rx-storage-dexie.html>, <https://rxdb.info/rx-collection.html>
39. Dexie Cloud, lancement, tarifs, licence serveur — <https://dexie.org/blog/were-launched>, <https://dexie.org/cloud/pricing>, <https://dexie.org/cloud/docs/premium-software>
40. Dexie Cloud, cohérence, contrôle d'accès, authentification — <https://dexie.org/cloud/docs/consistency>, <https://dexie.org/cloud/docs/access-control>, <https://dexie.org/cloud/docs/authentication>
41. Dexie Cloud, localisation des données, export, API — <https://dexie.org/docs/cloud/gdpr-compliance>, <https://dexie.org/cloud/docs/cli>, <https://dexie.org/cloud/docs/rest-api>
42. Yjs et serveurs — <https://github.com/yjs/yjs>, <https://docs.yjs.dev/api/document-updates>, <https://github.com/yjs/y-websocket>, <https://tiptap.dev/docs/hocuspocus/getting-started/overview>
43. Automerge — <https://github.com/automerge/automerge-repo/releases>, <https://automerge.org/docs/reference/subduction/networking/>, <https://automerge.org/docs/reference/subduction/sync-policy/>, <https://automerge.org/docs/cookbook/modeling-data/>
44. Jazz, retour d'expérience sur le tout-CRDT — <https://jazz.tools/blog/what-we-learned-from-classic-jazz>
45. Autres moteurs — <https://replicache.dev/>, <https://supabase.com/blog/triplit-joins-supabase>, <https://instantdb.com/essays/instant_team_joins_openai>, <https://jazz.tools/docs>, <https://docs.livestore.dev/>, <https://www.evolu.dev/>, <https://supabase.com/partners/powersync>

**Authentification (§ 4.5)**

46. PowerSync, intégration côté client et jetons — <https://docs.powersync.com/configuration/app-backend/client-side-integration>
47. Supabase Auth, SMTP personnalisé et hook d'envoi ; Resend en SMTP pour Supabase — <https://supabase.com/docs/guides/auth/auth-smtp>, <https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook>, <https://resend.com/docs/send-with-supabase-smtp>
48. Hocuspocus, hook `onAuthenticate` — <https://tiptap.dev/docs/hocuspocus/server/hooks>
49. Zero, authentification — <https://zero.rocicorp.dev/docs/auth>
50. Dexie Cloud, `fetchTokens` et configuration — <https://dexie.org/cloud/docs/db.cloud.configure()>
