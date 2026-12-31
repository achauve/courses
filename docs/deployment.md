# Déploiement en production : Vercel et Neon

Ce guide est écrit pour Adrien. Il ne suppose aucune connaissance de Vercel, de Neon ni de Resend. Il suit l'ordre dans lequel il faut faire les choses, du premier compte à la première synchronisation sur deux appareils.

Le dépôt est déjà prêt : rien à modifier dans le code. Il reste à créer, dans vos comptes, un projet Vercel, une base Neon, un domaine d'envoi chez Resend, et à renseigner les variables d'environnement. Personne d'autre que vous ne crée ni ne consulte quoi que ce soit dans ces comptes.

> Les noms de boutons et de menus ci-dessous sont ceux de la documentation de Vercel, de Neon et de Resend lue en décembre 2026. Leurs interfaces évoluent : si un libellé diffère un peu, la page « Sources » en fin de guide renvoie à la documentation à jour.

## Ce que fait l'hébergement, en deux mots

```text
merge d'une PR dans main
  → Vercel construit l'application (pnpm build:vercel)
      1. vérifie que les variables d'environnement de production sont toutes là
      2. construit l'application et son service worker
      3. applique les migrations de la base Neon
  → si tout a réussi, Vercel met la nouvelle version en ligne
    (avec les Deployment Checks de l'étape 9 : seulement quand la CI de ce commit est verte)
  → si une étape échoue, rien ne change : la version précédente continue de servir
```

- **Un seul environnement : la production.** Seule la branche `main` est déployée. Une PR ouverte ne crée aucune version de test (`vercel.json`, réglage `git.deploymentEnabled`).
- **Aucun jeton à stocker.** Le déploiement passe par l'intégration Git de Vercel, installée sur le dépôt : Vercel voit les merges sur `main` et construit. GitHub Actions ne déploie rien : à la fin de la CI d'un commit de `main`, elle écrit seulement deux statuts que Vercel peut lire (étape 9), avec le jeton temporaire que GitHub fournit à chaque exécution.
- **Les migrations de la base se font pendant le déploiement**, avant que la nouvelle version ne reçoive du trafic, et seulement en production.

## Ce que le dépôt configure déjà

| Fichier                           | Rôle                                                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vercel.json`                     | Commande d'installation et de build (`pnpm build:vercel`), région des fonctions en Europe (`fra1`, Francfort), déploiement de `main` uniquement.                                      |
| `scripts/vercel-build.ts`         | La commande de build : vérification des variables, build, migrations (production seulement).                                                                                           |
| `package.json`                    | `engines.node` à `26.x` (version de Node que Vercel propose) et `packageManager` (version de pnpm).                                                                                    |
| `src/db/pool.ts`, `connection.ts` | Connexion à Postgres adaptée à Neon : TLS, adresse avec pooler pour l'exécution, adresse directe pour les migrations et l'import.                                                      |
| `next.config.ts`, `robots.ts`     | L'application demande aux moteurs de recherche de ne pas l'indexer.                                                                                                                    |

La région est choisie pour être **voisine de la base** : Neon propose Francfort (`aws-eu-central-1`) et Londres en Europe ; Vercel appelle Francfort `fra1` (même région Amazon). Une requête de l'application à la base reste dans le même centre de données.

## Ce qu'il vous faut avant de commencer

- Votre compte Vercel (vous en avez déjà un) et l'accès à votre compte GitHub, propriétaire du dépôt.
- Un **nom de domaine** que vous possédez et l'accès à l'endroit où sont gérés ses enregistrements DNS (le registraire, ou le service DNS qu'il propose). Dans ce guide : `example.test`, un nom fictif. **Remplacez-le partout par le vôtre.**
- Un **gestionnaire de mots de passe** pour garder le secret de l'application (étape 5).
- Une à deux heures, dont une partie à attendre que les enregistrements DNS se propagent (de quelques minutes à quelques heures).

Les trois sous-domaines que vous allez choisir (à adapter) :

| Usage                           | Exemple fictif                                         |
| ------------------------------- | ------------------------------------------------------ |
| L'application                   | `courses.example.test`                                 |
| L'envoi des e-mails de connexion | `mail.example.test` (expéditeur `connexion@mail.example.test`) |

Envoyer les e-mails depuis un sous-domaine dédié, plutôt que depuis le domaine principal, isole leur réputation d'expéditeur du reste de votre courrier (conseil de Resend).

## Étape 1 : créer le projet Vercel depuis GitHub

1. Sur vercel.com, tableau de bord : **Add New…** puis **Project**.
2. Vercel demande d'accéder à GitHub. Installez l'application GitHub de Vercel sur votre compte en **ne lui donnant accès qu'au dépôt `courses`** (option « Only select repositories »).
3. Dans la liste, **Import** le dépôt `courses`.
4. Sur l'écran de configuration :
   - **Framework Preset** : Next.js (détecté seul). Ne changez ni la commande de build, ni celle d'installation, ni le dossier de sortie : `vercel.json` les fournit.
   - **Environment Variables** : ajoutez **une** variable, `ENABLE_EXPERIMENTAL_COREPACK` avec la valeur `1`. Elle indique à Vercel d'utiliser la version de pnpm du dépôt (12.30.1) plutôt que celle de son image de build. Cochez uniquement **Production**.
5. Cliquez **Deploy**.

**Ce premier déploiement va échouer, c'est normal et voulu** : les variables de production n'existent pas encore. Dans le journal de build (onglet **Deployments**, cliquer le déploiement), vous devez lire :

```text
The production environment is incomplete, nothing was built:
  - AUTH_SECRET is missing
  - …
```

Cet échec montre que le contrôle des variables fonctionne : la version précédente (ici, aucune) n'est pas remplacée par une version qui ne peut pas démarrer. Poursuivez avec la base.

## Étape 2 : créer la base Neon, depuis Vercel

Vercel propose Neon dans sa Marketplace : la base est créée et facturée depuis votre compte Vercel (l'offre gratuite suffit pour un foyer), et les adresses de connexion sont ajoutées toutes seules au projet.

1. Dans votre projet Vercel : onglet **Storage**, puis **Create Database** (ou **Marketplace**) et choisissez **Neon**, **Install**.
2. Choisissez **Create New Neon Account**, puis votre équipe Vercel.
3. Écran **Configuration and Plan** :
   - **Region** : **AWS Europe (Frankfurt) `aws-eu-central-1`** : c'est la région des fonctions de `vercel.json`. **Ne choisissez pas une région américaine** : chaque requête ferait un aller-retour transatlantique.
   - **Auth** : **désactivez-le** (il est activé par défaut). L'application a sa propre connexion par e-mail ; le service d'authentification de Neon ne servirait à rien.
   - **Realtime** : laissez désactivé.
   - **Installation Plan** : l'offre gratuite.
4. **Create**. Notez que la « base de données » de Vercel est un « projet » dans la console de Neon : c'est le même objet.
5. À l'étape **Connect a Project** (ou plus tard : **Storage → votre base → Connect to Project**) :
   - choisissez le projet Vercel de l'étape 1 ;
   - **Environments : décochez Preview et Development, ne gardez que Production** ;
   - **Create database branch for deployment** : ne cochez **rien** (pas de base de test par PR : nous n'avons pas d'environnement de test) ;
   - laissez **Sensitive** activé (les adresses de connexion ne pourront plus être relues dans Vercel : c'est voulu) ;
   - ne mettez pas de préfixe personnalisé (**Custom Prefix**) : l'application lit les variables sous leur nom par défaut.
   - **Connect**.

Neon ajoute alors plusieurs variables au projet, dont les deux que l'application utilise :

| Variable                | Ce que c'est                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`          | Adresse **avec pooler** (le nom d'hôte contient `-pooler`). C'est celle de l'application, qui ouvre beaucoup de connexions courtes. |
| `DATABASE_URL_UNPOOLED` | Adresse **directe**. Les migrations et l'import des menus en ont besoin : ils exigent une session continue.            |

Les autres (`PGHOST`, `POSTGRES_URL`, `NEON_PROJECT_ID`…) sont ignorées par l'application.

**Le mode de chiffrement de la base (`sslmode`) : rien à faire.** Neon écrit `sslmode=require` à la fin des deux adresses, et Vercel ne laisse pas modifier ces variables. Le code s'en charge : à chaque ouverture d'une connexion (l'application, les migrations, les données de démonstration, l'import des menus), `sslmode=require` (ou `prefer`, `verify-ca`) est remplacé par `sslmode=verify-full` avant d'ouvrir la connexion (`withStrictSsl`, `src/db/connection.ts`). Le comportement est celui d'aujourd'hui avec `pg` 8 : connexion chiffrée, certificat et nom d'hôte vérifiés. Ce qui change : l'avertissement « The SSL modes 'prefer', 'require', and 'verify-ca' are treated as aliases for 'verify-full' » disparaît du journal de Vercel, et la connexion ne s'affaiblit pas le jour où Dependabot proposera `pg` 9, où le sens de `require` change. Une adresse sans `sslmode` (le Postgres local) ou avec `sslmode=disable` n'est pas modifiée, ni le reste de l'adresse. L'adresse elle-même n'est jamais écrite dans un journal ni dans un message d'erreur. Une adresse qui demande `uselibpqcompat=true` est laissée telle quelle : avec ce paramètre, `require` ne vérifie pas le certificat, et le code n'y touche pas (les adresses de Neon ne l'ont pas).

Le build de production le contrôle (#254) : il échoue si l'une des deux adresses ne donne pas, une fois passée par le code, une connexion chiffrée avec certificat vérifié. Les adresses ajoutées par Neon passent telles quelles. Sont refusées une adresse sans `sslmode`, avec `sslmode=disable` ou `no-verify`, ou avec `uselibpqcompat=true` et un autre mode que `verify-full`.

## Étape 3 : brancher le sous-domaine de l'application

1. Projet Vercel : ouvrez la page **Domains** depuis le menu latéral du projet, et ajoutez-y un domaine. Selon la version du tableau de bord de Vercel, cette page peut se trouver sous **Settings**.
2. Saisissez `courses.example.test` (votre sous-domaine, pas le domaine nu).
3. Vercel affiche l'enregistrement DNS à créer. Pour un sous-domaine, c'est en général un enregistrement **CNAME**. Chez votre registraire (ou service DNS), créez-le **exactement** comme Vercel l'indique.
4. Revenez sur la page **Domains** : le domaine passe à « Valid Configuration » quand le DNS est propagé (minutes à heures). Le certificat HTTPS est délivré et renouvelé par Vercel, sans rien à faire.

L'adresse en `….vercel.app` du projet reste joignable ; ne l'utilisez pas : l'adresse de l'application est celle de votre domaine (variable `APP_URL`, étape 5).

## Étape 4 : Resend, pour envoyer les e-mails de connexion

Le code de connexion et le lien partent par e-mail. En production, l'application les envoie avec [Resend](https://resend.com) (ticket #21).

1. Créez un compte sur resend.com.
2. **Domains → Add Domain** : saisissez le sous-domaine d'envoi `mail.example.test`. Choisissez la région d'envoi la plus proche de vos destinataires (une région d'Europe).
3. Resend affiche des enregistrements DNS (des `TXT`, et un `MX`, pour SPF et DKIM). **Recopiez-les exactement** chez votre registraire. Si une valeur est un `CNAME`, désactivez toute fonction de « proxy » de votre service DNS pour cet enregistrement.
4. Attendez que le domaine passe à **Verified** : souvent un quart d'heure, parfois jusqu'à 72 heures. Le bouton **Restart verification** relance le contrôle.
5. **API Keys → Create API Key** : nom « courses production », permission **Sending access**, restreinte au domaine `mail.example.test`. Resend montre la clé **une seule fois** : copiez-la tout de suite, directement dans la variable Vercel de l'étape 5 (elle commence par `re_`). Ne la collez ni dans un fichier du dépôt, ni dans une conversation.

## Étape 5 : les variables d'environnement de production

Projet Vercel : **Settings → Environment Variables**. Pour **chaque** variable : **Environments → Production uniquement**.

| Variable                      | D'où vient la valeur                                                                                  | Exemple fictif                                     | À savoir                                                                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                | Ajoutée par Neon (étape 2). **Rien à saisir** (le code impose `sslmode=verify-full`, étape 2). | `postgres://…-pooler….example.test/…`             |                                                                                                                                                               |
| `DATABASE_URL_UNPOOLED`       | Ajoutée par Neon (étape 2). **Rien à saisir** (le code impose `sslmode=verify-full`, étape 2). | `postgres://….example.test/…`                     | Obligatoire : sans elle, le déploiement échoue avant le build.                                                                                                |
| `AUTH_MEMBERS` | **La liste des personnes du foyer** : une table adresse → prénom, en JSON sur une ligne. Collez-la telle quelle, sans guillemets autour. | `{"camille@example.test":"Camille","alex@example.test":"Alex"}` | Les seules adresses qui peuvent se connecter. Pour ajouter ou retirer quelqu'un : voir « Ajouter un membre de la famille ». |
| `AUTH_ADMIN` | **Facultative.** Le **prénom** d'une personne d'`AUTH_MEMBERS`, écrit de la même façon. Jamais une adresse. | `Camille` | Cette personne reçoit un e-mail à **chaque** nouvelle connexion, celles des autres comprises. Sans elle, seul le membre qui se connecte est prévenu. Un prénom inconnu, ou porté par deux personnes, fait échouer le déploiement. |
| `AUTH_SECRET`                 | **Vous le fabriquez** : dans un terminal, `openssl rand -base64 32`. Copiez le résultat dans Vercel **et** dans votre gestionnaire de mots de passe. | `(32 caractères au moins, au hasard)` | Type **Secret**. Le build refuse aussi une valeur assez longue mais qui n'a pas été tirée au hasard (un motif répété, une suite, moins de 8 caractères différents) ; celle de la commande passe toujours. Ne le changez pas sans raison : il sert aussi à calculer le compte de chaque personne. Le changer invalide les codes en cours et donne un nouveau compte à tout le monde : chaque appareil demande **une fois** un code, sans rien perdre (voir « Ajouter un membre de la famille »).       |
| `AUTH_MAIL_FROM`              | L'expéditeur : un nom, puis une adresse **du domaine vérifié** à l'étape 4.                           | `Menus & courses <connexion@mail.example.test>`   | L'adresse doit être sur `mail.example.test`, sinon Resend refuse l'envoi.                                                                                      |
| `RESEND_API_KEY`              | La clé créée à l'étape 4.                                                                             | `re_fake_key`                                      | Type **Secret**.                                                                                                                                              |
| `APP_URL`                     | L'adresse de l'application, en `https`, **sans** barre oblique finale.                                | `https://courses.example.test`                    | Le lien de l'e-mail pointe dessus.                                                                                                                            |
| `NEXT_PUBLIC_SENTRY_DSN`      | **Facultative.** La DSN, l'adresse du projet Sentry (étape 11). Sans elle, rien de Sentry n'est chargé ni envoyé.   | `https://examplekey@o0.ingest.example.test/0`      | Pas un secret (elle est dans le code envoyé aux téléphones), mais ne la collez que dans Vercel. |
| `SENTRY_ORG`, `SENTRY_PROJECT` | **Facultatives.** Les noms de l'organisation et du projet Sentry (étape 11), pour envoyer les source maps au build. | `example-organisation`, `example-project` | Sans jeton, elles ne servent à rien. |
| `SENTRY_AUTH_TOKEN`           | **Facultative.** Le jeton créé à l'étape 11, pour envoyer les source maps au build.          | `sntrys_fake_token`                                | Type **Secret**. Sans lui, le build réussit et n'envoie rien. |
| `ENABLE_EXPERIMENTAL_COREPACK` | Déjà ajoutée à l'étape 1.                                                                            | `1`                                                |                                                                                                                                                               |
| `AUTH_MAIL_TRANSPORT`         | **Ne pas la définir.** En production, la valeur par défaut est `resend`.                              | —                                                  | `capture` (écrire les e-mails dans un dossier) est refusé en production.                                                                                       |

Saisissez les valeurs **directement dans l'interface de Vercel**. Aucune ne doit passer par un fichier du dépôt, une PR, un ticket ou une conversation : le dépôt ne contient que des exemples fictifs (`.env.example`).

Une variable ajoutée ou modifiée **n'agit que sur les prochains déploiements** : après l'avoir changée, refaites un déploiement (étape 7).

Si une variable manque ou est mal formée, le journal de build la nomme (jamais sa valeur) et **le déploiement échoue avant d'avoir rien construit** : la version en ligne n'est pas touchée.

### Quelles variables le build lit réellement

Le build de production (`pnpm build:vercel`, `scripts/vercel-build.ts`) fait tourner du code qui n'est pas le nôtre (Next.js, le plugin de Sentry, les dépendances) : **toute variable donnée au build est lisible par ce code**. Moins le build en reçoit, moins il y a à protéger. Ce qui suit est tiré du code ; à chaque ligne, « lit » veut dire que le code du build ou de la migration y accède.

| Variable                                                                                                           | Ce que le build en fait                                                                                                                                      | L'application en marche la lit-elle ? |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| `VERCEL_ENV`, `VERCEL`, `VERCEL_GIT_COMMIT_SHA`, `NODE_ENV` (fournies par Vercel ou par Next.js)                    | Production ou non (migrations, contrôle) ; nom de la _release_ de Sentry (le commit) ; sans `tunnelRoute: false` (`next.config.ts`), le SDK de Sentry ajouterait un tunnel sur Vercel : il n'y en a pas, le navigateur envoie à Sentry directement.        | Non, sauf `VERCEL_ENV` (cookies, contrôle au démarrage). |
| `NEXT_PUBLIC_SENTRY_DSN`                                                                                           | **Écrite dans le code** envoyé aux téléphones.                                                                                                              | Oui (serveur et navigateur).          |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`                                                                | **Seulement le build** : envoi des _source maps_ à Sentry. Le jeton est le seul secret qui ne sert qu'au build.                                              | Non.                                  |
| `DATABASE_URL_UNPOOLED`                                                                                            | **Seulement le build** : `pnpm db:migrate` à la fin (et l'import de menus, à la main). Contrôlée avant le build.                                             | Non.                                  |
| `DATABASE_URL`                                                                                                     | **Contrôlée seulement** (présente, bien formée, avec `-pooler`) ; le build n'ouvre pas la base avec elle.                                                    | Oui (chaque requête).                 |
| `AUTH_MEMBERS`, `AUTH_ADMIN`, `AUTH_SECRET`, `AUTH_MAIL_FROM`, `RESEND_API_KEY`, `APP_URL`, `AUTH_MAIL_TRANSPORT`, `AUTH_MAIL_OUTBOX` | **Contrôlées seulement** (`checkProductionEnvironment` lit la configuration de connexion avec les règles de la production) ; le build ne s'en sert pour rien. | Oui (connexion, e-mails).             |
| `ENABLE_EXPERIMENTAL_COREPACK`                                                                                     | Lue par Vercel pour installer pnpm.                                                                                                                          | Non.                                  |

Ce que cela dit :

- **Aujourd'hui, aucune variable ne peut être retirée du build sans changer le code** : celles de la connexion et de la base sont lues par le contrôle, qui sert justement à faire échouer un déploiement incomplet avant de construire. Les retirer du build ferait échouer ce contrôle.
- **Les variables qui ne servent qu'au build** (`SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `DATABASE_URL_UNPOOLED`) sont, à l'inverse, **données aussi à l'application en marche**, qui n'en a pas besoin. `DATABASE_URL_UNPOOLED` et `SENTRY_AUTH_TOKEN` sont les deux à surveiller : l'une ouvre la base en connexion directe, l'autre peut écrire dans le projet Sentry.
- **Ce que Vercel permet de régler** : **à constater** dans votre compte (Settings → Environment Variables, et la page d'une variable). Je ne connais pas de réglage qui réserve une variable au seul build ou au seul fonctionnement ; s'il en existe un, il se règle là, **dans votre compte, après lecture de cette section** : cette PR ne règle rien. Rien n'est à changer tant que ce n'est pas constaté.
- **Pistes, pour le chef de projet (rien n'est fait ici)** : que le contrôle de production ne lise que la _présence_ des variables d'exécution (sans leur valeur), ou le déplacer à l'exécution ; faire envoyer les _source maps_ par une étape séparée avec son propre jeton.

### Hors de Vercel

Un build de production lancé ailleurs que sur Vercel fait le même contrôle **au démarrage du serveur** (`src/instrumentation.ts`, `src/server/startup-check.ts`, #325). S'il manque une variable, ou si l'une est fausse, le serveur s'arrête avec le code 1 et nomme les variables en cause, jamais leur valeur. Rien n'en part vers Sentry, qui n'est pas encore chargé.

Les règles sont celles du build de Vercel, base chiffrée comprise, à deux différences près :

- `DATABASE_URL_UNPOOLED` est facultative : seules les migrations s'en servent, et elles sont ici une commande à part. Le serveur n'a donc pas à recevoir l'identité qui peut changer le schéma. Si elle est donnée, elle est contrôlée comme sur Vercel ;
- l'avertissement sur l'absence de pooler ne s'affiche pas : il ne vaut que pour Neon.

`pnpm db:migrate`, `pnpm db:import-menus` et `pnpm db:purge-journal` contrôlent eux-mêmes l'adresse qu'ils utilisent, où qu'ils soient lancés (`requireDirectDatabaseUrl`, `src/db/connection.ts`) : ils la refusent si la connexion n'est pas chiffrée avec certificat vérifié, avec la même règle que le build (étape 2). Seule une base sur la machine elle-même (`localhost`, `127.0.0.1`, `[::1]`, ou un socket) en est dispensée. Le refus nomme la variable, jamais l'adresse. Pour la purge, il reste un avertissement.

Une seule exception : si `APP_URL` est une adresse `http` de la machine elle-même (`http://localhost:3000`), rien n'est contrôlé, et le journal le dit. C'est le cas de `pnpm start` sur un poste de développement et des tests de bout en bout. Ce mode local ne sert que la machine elle-même : les routes refusent (`403`) les pages ouvertes depuis une autre adresse. Un serveur que d'autres appareils utilisent demande son adresse en `https`.

`VERCEL_ENV` est posée par Vercel. Ne la définissez pas ailleurs.

## Étape 6 : réglages de Vercel à contrôler

**Settings** du projet, un coup d'œil à chaque point :

- **Git → Production Branch** : `main`.
- **Build and Deployment** : les commandes d'installation et de build doivent apparaître comme venant de `vercel.json` ; **Node.js Version** : `26.x`.
- **Functions → Function Region** : Francfort (`fra1`, imposé par `vercel.json`). Sur l'offre gratuite, une seule région est permise : c'est bien le cas.
- **Deployment Protection** : laissez les réglages par défaut. L'application a sa propre connexion ; la protection de Vercel ne concerne que les adresses de déploiement en `….vercel.app`.
- **Skew Protection** : activée ou non, l'application fonctionne (son service worker en tient compte).
- **Deployment Checks** : **pas maintenant**. Ils se configurent à l'étape 9, après le premier déploiement vérifié, et dans un ordre précis.

## Étape 7 : le premier déploiement et sa vérification

1. **Deployments**, ouvrez le déploiement échoué de l'étape 1, menu **⋯ → Redeploy**. (Un merge sur `main` fait la même chose.)
2. Ouvrez le journal de build. Les lignes à reconnaître, dans l'ordre :

   ```text
   Node v26.x.y, pnpm 12.30.1, environment: production
   Production environment: complete.
   …
   Running onBuildComplete from Vercel
   …
   Service worker: 8 screens, read from .next/server/{route-cache}/.
   Service worker: public/sw.js, N precached files (… KiB).
   Service worker: also copied to .next/output/static/, the Build Output of Vercel's adapter.
   $ pnpm db:migrate
   Applied 6 migration(s):
     0001_initial_schema.sql
     …
   ```

   - Les trois lignes `Service worker:` doivent y être. La dernière dit que le service worker de ce build a été copié dans la sortie du déploiement (voir « Le service worker sur Vercel »). Si elle dit `no Vercel Build Output`, c'est que Vercel n'a pas utilisé son adaptateur : le service worker part alors par `public/`, mais prévenez l'équipe, ce n'est pas le chemin prévu.
   - La ligne `pnpm 12.30.1` doit dire **12.30.1**. Une autre version signifie que `ENABLE_EXPERIMENTAL_COREPACK` n'a pas agi (voir « Quand un déploiement échoue »).
   - Aux déploiements suivants : `Database is up to date.`
   - Tout à la fin : `Journal: N old refused mutation(s) purged.` (souvent 0). Un avertissement à cet endroit n'arrête pas le déploiement et ne demande rien.
   - Le message de pg sur « SSL modes » ne doit **pas** apparaître dans les journaux d'exécution : le code impose `sslmode=verify-full` (étape 2). S'il apparaît, la version déployée n'a pas ce réglage ; la connexion reste chiffrée et le certificat vérifié.

3. Quand le déploiement est « Ready », vérifiez, dans cet ordre :

   | Contrôle                                    | Comment                                                                                                                                  | Attendu                                                                                       |
   | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
   | L'application s'ouvre                       | Ouvrir `https://courses.example.test` dans un navigateur.                                                                                | La page de connexion ou la vue Menus, en HTTPS, sans alerte de certificat.                      |
   | Pas d'indexation                            | Dans un terminal : `curl -sI https://courses.example.test` puis `curl -s https://courses.example.test/robots.txt`.                       | En-tête `x-robots-tag: noindex, nofollow, noarchive` ; `robots.txt` avec `Disallow: /`.      |
   | Le service worker est servi                 | Dans un terminal : `curl -sI https://courses.example.test/sw.js`, puis ouvrir la même adresse dans un navigateur.                        | `HTTP/2 200` (pas `404`), `content-type` JavaScript, `cache-control: no-cache, no-store, must-revalidate` ; la page montre du code JavaScript. |
   | Connexion                                   | Saisir l'adresse d'un membre, **Recevoir mon code**.                                                                                     | L'e-mail arrive en moins d'une minute (regardez aussi les indésirables) ; le code ouvre l'application ; le lien aussi. |
   | Adresse inconnue                            | Saisir une adresse qui n'est pas dans la liste.                                                                                          | L'application refuse l'adresse, aucun e-mail n'est envoyé.                                    |
   | Synchronisation entre deux appareils        | Connecter l'ordinateur **et** l'iPhone. Ajouter un plat sur l'un.                                                                        | Il apparaît sur l'autre en une trentaine de secondes ; l'indicateur de synchronisation n'affiche pas d'erreur. |
   | Installation sur l'iPhone                   | Dans Safari, ouvrir l'adresse, **Partager → Sur l'écran d'accueil**, puis ouvrir l'application depuis l'icône.                           | L'application s'ouvre en plein écran, sous son nom et son icône.                              |
   | Hors ligne                                  | Une fois installée et ouverte une fois en ligne : activer le mode avion, rouvrir l'application.                                          | Les écrans s'ouvrent ; la modification faite hors ligne part à la reconnexion.                |

## Étape 8 : importer l'historique des menus dans la base de production

Fait **par vous**, **depuis votre machine**, dans le dossier du projet. L'import écrit dans la base de production : une première passe **à blanc** montre ce qui serait fait, sans rien écrire.

La commande lit un fichier JSON qui donne la liste des **repas** passés (date, midi ou soir, plats et textes libres) et, facultativement, une liste de **plats** à avoir dans le catalogue avec leurs catégories de départ, **Rapide** et **Froid** (format et règles : [`data-model.md`](data-model.md), « Import de menus »). Un fichier sans liste de plats s'importe comme avant.

Prérequis : le dépôt cloné, Node 26 et pnpm (`fnm use` puis `pnpm install`), et le fichier d'historique **hors de git** (il n'est jamais commité).

**Récupérer l'adresse de la base sans l'écrire nulle part :**

1. Dans Vercel : **Storage → votre base Neon → Open in Neon**.
2. Dans la console de Neon : le bouton **Connect**. **Désactivez** « Connection pooling » (vous voulez l'adresse **directe**, sans `-pooler` dans le nom d'hôte).
3. Cliquez **Copy snippet** ou copiez la chaîne de connexion : elle est maintenant dans le presse-papiers. **Ne la collez nulle part.** (Vercel ne peut pas la montrer : ses variables sont en lecture seule.)

L'adresse copiée pour l'import peut garder son `sslmode=require` : le code la passe en `sslmode=verify-full` à l'ouverture de la connexion (étape 2).

**Passe à blanc.** Dans le terminal (bash, zsh, ou fish 3.4 et plus), à la racine du projet ; l'adresse est lue dans le presse-papiers, elle n'est ni tapée ni gardée dans l'historique du terminal.

Dans les commandes qui suivent, `historique-menus.json` est un **nom d'exemple** : remplacez-le, tel quel et sans rien ajouter autour, par le chemin du fichier d'historique (entre guillemets droits s'il contient des espaces). Ne tapez pas de chevrons `<` `>` : les terminaux les prennent pour des redirections, la commande ne tourne pas et crée un fichier parasite.

```bash
env DATABASE_URL_UNPOOLED="$(pbpaste)" pnpm db:import-menus historique-menus.json --dry-run
```

Lisez le compte rendu : il doit correspondre à ce que vous attendez. Si le fichier est refusé, la commande l'explique, termine par `Nothing was written.` et rien n'a été écrit.

**Le compte rendu.** Il commence par `Dry run: nothing written.` (passe à blanc) ou `Import done.` (import réel), puis une ligne par nombre, dans cet ordre :

| Ligne                                                                | Ce qu'elle compte                                                                                                                               |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `Meals in the file`                                                  | Les repas du fichier qui ont au moins une entrée.                                                                                               |
| `Dishes created for a meal`                                          | Les plats créés parce qu'un repas du fichier s'en sert.                                                                                         |
| `Dishes created from the list, without meal`                         | Les plats créés parce que la liste de plats les nomme, sans qu'aucun repas s'en serve.                                                          |
| `Dishes reused`                                                      | Les plats des repas ou de la liste qui existaient déjà (même nom, ou importés auparavant).                                                      |
| `Dishes of meals inserted`                                           | Les plats de repas écrits.                                                                                                                      |
| `Free texts inserted`                                                | Les textes libres de repas écrits.                                                                                                              |
| `Entries already there`                                              | Les entrées déjà en base, même supprimées depuis : elles ne sont jamais réécrites.                                                              |
| `Meals left as they are (written in the app)`                        | Les repas où l'application a déjà écrit : laissés tels quels. Chacun est listé dessous, avec sa date et son moment : `lunch` (midi) ou `dinner` (soir). |
| `Category links inserted`                                            | Les liens plat → catégorie (Rapide, Froid) écrits.                                                                                              |
| `Category links already there`                                       | Les liens déjà en base, même retirés depuis : jamais réécrits.                                                                                  |
| `Dishes of the list left as they are (classified in the app)`        | Les plats de la liste que la famille a déjà classés dans l'application : laissés tels quels. Leurs noms sont listés dessous.                    |
| `Dishes of the list deleted in the app (not recreated, not classified)` | Les plats de la liste supprimés dans l'application : ni recréés ni classés. Leurs noms sont listés dessous.                                  |
| `Categories deleted in the app (no link written)`                    | Les catégories de départ supprimées dans l'application : aucun lien n'est écrit vers elles. Leurs noms sont listés dessous.                     |

Les trois dernières lignes et celle des repas laissés de côté sont suivies de la liste des éléments concernés, un par ligne. Sur une base qui a déjà reçu le fichier, un nouveau passage n'écrit rien : les lignes « created » et « inserted » sont à 0, et les lignes « reused » et « already there » comptent ce qui existait.

**Import réel**, avec le même presse-papiers (et le même nom d'exemple à remplacer) :

```bash
env DATABASE_URL_UNPOOLED="$(pbpaste)" pnpm db:import-menus historique-menus.json
```

Puis **videz le presse-papiers** :

```bash
pbcopy < /dev/null
```

L'import peut être relancé sans danger : ce qui est déjà là est reconnu (« Entries already there », « Category links already there », « Dishes reused ») et n'est ni recréé ni écrasé. Les appareils reçoivent l'historique à leur prochaine synchronisation, rien d'autre à faire. Le détail du fichier et des règles est dans [`data-model.md`](data-model.md).

> La commande lit `DATABASE_URL_UNPOOLED` dans l'environnement avant le fichier `.env.local` de développement : même si ce fichier existe, la base visée est bien celle que vous avez copiée, et seulement pour cette commande.

## Étape 9 : retenir la mise en ligne tant que la CI n'est pas verte (Deployment Checks)

**À faire après l'étape 8, jamais avant.** Sans cette étape, Vercel met en ligne tout ce qui arrive sur `main`, sans attendre la CI : Vercel déploie le commit de `main` dès qu'il existe. Le ruleset « Protect main » impose déjà des contrôles verts avant le merge d'une PR (voir [`merge-process.md`](merge-process.md)) ; cette étape fait en plus attendre à Vercel la CI du commit de `main` lui-même, avant de le mettre en ligne.

**Le principe.** Vercel construit toujours la version. Avec les Deployment Checks, il la **retient** : elle existe, mais n'est pas rattachée à votre domaine tant que les contrôles demandés ne sont pas réussis. Les contrôles sont deux **statuts de commit** que la CI écrit sur le commit de `main`, une fois ses deux jobs terminés (job « Report to Vercel » de `.github/workflows/ci.yml`) :

| Statut à créer dans Vercel                | Réussi quand                          |
| ----------------------------------------- | ------------------------------------- |
| `Vercel - courses: Quality checks`        | le job `Quality checks` a réussi      |
| `Vercel - courses: E2E tests`             | le job `E2E tests` a réussi           |

Le statut n'est « réussi » que si le job s'est terminé **en succès** : un job échoué, annulé, expiré ou sauté donne un statut en échec, jamais un succès. Rien n'est écrit pour les PR : seule la branche `main` est déployée.

> **Les migrations tournent avant ces contrôles.** Vercel les applique pendant la construction, donc avant d'attendre la CI : une version retenue ou refusée par les contrôles a **déjà migré** la base. C'est une raison de plus pour que chaque migration reste compatible avec la version précédente de l'application (voir « Revenir en arrière »).

**L'ordre des opérations. Le suivre à la lettre : créer les contrôles dans Vercel avant que la CI n'écrive ces statuts retiendrait toutes les mises en ligne.**

1. **Le dépôt d'abord.** La PR qui ajoute le job « Report to Vercel » (ticket #80) doit être fusionnée dans `main`. Rien à faire de votre côté, l'équipe vous le dit.
2. **Vérifier qu'un commit de `main` a bien écrit les statuts.** Sur GitHub, dans le dépôt, ouvrez le dernier commit de `main` (page **Commits**), cliquez sur l'icône de statut (coche verte) à droite du commit, puis **Details**. On doit y lire, une fois la CI terminée, `Vercel - courses: Quality checks` et `Vercel - courses: E2E tests`, tous deux réussis. Il faut un commit **poussé après** ce merge : le merge de la PR elle-même en est un.
3. **Vérifier les deux prérequis dans Vercel** (documentation de Vercel) :
   - le projet est relié au dépôt : **Settings → Git** ;
   - l'attribution automatique des domaines de production est **activée** : **Settings → Environments → Production**. Un Instant Rollback la désactive (voir « Revenir en arrière ») : si vous en avez fait un, rétablissez-la d'abord.
4. **Créer les contrôles dans Vercel.** **Settings → Build and Deployment → Deployment Checks → Add Checks**, fournisseur **GitHub**, puis cherchez et choisissez les **deux** statuts du tableau, avec leur nom **exact**. Le nom contient celui du **projet Vercel** : il doit s'appeler `courses` (**Settings → General**), sinon les statuts ne correspondront pas, prévenez l'équipe. S'ils n'apparaissent pas dans la liste, ne créez rien et prévenez l'équipe : ne vous contentez pas du nom des jobs `Quality checks` et `E2E tests`, qui ne sont pas ces statuts.
5. **Essayer.** Au prochain merge sur `main`, le déploiement est construit, puis reste **retenu** (« Staged » dans la liste des déploiements, d'après la documentation de Vercel) le temps de la CI, et passe à **Current** quand les deux statuts sont réussis. Si la CI échoue, il reste retenu.

   **Constaté** au premier merge fait avec ces contrôles : la version est restée retenue environ 5 min 30 s, le temps de la CI, puis est passée en ligne environ une seconde après l'écriture des statuts.

**Une version reste retenue : comment la débloquer.** La documentation de Vercel ne donne aucun délai d'attente : une version retenue le reste tant que les statuts n'arrivent pas.

| Situation                                                       | Quoi faire                                                                                                                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| La CI a échoué (statut en échec)                                | Corriger par une PR, puis la fusionner : le nouveau commit est construit et évalué à son tour. La version retenue est ignorée.                                                              |
| La CI est tombée en panne, a été annulée, ou n'a rien écrit (c'est aussi le cas d'un commit de `main` dont la CI a été remplacée par celle d'un push plus récent, avant d'avoir démarré : sa version reste retenue, la suivante la remplace) | GitHub, onglet **Actions**, l'exécution du commit, **Re-run all jobs**. Le job « Report to Vercel » réécrit les statuts sur le même commit.                                              |
| Il faut absolument mettre cette version en ligne, CI ou pas      | Vercel, **Deployments**, la version retenue, page du déploiement, **Force Promote** : cela contourne les contrôles. À réserver aux cas où vous savez pourquoi la CI n'a pas répondu.      |
| Vous voulez cesser de retenir les mises en ligne                 | Vercel, **Settings → Build and Deployment → Deployment Checks**, supprimez les deux contrôles : Vercel ne retient plus les mises en ligne.                                     |

**Si un job ou un statut change de nom**, les contrôles de Vercel ne le retrouvent plus et retiennent alors **toutes** les mises en ligne : mettez à jour les contrôles dans Vercel dans la foulée (ou supprimez-les le temps de la PR).

## Étape 10 : lire les journaux et les traces de l'application

Chaque appel à l'API (synchronisation et connexion) écrit **une ligne de journal**, et les appels à la base de données apparaissent dans les **traces**. Rien n'est à installer : le dépôt le fait déjà.

### À faire d'abord : activer les traces dans Vercel

C'est **le seul réglage à faire vous-même**, et sans lui les traces restent vides (le journal, lui, n'en dépend pas). Dans votre compte Vercel :

1. Ouvrez le projet, puis **Settings → Tracing**.
2. Cliquez **Add Sampling Rule**, choisissez l'environnement **Production** et un taux de **100 %**. Le foyer fait peu d'appels : cela reste très en dessous du quota gratuit d'un million d'unités de span par mois.
3. **Save**. Rien d'autre à cocher. La règle compte à partir du déploiement suivant ; tant qu'aucune règle n'existe, rien n'est collecté.

La suite explique où lire le journal et les traces.

### Ce que l'on y voit, et ce que l'on n'y voit jamais

Seulement des nombres, des identifiants techniques et le **prénom** de la personne, tel que vous l'avez écrit dans `AUTH_MEMBERS`. **Jamais** : une adresse e-mail, un jeton, un code de connexion, un secret, une variable d'environnement, ni rien de ce que le foyer écrit (nom de plat, d'article, de magasin, note). Les tests du dépôt le vérifient pour chaque route, y compris quand elle échoue. Le journal et la trace ne changent jamais une réponse et ne font jamais échouer un appel : si leur écriture échoue, l'appel continue.

### Le journal : Vercel, onglet **Logs**

1. Ouvrez le projet dans Vercel, puis **Logs** dans la barre latérale. Aucun réglage à activer : les journaux sont disponibles sur toutes les formules.
2. Choisissez l'environnement **Production**, puis tapez dans la recherche le début d'un champ, par exemple `sync/push` ou `"member":"Camille"`. La recherche libre porte sur le texte de la ligne : un champ du JSON n'est pas un filtre du tableau de bord. Pour voir seulement les problèmes, filtrez le **niveau** (`Error`, `Warning`).
3. **Durée de conservation** : 1 heure sur la formule gratuite (Hobby), 1 jour sur Pro. Un incident se regarde donc **tout de suite**.

Une ligne ressemble à ceci (valeurs inventées) :

```json
{"level":"info","event":"api","route":"sync/push","status":200,"ms":42,"member":"Camille","device":"3fa9c1d2","schema":14,"received":5,"applied":4,"conflicts":1,"rejected":0}
```

| Champ                          | Sens                                                                                                                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `level`                        | `info` (réponse réussie), `warn` (refus : `4xx`, dont `401` d'un appareil non connecté ; ou `leftOut` présent), `error` (panne : `5xx`). Vercel en fait le niveau affiché d'après la façon dont la ligne est écrite.                                  |
| `event`                        | `api` : une ligne par appel ; `error` : une panne survenue hors d'un appel (une connexion de la base qui tombe).                                                                                                              |
| `route`                        | `sync/push`, `sync/pull`, `auth/request`, `auth/verify`, `auth/logout`, `auth/devices` ou `auth/disconnect`.                                                                                                                                                     |
| `status`                       | Code de la réponse. `429` : trop d'appels ou de demandes, l'appareil réessaie seul.                                                                                                                                                                                                           |
| `ms`                           | Durée de l'appel, en millisecondes, de l'arrivée de la requête à la réponse.                                                                                                                                                  |
| `member`                       | Prénom de la personne dont la session a été vérifiée. **Absent** quand elle ne l'a pas été (appel non connecté, demande de code, déconnexion).                                                                               |
| `device`                       | Huit caractères qui distinguent le téléphone de l'ordinateur d'une même personne : un condensé, avec la clé secrète du serveur, de la session. On ne peut pas en tirer le jeton, ni le retrouver dans la base.               |
| `schema`                       | Version du protocole de synchronisation de l'appareil. Un appareil trop ancien reçoit `426`.                                                                                                                                  |
| `received`, `applied`          | Envoi (`sync/push`) : changements reçus, et changements appliqués.                                                                                                                                                            |
| `conflicts`, `rejected`        | Envoi : changements mis de côté comme conflits (rien n'est perdu), et changements refusés pour de bon.                                                                                                                         |
| `leftOut` | Envoi, en `warn` : une copie d'état d'article que le serveur a abandonnée parce qu'elle ne pouvait pas être écrite, le reste de l'envoi étant appliqué. Seulement la table et la colonne (`shoppingItems.checkedAt`), séparées par des virgules s'il y en a plusieurs. |
| `rows`, `from`, `to`, `more`   | Réception (`sync/pull`) : lignes renvoyées, version demandée, version renvoyée, et `true` s'il en reste à recevoir.                                                                                                            |
| `result`                       | Connexion. `auth/request` : `sent` (un code est parti), `not_sent` (l'adresse n'a pas de compte : la réponse faite à la personne est la même, seul ce journal le dit), `throttled` (trop de demandes), `invalid`. `auth/verify` : `accepted`, `refused` (mauvais code), `too_many_attempts` (dernier essai épuisé), `expired` (code périmé, déjà utilisé, sans essai restant, ou compte retiré), `other_account` (code juste, mais l'appareil a un autre compte : aucune session ouverte), `invalid`, `throttled` (trop d'échecs depuis la même origine). |
| `msg`, `error`, `code`, `at`   | En cas de panne : une phrase fixe du code (`Sync: the request failed`), le nom de l'erreur, son code (celui de Postgres, comme `23505`), et les fichiers, lignes et colonnes de la pile d'appels (sur la version en ligne, le code du serveur est regroupé dans de gros fichiers dont une ligne porte beaucoup de code : la colonne situe l'appel). `table`, `column`, `constraint` et `routine` nomment l'objet de la base en cause. **Jamais le message de l'erreur** : une erreur de la base répète la valeur en cause. |

« Je n'ai pas reçu le code » : cherchez `auth/request`. `sent` dit qu'un e-mail a été confié à Resend après la réponse (s'il échoue à partir, une ligne `Sign-in: …` le dit à part, sans l'adresse) ; `not_sent` que l'adresse tapée n'est pas dans `AUTH_MEMBERS` ; `throttled` que la personne a demandé trop de codes.

Un e-mail « nouvelle connexion » qui n'a pas pu partir laisse la ligne `Sign-in: the notice of a new sign-in could not be sent (…)`, avec la cause. La connexion, elle, a réussi.

### Les traces : Vercel, onglet **Traces**

Les traces ne sont collectées que si la règle d'échantillonnage de « À faire d'abord » existe.

1. Regardez dans **Traces** (barre latérale), ou dans **Logs** : choisissez une requête, onglet **Trace** à côté de **Logs**.
2. **Durée de conservation** : 3 jours sur Hobby, 14 jours sur Pro.

Une trace de `sync/push` montre un span `api sync/push` (attributs `app.route`, `app.member`, `http.response.status_code`), en dessous quelques **étapes**, et sous elles un span par requête à la base. Les étapes expliquent où le temps est passé ou où l'appel a échoué :

| Étape (nom du span)  | Ce qu'elle couvre                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sync session`       | La vérification de la session (`requireSession`). Un appareil refusé (`401`) n'est pas une panne : le span n'est pas en erreur.                                    |
| `sync connect`       | L'obtention d'une connexion à la base : c'est ici que se voit le réveil de Neon (une à deux secondes) ou une base qui ne répond pas.                                |
| `sync push`          | Le traitement de l'envoi, transaction comprise. Attributs : `app.received`, `app.applied`, `app.conflicts`, `app.rejected`.                                        |
| `sync pull`          | La lecture des changements. Attributs : `app.rows`, `app.from`, `app.to`, `app.more`.                                                                              |
| `auth connect`       | L'obtention d'une connexion à la base, pour la connexion.                                                                                                          |
| `auth mail send`     | L'envoi de l'e-mail de connexion, après la réponse : sa durée, et en cas d'échec le nom de l'erreur (jamais l'adresse).                                            |
| `auth notice send` | L'envoi d'un e-mail « nouvelle connexion » (#255), après la réponse : sa durée, et en cas d'échec le nom de l'erreur. Jamais le destinataire, l'adresse ni le contenu. Un par destinataire. |

Le temps d'attente du verrou de la synchronisation, l'ouverture de la transaction et sa validation ne sont pas des étapes à part : ce sont des requêtes, donc des spans de la liste suivante (`pg select` du `pg_advisory_xact_lock`, `pg begin`, `pg commit`), et leur durée se lit sur eux. Chaque span de requête :

| Attribut                         | Sens                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| nom du span                      | `pg select`, `pg insert`, `pg update`, `pg begin`, `pg commit`…                                                                      |
| `db.query.text`                  | Le texte de la requête, **avec `$1`, `$2` à la place des valeurs** : les valeurs ne sont jamais lues. Coupé à 500 caractères.         |
| durée du span                    | Le temps de la requête.                                                                                                              |
| `db.response.returned_rows`      | Nombre de lignes renvoyées ou touchées.                                                                                              |
| `db.response.status_code`, `error.type` | En cas d'échec de la requête : le code et le nom de l'erreur, sans son message.                                                |

Aucun texte de requête du serveur n'est construit avec une valeur : les seuls morceaux écrits dans un texte sont des noms de tables et de colonnes du catalogue (`src/lib/model/tables.ts`). Un test du dépôt (`src/server/observability/sql-text.test.ts`) échoue si quelqu'un l'oublie.

### Ce qui reste à constater dans votre compte

**Une limite connue des traces** : une erreur qui sortirait d'une route sans être attrapée (ce que le code ne fait pas aujourd'hui : les pannes de la base sont attrapées et deviennent un `500` ou un `503`) serait enregistrée par Next.js lui-même sur son propre span, avec son message. Le journal de l'application, lui, n'écrit jamais ce message.

Les libellés ci-dessus sont ceux de la documentation de Vercel lue en décembre 2026 (voir « Sources »). Après le premier déploiement qui contient ce changement : faites une synchronisation depuis un appareil, puis vérifiez dans **Logs** une ligne `sync/push` ou `sync/pull` avec votre prénom, et dans **Traces** une requête à la base sous un appel. Si les traces restent vides, la règle d'échantillonnage de « À faire d'abord » manque. Le journal, lui, ne dépend d'aucun réglage.

## Étape 11 : suivre les erreurs, les traces et les logs dans Sentry (téléphones et serveur)

Sentry reçoit trois choses de l'application, celles des téléphones comme celles des cinq routes de l'API :

- **les erreurs** (les `Issues` de Sentry) ;
- **les traces, à 100 %** : chaque ouverture de page, chaque changement d'écran et chaque appel d'un téléphone à nos routes, puis, côté serveur, la route, ses étapes (`sync session`, `sync pull`…) et chaque requête à la base. **Un appel est une seule trace, du téléphone jusqu'à la base** ;
- **les logs** : côté serveur, une ligne par appel de l'API (la même que celle de Vercel, étape 10) ; côté téléphone, ce que le code écrit dans la console (`console.log`, `info`, `warn`, `error`).

Rien d'autre : **pas de relecture de l'écran** (c'est une autre étape, livrée à part), et aucune alerte tant que vous n'en créez pas (« Être alerté d'une connexion anormale », plus bas). Les traces de Vercel (étape 10) continuent comme avant : le même appel se voit des deux côtés. **Tout est facultatif** : tant que `NEXT_PUBLIC_SENTRY_DSN` n'existe pas dans Vercel, le code ne charge ni n'envoie rien de Sentry (développement, tests et CI compris).

### Ce qui part, et ce qui ne part jamais

| Part | Ne part jamais |
| ---- | -------------- |
| **Erreurs.** Le type de l'erreur et sa **stack trace** (la pile d'appels : fichiers, lignes, colonnes) ; la **release** (la version déployée, c'est-à-dire le commit) ; l'environnement `production` ; le **prénom** de la personne et **huit caractères** qui distinguent son appareil, **seulement après la connexion** ; le chemin de la page (`/courses`) ; les **breadcrumbs** (les derniers gestes avant l'erreur : un clic sur `button.px-3`, une requête `POST /api/sync/push` répondue `200`), **sans aucun texte**. Côté navigateur, le message de l'erreur, nettoyé. Une ligne reçue que l'application ne sait pas lire compte comme une erreur : une phrase du code avec sa table et sa colonne, et sa version (`docs/sync.md`, « Ligne illisible »). **Ni le navigateur ni le type d'appareil ne sont envoyés** (ils viendraient de l'en-tête `User-Agent`, qui n'est pas lu). | Une adresse e-mail, un code de connexion, un jeton, un cookie, un secret, une variable d'environnement ; **le fragment et les paramètres d'une adresse de page** (le lien de connexion porte son jeton dans le fragment : toute adresse est réduite à son chemin) ; le corps et les en-têtes des requêtes et des réponses ; le contenu de la base locale ; le texte écrit par le foyer (noms de plats, de magasins, notes), sauf un mot qui se trouverait dans le message d'une erreur du navigateur (voir ci-dessous). Côté serveur, le message de l'erreur (règle de l'étape 10 : le nom, le code et les fichiers seulement). |
| **Traces du téléphone (spans).** Le chemin de chaque page et de chaque appel (`/courses`, `POST /api/sync/pull`), la méthode, le code de réponse, les durées, **le fait qu'un appel de synchronisation a été abandonné faute de réponse** (`app.timed_out`, sans autre détail), les mesures de chargement de la page (_web vitals_ : premier affichage, décalage de mise en page), le prénom et les huit caractères de l'appareil ; **les temps de chaque requête** (résolution du nom, connexion, premier octet, fin de la réponse) ; **les tâches longues et les images lentes** (quand le navigateur est resté bloqué : durée, nom de la fonction du code, chemin du fichier de script) ; **les interactions lentes** (INP : le type de geste, les trois temps de la réaction) ; l'élément concerné par un geste, par le plus grand affichage ou par un décalage de mise en page, **dit par ses balises et ses classes seulement** (`main.p-4 > button.px-3`, comme les clics des breadcrumbs). | Les adresses complètes, leurs paramètres et leur fragment ; les en-têtes, les corps, les cookies ; le navigateur et l'appareil ; **l'identifiant, le texte et les attributs d'un élément** (un `title`, un `aria-label` pourraient porter ce que le foyer a écrit) ; **les spans de ressources** (chaque script, style ou image chargé : l'application est précachée, ils ne diraient presque rien et multiplieraient le volume : si vous les voulez, demandez-le, c'est un réglage) ; le lien vers la trace précédente du même navigateur. Les en-têtes de trace ne sont ajoutés **qu'aux appels vers `/api/…` de l'application**, jamais vers un autre site. |
| **Traces du serveur (spans).** Le nom de la route et de chaque étape, sa durée, son statut, le prénom et les huit caractères de l'appareil, les compteurs de la synchronisation (lignes reçues, appliquées, en conflit…), et, pour chaque requête à la base, **le texte que le code a écrit avec `$1`, `$2` à la place des valeurs** (le même que dans Vercel, étape 10), le nombre de lignes et, en cas d'échec, le code et le nom de l'erreur. | Les valeurs d'une requête, les messages d'erreur, les événements d'un span (une exception avec son message), les liens entre spans, les en-têtes, les corps, les cookies, l'adresse de l'appelant, tout nom de machine ou de variable : un span est **reconstruit** à partir d'une liste fermée d'attributs, ce que la liste ne connaît pas ne part pas. |
| **Logs du serveur.** Le **message** est un résumé de l'appel : `sync/pull 200 58 ms` (la route, le statut, la durée), ou, pour une panne, la phrase du code suivie de la route : `Sync: the request failed (sync/push)`. **Jamais de prénom ni d'appareil dans le message** : ils sont des attributs. Les attributs sont les champs de la ligne de l'étape 10 : `route`, `status`, `ms`, prénom, appareil, compteurs (`rows`, `received`…), table et colonne d'une copie abandonnée (`leftOut`), nom et code de l'erreur, et, sous les noms que les spans utilisent, `http.route` (`/api/sync/pull`) et `http.response.status_code`, pour filtrer et grouper logs et spans ensemble. | Tout autre champ, la pile d'appels, l'adresse e-mail, le message d'une base de données. Un message qui ne serait pas fait de mots, d'une route et de chiffres est remplacé par `API call`. |
| **Logs du téléphone (console).** La phrase que le code a écrite en premier argument, nettoyée comme le message d'une erreur du navigateur. **Tout autre argument n'est dit que par son genre** : `[text]`, `[object]`, `[array]`, ou le nom de la classe d'une erreur (`TypeError`) ; jamais son contenu. | Le contenu d'un objet, d'une liste, d'un texte ou d'une erreur passés à la console (ils pourraient contenir ce que le foyer a écrit). |

- **Les huit caractères d'un même téléphone ne sont pas les mêmes dans une erreur du navigateur et dans une erreur du serveur** : le navigateur les tire de l'identifiant de synchronisation de l'appareil, le serveur de la session, et les deux ne se recoupent pas. **Le prénom et l'heure font le lien** entre les deux ; **la trace, elle, fait le lien exact** entre un appel du téléphone et le travail du serveur.
- **Le message d'une erreur du navigateur** peut contenir un mot que la personne a tapé : vous l'avez accepté. Le code en retire une adresse e-mail, une adresse de page avec son fragment ou ses paramètres, et toute suite de caractères qui ressemble à un jeton ; un test du dépôt couvre chacune de ces règles. La même règle vaut pour la phrase d'un log de la console.
- **Une erreur sur l'écran de connexion** part **sans son message** (le code à six chiffres que la personne tape ne ressemble à rien qu'un filtre sache reconnaître) : le type et la stack trace seulement.
- **Rien n'est envoyé du navigateur tant que personne n'est connecté** (traces et logs) : ni sur l'écran de connexion, ni par les appels de connexion, ni pour ce qui a été fait avant une déconnexion, même si Sentry n'avait pas encore envoyé ce qu'il garde en mémoire. Vous aviez demandé « 100 % » : c'est 100 % **de ce que fait une personne connectée**. Les erreurs, elles, partent comme avant (voir plus haut).
- **Le serveur garde les traces et les logs des routes de connexion** (`auth/request`, `auth/verify`), **sans prénom ni appareil** (personne n'est encore connecté) : c'est là que se diagnostique une panne de connexion, et vous avez demandé le maximum. Ce qui part : la route, la durée, le statut, le résultat (`sent`, `refused`, `expired`…), l'envoi de l'e-mail (sa durée, et en cas d'échec le nom de l'erreur) et le texte des requêtes à la base avec `$1`, `$2` à la place des valeurs. **Ce qui ne part pas : l'adresse e-mail, le code, le jeton**, ni aucune valeur d'une requête. Les quelques étapes internes de Next.js qui précèdent la route (chargement du module, routage) n'ont pas non plus de prénom : le prénom est connu une fois la session vérifiée.
- **Sans réseau**, une **erreur** est gardée sur le téléphone, dans une file à part (la base `sentry-offline`, distincte de celle de la synchronisation), et envoyée au retour du réseau. **Les traces et les logs faits sans réseau sont perdus** : ils ne sont pas gardés, pour ne pas pousser une erreur hors de la file de vingt. **Se déconnecter vide cette file et l'identité envoyée** ; un refus de session (un `401`) ne vide rien.
- **Sentry ne gêne jamais l'application** : s'il ne se charge pas, ne démarre pas ou échoue, l'application s'ouvre et fonctionne comme sans lui, hors ligne comprise. Son code est dans le cache du service worker comme le reste du build ; le service worker ne met en cache aucune requête vers Sentry, et il n'y a pas de tunnel. Côté serveur, **la réponse n'attend jamais Sentry** : l'envoi des traces et des logs se fait après la réponse (`after`), et un envoi qui échoue ou tarde est abandonné (au bout de 2 secondes pour les logs, de 5 pour les traces).

### Combien ça envoie

Mesuré sur le build de production, avec un récepteur local à la place de Sentry (une application ouverte et connectée, la synchronisation périodique toutes les 30 secondes environ) :

| Ce qui se passe | Spans du serveur | Logs du serveur | Spans du téléphone |
| --------------- | ---------------- | --------------- | ------------------ |
| Une synchronisation ordinaire (`sync/pull`) | environ 30 (dont une quinzaine de `pg select`) | 1 | 1 |
| **Une minute d'application ouverte** | environ 58 | 2 | 2, plus les logs de la console s'il y en a |
| Une heure d'application ouverte | environ 3 500 | environ 120 | environ 120 |
| **Un onglet ou une fenêtre laissé visible et ouvert 24 heures** | **environ 83 000** | environ 2 900 | environ 2 900 |

**La synchronisation périodique ne tourne que tant que la page est visible** (le code l'arrête quand la page est cachée : onglet en arrière-plan, téléphone verrouillé ou application en veille ; elle reprend, avec une synchronisation immédiate, au retour). Un onglet **caché** n'envoie donc plus de trace de synchronisation. **Un ordinateur dont la fenêtre reste visible toute la journée** (un écran de cuisine, par exemple) donne la ligne de 24 heures ci-dessus, soit environ 2,5 millions de spans par mois pour cet écran seul. **Comparez ce chiffre au quota de spans de votre offre** ; si vous laissez une fenêtre ouverte en permanence, fermez-la ou retirez `NEXT_PUBLIC_SENTRY_DSN`. Le code n'échantillonne pas : vous avez demandé 100 %.

Ce sont des **ordres de grandeur** pour comparer à votre offre : un téléphone ouvert deux heures par jour, pour deux personnes, représente environ 14 000 spans par jour, soit de l'ordre de 420 000 par mois, plus les ouvertures de page. **Les quotas de spans et de logs de l'offre gratuite de Sentry ne sont pas affirmés ici** (ils changent) : ils s'affichent dans votre compte (_Settings → Subscription_ ou _Stats_), à regarder après les premières semaines. Si le volume dépasse l'offre, le réglage est de retirer `NEXT_PUBLIC_SENTRY_DSN` (tout s'arrête), ou de demander à l'équipe de mesurer moins.

Le code de Sentry chargé par les téléphones pèse **environ 22 Ko compressés de plus** qu'avec les erreurs seules (69 Ko compressés au total pour ce morceau, contre 47 Ko), chargés après le démarrage de l'application. Le temps de réponse d'une route n'est pas modifié de façon mesurable (médiane 4,2 ms avec Sentry, 3,6 à 4,9 ms sans, sur 80 appels).

### Limites connues

- Après une déconnexion **puis une reconnexion sans recharger la page**, une erreur gardée hors ligne dont le renvoi échoue de nouveau est perdue (jamais envoyée avec une mauvaise identité : perdue). C'est rare, et sans conséquence pour l'application.
- Une erreur survenue hors ligne n'arrive dans Sentry qu'au retour du réseau, avec son heure d'origine ; la file garde les vingt plus récentes. **Les traces et les logs faits hors ligne ne reviennent jamais.**
- **Les mesures d'une page ouverte sur l'écran de connexion et finie après la connexion ne partent pas** : la première ouverture après une connexion n'a donc pas de mesure de chargement. Les suivantes en ont.
- Une erreur qui sortirait d'une route sans être attrapée (ce que le code ne fait pas aujourd'hui) serait enregistrée par Next.js sur son span avec son message : **ce span part sans l'événement ni le message**, mais Vercel (étape 10), lui, les garde.
- Les requêtes de l'application vers Sentry (l'envoi des traces et des logs) se voient dans les traces de Vercel (étape 10), avec la clé publique du projet dans l'adresse : elle est publique par construction (c'est celle de la DSN).

### À faire vous-même

Le dépôt n'a besoin d'aucun compte pour être construit ni testé : **créer le compte et le projet, et saisir les variables dans Vercel, c'est vous.**

1. **Créer le compte et l'organisation** sur sentry.io, en choisissant la **région de stockage des données : Union européenne (EU)** (le choix se fait à l'inscription et ne se change pas ensuite). _À constater : le libellé exact._
2. **Créer un projet**, plateforme **Next.js**. Vous pouvez ignorer l'assistant d'installation qu'il propose : le code est déjà dans le dépôt (**ne lancez pas** `npx @sentry/wizard`, il modifierait les fichiers).
3. **Copier la DSN** (l'adresse de votre projet Sentry) : _Settings → Projects → votre projet → Client Keys (DSN)_. Dans Vercel (**Settings → Environment Variables**, **Production uniquement**) : `NEXT_PUBLIC_SENTRY_DSN`. Elle est publique par construction ; ne la collez néanmoins nulle part ailleurs que dans Vercel.
4. **Les source maps** (facultatif : des fichiers qui permettent de lire une erreur dans le code source et non dans le code compilé) : créez un **jeton d'organisation** (_Settings → Developer Settings → Organization Tokens_), puis dans Vercel : `SENTRY_AUTH_TOKEN` (type **Secret**), `SENTRY_ORG` (le nom court de l'organisation, dans l'adresse de Sentry) et `SENTRY_PROJECT` (le nom court du projet). Sans jeton, le build passe et n'envoie rien ; **un envoi qui échoue ne fait pas échouer le déploiement** (un avertissement dans le journal de build). Les source maps sont supprimées du build après l'envoi : elles ne sont pas servies.
5. **Réglages de confidentialité du projet** : _Settings → Projects → votre projet → Security & Privacy_ (_à constater : libellés tels que la documentation de Sentry les écrit en décembre 2026_) :
   - **Prevent Storing of IP Addresses** : **activé** (aucune adresse IP n'est conservée) ;
   - **Data Scrubber** et **Use Default Scrubbers** : **activés** (c'est le filtre de Sentry côté serveur, qui s'ajoute à celui du dépôt, sans le remplacer).
6. **Redéployer** (étape 7) : une variable ajoutée n'agit qu'au déploiement suivant.

### Voir une erreur, une trace, un log

1. Dans Sentry, **Issues** : une erreur d'un téléphone ou de la synchronisation s'y regroupe par type et par stack trace. Ouvrez-en une : la release (le commit), le **prénom** et les huit caractères de l'appareil (« User »), la page (`/courses`), les _Breadcrumbs_ (les derniers gestes), la stack trace dans le code source si les source maps ont été envoyées. **Une erreur du serveur est liée à la trace de son appel** : le lien « trace » de la fiche ouvre l'appel, du téléphone jusqu'à la requête à la base qui a échoué (_à constater : l'emplacement du lien_).
2. **Les traces** : dans Sentry, _Explore → Traces_ (_à constater : le libellé_). Ouvrez une trace nommée `POST /api/sync/pull` : en haut le span du téléphone (sa durée vue du téléphone), dessous la route, `api sync/pull`, `sync session`, `sync connect`, `sync pull`, et la quinzaine de `pg select`, avec le texte de chaque requête (`$1` à la place des valeurs). **La différence de durée entre le span du téléphone et celui de la route est le temps du réseau.** Les chargements de page (`Pageload`) portent les mesures d'affichage. **Une trace par action** : un chargement de page (`Pageload`), chaque changement d'écran (`navigation`, nommée par le chemin de l'écran) et **chaque cycle de synchronisation** (un `POST /api/sync/pull`, ou un `push` suivi d'un `pull`) ont **leur propre trace**. Un onglet qui reste ouvert sur le même écran ne range donc pas toutes ses synchronisations dans la trace du dernier changement d'écran. Ce sont les spans du serveur d'un appel qui se rangent sous le span du téléphone qui l'a lancé. Chaque span du serveur porte aussi la **release** (le commit, attribut `sentry.release`) et, par sa resource, l'**environment** `production` (`deployment.environment.name`), comme la documentation de Sentry le demande (_à constater : leur affichage dans la liste des spans_).
3. **Les logs** : _Explore → Logs_ (_à constater : le libellé_). Les lignes du serveur, dont le message se lit `sync/pull 200 58 ms`, et celles de la console des téléphones. **Les détails sont dans les attributs de la ligne** : cliquez sur une ligne pour les ouvrir (`route`, `status`, `ms`, `member`, `device`, `rows`…, `http.route`, `http.response.status_code`), et ajoutez-en comme colonnes ou comme filtres (par exemple `route:sync/pull`, ou `status:503`) _(à constater : l'emplacement exact de ces réglages)_. Un log est lié à la trace de l'appel qui l'a produit.
4. **Provoquer une erreur de test** : un téléphone n'a pas de console. Faites-le depuis **l'ordinateur**, dans un navigateur où l'application est ouverte **et connectée** (un ordinateur est un appareil comme un téléphone : c'est le même code). Ouvrez les outils de développement du navigateur (Safari : activez d'abord le menu « Développement » dans les réglages ; Chrome : clic droit → Inspecter), onglet **Console**, collez `setTimeout(() => { throw new Error("essai") })` et validez. L'erreur apparaît dans **Issues** en quelques secondes, avec votre prénom. **Pour un log de test**, collez `console.warn("essai de log")` : la ligne apparaît dans **Logs**. Si votre navigateur refuse de coller dans la console, il vous demande de taper d'abord une phrase d'autorisation : suivez ce qu'il affiche. Côté serveur, il n'y a pas de bouton d'essai : il n'existe qu'un déploiement (la production), et on ne casse pas la base pour l'occasion. Une vraie panne (une route qui répond `500` ou `503`) fait apparaître une erreur avec la route, votre prénom et l'appareil, **sans adresse ni message**, liée à sa trace et à son log ; l'équipe peut aussi la provoquer avec une base de test, hors production.

### Être alerté d'une connexion anormale

Sentry peut vous écrire quand la page de connexion est utilisée de façon inhabituelle (#255). **Il n'y a rien à changer dans le code** : chaque vérification d'un code ou d'un lien envoie déjà une ligne de log, avec `route` (`auth/verify`) et `result`. Vous créez deux _Monitors_ qui comptent ces lignes.

Les libellés ci-dessous viennent de la documentation de Sentry (décembre 2026) et de ce que vous avez vu dans votre compte : les logs y sont proposés. Un écran peut changer : ceux qui restent incertains sont marqués « à constater ».

1. **Essayer la recherche.** _Explore → Logs_, période d'une semaine, collez `route:auth/verify`. Vous devez voir vos dernières connexions, avec `result` à `accepted`. Si la liste est vide, ne continuez pas : le Monitor ne compterait rien.
2. **Créer le premier Monitor.** Page _Monitors_, **Create Monitor**. La création se fait en deux étapes (_à constater_) :
   - **Étape 1, le type : choisissez Metric.** « Logs » **n'apparaît pas** dans cette liste, c'est normal : seule la description de _Metric_ cite les logs. Ils se choisissent à l'étape suivante.
   - **Étape 2, les réglages** :
     - Projet : le vôtre. Environnement : `production`.
     - Données (_dataset_) : **Logs**. Mesure : le **nombre** de lignes (`count`).
     - Filtre : `route:auth/verify result:[too_many_attempts, throttled]`
     - Intervalle : **1 heure**. Seuil fixe : **au-dessus de 0**.
     - Nom, par exemple : « Connexion : essais épuisés ou limités ».
3. **Créer le second**, avec les mêmes réglages, sauf :
   - Filtre : `route:auth/verify result:[refused, expired]`
   - Seuil fixe : **au-dessus de 9** (donc à partir de dix en une heure).
   - Nom, par exemple : « Connexion : nombreux refus ».
4. **Recevoir un e-mail.** Dans chaque Monitor, reliez une alerte (_Connect Alerts_, _à constater_) dont l'action est de vous envoyer un e-mail.
5. **Vérifier.** Sur la page de connexion, demandez un code et tapez trois fois un code faux : le premier Monitor doit vous écrire (_à constater : au bout de combien de temps_). Demandez ensuite un nouveau code pour vous connecter.

**Ces seuils sont des valeurs de départ**, à régler selon ce que vous recevez : une personne qui se trompe trois fois déclenche le premier. **Ne créez pas d'alerte sur le `throttled` de `auth/request`** : redemander un code trop vite le produit en usage normal.

**Quand une alerte arrive**, demandez d'abord à la famille si quelqu'un s'est trompé de code. Regardez ensuite les lignes `auth/verify` de la même heure : une ligne `accepted` dit qu'une connexion a réussi, et l'e-mail « nouvelle connexion » dit sur quel compte et quel appareil. Si personne ne la reconnaît, le membre déconnecte l'appareil depuis l'écran « Appareils connectés », puis suivez [`incident.md`](incident.md).

### Ce qui reste à constater dans votre compte

- Les **libellés** de l'interface de Sentry cités ci-dessus (région EU, _Client Keys (DSN)_, _Organization Tokens_, _Security & Privacy_, _Prevent Storing of IP Addresses_, _Data Scrubber_, _Explore → Traces_, _Explore → Logs_) : ils sont écrits d'après la documentation et **n'ont pas été vérifiés dans un compte**.
- Les **quotas** de l'offre gratuite (nombre d'erreurs, de **spans** et de **logs**, durée de conservation) : **non affirmés ici**, parce qu'ils changent ; ils s'affichent dans votre compte (_Settings → Subscription_ ou _Stats_). **Comparez-les** au volume de la section « Combien ça envoie » après les premières semaines, et dites-le à l'équipe s'ils sont dépassés.
- Que les **source maps** retrouvent bien la release : la stack trace d'une erreur de test pointe sur un fichier de `src/`, pas sur un fichier compilé.
- Que **rien d'interdit** n'apparaît dans une erreur, une trace ou un log réels : ouvrez-en un et lisez sa fiche en entier (_JSON_ en haut à droite) ; si vous y trouvez une adresse e-mail, un jeton ou un texte du foyer, **retirez la variable `NEXT_PUBLIC_SENTRY_DSN` dans Vercel**, redéployez, et signalez-le à l'équipe.

## Étape 12 : donner à l'application une identité de base à droits réduits

> **À lire avant tout : un build qui échoue ici est voulu.** Dès que `DATABASE_URL` et `DATABASE_URL_UNPOOLED` portent deux utilisateurs différents, le build vérifie que l'application peut vraiment se servir de la base avec `DATABASE_URL`. Si ce n'est pas le cas, **le déploiement échoue et la version précédente reste en ligne**, intacte : mieux vaut un déploiement refusé qu'une application en ligne qui ne peut plus lire sa base. Vous le voyez dans **Deployments** (état **Error**) et, dans **Build Logs**, par l'une de ces lignes, vers la fin :
>
> - `The application's database user (DATABASE_URL) cannot connect: check its address and password. The previous version stays online.`
> - `The application lacks rights it needs: … The previous version stays online.`
> - `The application cannot use the schema: it cannot work. The previous version stays online.`
> - `The database user of DATABASE_URL does not exist: create it first … The previous version stays online.`
>
> **Que faire** : rien n'est cassé en ligne. Remettez l'ancienne `DATABASE_URL` (l'adresse **avec pooler** du rôle propriétaire : Neon, **Connect**, rôle propriétaire, **Connection pooling**), puis **Redeploy** : le déploiement repasse et l'application est exactement comme avant cette étape. Copiez ensuite la ligne du journal, telle quelle, au chef de projet. Tant que les deux utilisateurs sont identiques (avant cette étape, ou après ce retour arrière), le build ne fait qu'avertir.

**À quoi ça sert.** Par défaut, Neon donne à l'application le rôle propriétaire de la base : celui qui peut créer, modifier, vider et supprimer n'importe quelle table. Si une faille de l'application ou une fuite de `DATABASE_URL` arrivait un jour, tout serait à la portée de l'attaquant. Avec un rôle à droits réduits, l'application ne peut que **lire et écrire les données** : pas de `drop table`, de `alter table`, de `truncate`, ni de `create`, pas d'accès à la table `schema_migrations`, et pas de suppression de lignes hors des tables de connexion. Les migrations, elles, gardent le rôle propriétaire (`DATABASE_URL_UNPOOLED`).

**Ce que cela ne couvre pas.** Les variables de Production sont aussi données aux fonctions de l'application à l'exécution, `DATABASE_URL_UNPOOLED` comprise (et les autres variables de Neon : `POSTGRES_URL`, `PG*`…). Une faille qui lirait tout l'environnement du serveur ou y exécuterait du code obtiendrait donc aussi le rôle propriétaire. Cette étape protège contre une injection SQL, une faille de lecture de la base et une fuite de `DATABASE_URL` seule. Retirer cette limite demanderait de lancer les migrations ailleurs que dans le build de Vercel : c'est une décision à part, pas encore prise.

**Ce que le rôle peut faire** (c'est le code qui l'accorde, à chaque déploiement : `src/db/runtime-access.ts`) :

| Où                                                              | Droits                                                                                  |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Le schéma                                                       | `USAGE` seulement (pas de `CREATE`)                                                      |
| Toutes les tables de données                                    | `SELECT`, `INSERT`, `UPDATE`                                                             |
| `auth_requests`, `auth_challenges`, `auth_sessions`             | en plus, `DELETE` (le ménage des enregistrements de connexion)                           |
| Les séquences (le compteur de version de la synchronisation)    | `USAGE`                                                                                  |
| `schema_migrations`                                             | **rien**                                                                                 |

Les autres tables ne supportent jamais de `DELETE` : les suppressions sont logiques (`deletedAt`). La purge du journal de synchronisation n'appartient **pas** à cette identité : elle tourne sous celle des migrations.

**Comment ça marche.** Le build lit l'**utilisateur** de `DATABASE_URL` (jamais le reste de l'adresse) et, s'il diffère de celui de `DATABASE_URL_UNPOOLED`, lui accorde ces droits à la fin de `pnpm db:migrate`. Puis `pnpm db:check-runtime` relit les droits avec la connexion de l'application (elle réessaie trois fois) et les résume dans le journal du build. Quand les deux utilisateurs diffèrent, **le build échoue** si l'application ne peut pas se connecter avec `DATABASE_URL` (mauvais mot de passe, adresse erronée, rôle refusé par le pooler), ne peut pas utiliser le schéma ou manque d'un droit dont elle a besoin : la version précédente reste en ligne. Un droit **en trop** reste un simple avertissement. Une table ajoutée plus tard reçoit ses droits au déploiement qui la crée : il n'y a rien à retenir. Tant que les deux adresses ont le même utilisateur (c'est le cas avant cette étape), rien n'est accordé ni retiré, et le journal du build avertit que l'application tourne encore avec l'identité propriétaire.

**Rien de tout cela n'est fait pour vous** : vous créez le rôle, vous changez `DATABASE_URL` dans Vercel et vous redéployez. Une seule fois.

> **Mot de passe : jamais dans une conversation.** Ni l'adresse de la base ni le mot de passe ne se collent dans un message, une PR, un ticket ou une capture d'écran. Ils vont de Neon à Vercel, point.

### À faire (environ dix minutes)

**Avant** : la version du dépôt qui contient cette étape doit être déployée (elle l'est si vous lisez ceci dans le dépôt de production). Ce déploiement ne change rien tant que `DATABASE_URL` n'a pas été modifiée.

1. **Choisir un mot de passe.** Générez-en un avec votre gestionnaire de mots de passe : **long (au moins 32 caractères), fait de lettres et de chiffres seulement**. Pas de symbole : un `@`, un `/` ou un `%` demanderait un encodage dans l'adresse, et une erreur d'encodage donne des pannes difficiles à comprendre.
2. **Créer le rôle, dans le SQL Editor de Neon** (console Neon, votre projet, **SQL Editor**, base de l'application), en remplaçant `<mot de passe>` par celui de l'étape 1 :

   ```sql
   create role courses_runtime login password '<mot de passe>';
   ```

   `courses_runtime` est le nom conseillé ; le code n'en dépend pas (il lit l'utilisateur de `DATABASE_URL`), vous pouvez en choisir un autre. **Créez-le avec cette commande SQL, et non avec l'écran « Roles » de la console Neon** : les rôles créés dans la console reçoivent, d'après la documentation de Neon, l'appartenance à `neon_superuser`, qui lit et écrit toutes les tables. Les droits réduits ne servent alors à rien, et le journal du build le dit.
3. **Contrôler le rôle**, dans le même éditeur :

   ```sql
   select rolname, rolsuper, rolcreaterole, rolcreatedb,
          pg_has_role(rolname, 'neon_superuser', 'member') as neon_superuser
     from pg_roles where rolname = 'courses_runtime';
   ```

   Les quatre dernières colonnes doivent valoir `false`. Sinon, ne continuez pas : dites-le au chef de projet.
4. **Préparer l'adresse du rôle.** Console Neon, **Dashboard**, bouton **Connect**, la base de l'application, **Connection pooling** coché (l'adresse doit contenir `-pooler`). Deux cas, selon ce que Neon propose :
   - **L'écran propose le rôle `courses_runtime`** : choisissez-le. Si l'adresse affichée **contient** le mot de passe, copiez-la. Si elle ne contient **pas** de mot de passe, ou un texte à remplacer (Neon ne connaît pas le mot de passe d'un rôle créé en SQL, d'après nous : à constater), faites comme dans le cas suivant.
   - **L'écran ne propose pas ce rôle**, ou son adresse ne convient pas : prenez l'adresse **avec pooler du rôle propriétaire** (celle que l'écran propose par défaut) et copiez-la. À l'étape 5, vous y remplacerez, **dans le champ de Vercel**, l'utilisateur et le mot de passe : `postgres://` **`courses_runtime`** `:` **le mot de passe** `@` le reste de l'adresse, **sans rien d'autre à changer** (ni le nom d'hôte, qui garde `-pooler`, ni la base, ni la fin `?sslmode=…`).
   - Dans les deux cas, le mot de passe va **du gestionnaire de mots de passe au champ de Vercel**, sans autre étape : pas de message, de note, de fichier ni de document. Un mot de passe de lettres et de chiffres seulement (étape 1) évite tout encodage.
5. **La coller dans Vercel**, sans la lire ni la recopier ailleurs : projet Vercel, **Settings**, **Environment Variables**, `DATABASE_URL`, environnement **Production** seul, **Edit**, valeur = l'adresse de l'étape 4 (dans le second cas, après avoir remplacé l'utilisateur et le mot de passe dans le champ), laissez **Sensitive** activé, **Save**. Ne touchez **pas** à `DATABASE_URL_UNPOOLED` : c'est elle qui garde le rôle propriétaire pour les migrations.

   **Si Vercel refuse de modifier `DATABASE_URL`** (l'étape 2 dit que les variables de l'intégration de Neon ne se modifient pas) : **avant toute chose**, copiez dans Neon (**Connect**, rôle propriétaire, **sans** pooler) l'adresse directe, et gardez-la sous la main. Déconnecter la base du projet (Storage, la base, la connexion au projet) retire d'ordinaire **toutes** les variables que l'intégration avait ajoutées, `DATABASE_URL_UNPOOLED` comprise. Recréez alors à la main, pour **Production seulement**, les **deux** : `DATABASE_URL` (adresse avec pooler, rôle `courses_runtime`) et `DATABASE_URL_UNPOOLED` (adresse directe, rôle propriétaire), chacune en **Sensitive**. Si vous êtes bloqué, arrêtez-vous ici : tant que vous ne redéployez pas, rien ne change en ligne. Dites-le au chef de projet.
6. **Redéployer** : onglet **Deployments**, le dernier déploiement de production, **⋯ → Redeploy**. Un seul redéploiement suffit : la migration (et donc l'octroi des droits) tourne pendant le build, avant que la nouvelle version réponde.
7. **Lire le journal du build** (onglet **Deployments**, le déploiement, **Build Logs**). Vous devez y trouver, vers la fin :

   ```text
   Rights of the application's database user: up to date.
   The application's database user can read and write the data, delete only the sign-in records, and cannot change the schema.
   ```

   Une ligne qui commence par `Warning:` dit ce qui reste trop large ou manque : copiez-la telle quelle au chef de projet (elle ne contient ni adresse, ni nom d'hôte, ni nom de rôle).
8. **Vérifier l'application** : ouvrez-la sur un téléphone, modifiez un repas, puis ouvrez-la sur le second appareil : la modification arrive. Connectez-vous avec un code sur un appareil de plus. **Déconnectez-vous, puis reconnectez-vous** (menu de l'application, déconnexion, nouveau code) : c'est le seul geste qui exerce les suppressions des tables de connexion avec le nouveau rôle. Si tout cela marche, c'est terminé.

### Si quelque chose ne va pas

- **Le build échoue avec « The database user of DATABASE_URL does not exist »** : le rôle n'existe pas encore (ou le nom de l'adresse ne correspond pas). Le déploiement échoue et **la version précédente reste en ligne**, intacte. Créez le rôle (étape 2) ou corrigez `DATABASE_URL`, puis redéployez.
- **Le build échoue avec « is a superuser or owns the schema »** : l'utilisateur de `DATABASE_URL` est un rôle qui peut déjà tout faire ; on ne peut pas réduire ses droits. Utilisez le rôle créé à l'étape 2.
- **Le build échoue avec « cannot connect »** : l'adresse ou le mot de passe de `DATABASE_URL` est faux (un mot de passe recopié à la main, un reste de `<mot de passe>`), ou le pooler ne reconnaît pas le rôle. La version précédente reste en ligne. Refaites l'étape 4, 5 et 6 ; si cela échoue encore, revenez à l'ancienne adresse (ci-dessous) et prévenez le chef de projet.
- **Le build échoue avec « lacks rights » ou « cannot use the schema »** : le build a lu un droit manquant. La version précédente reste en ligne ; copiez la ligne telle quelle au chef de projet, sans la modifier.
- **Le build passe, mais l'application répond des erreurs** (la synchronisation échoue, des `permission denied` dans les journaux de Vercel) : un droit que le contrôle ne connaît pas manque. Revenez en arrière (ci-dessous) et prévenez le chef de projet avec la ligne du journal.
- **Revenir en arrière.** Le plus simple : **Deployments → la version précédente → ⋯ → Instant Rollback**. Une version garde les variables avec lesquelles elle a été construite : elle reprend donc l'ancienne `DATABASE_URL`. Sinon, remettez l'ancienne adresse dans `DATABASE_URL` (celle de Neon : **Connect**, rôle propriétaire, pooler) et redéployez. Les droits accordés au rôle `courses_runtime` ne gênent personne : **laissez-le en place**. (Le supprimer demande d'abord `grant courses_runtime to current_user;`, car depuis Postgres 16 le créateur d'un rôle n'hérite plus de ses droits ; puis `drop owned by courses_runtime; drop role courses_runtime;`, une fois qu'aucune version en ligne ne l'utilise. À constater.) Après un Instant Rollback, Vercel ne met plus en ligne automatiquement les déploiements suivants : promouvez la version corrigée à la main (**⋯ → Promote**).
- **Changer le mot de passe du rôle** : `alter role courses_runtime password '<nouveau mot de passe>';` dans le SQL Editor, puis la même opération que les étapes 4 à 6 (adresse, Vercel, redéploiement). Pendant ce temps, l'application échoue à se connecter : à faire à un moment calme.

### Ce que l'équipe doit savoir

- Les tests des routes (`src/server/auth/routes.pgtest.ts`) tournent avec un rôle qui n'a que ces droits (`openRuntimeDatabase`, `src/db/testing.ts`) : une requête qui demanderait plus échoue en CI. Un test dédié (`src/db/runtime-access.pgtest.ts`) vérifie ce que le rôle ne peut pas faire et qu'une table ajoutée reçoit ses droits.
- Si l'application doit un jour supprimer des lignes d'une autre table, c'est un choix à justifier : ajouter la table à `RUNTIME_DELETABLE_TABLES` (`src/db/runtime-access.ts`) est la seule modification de droits à faire, et un test la rend visible dans la revue.
- La purge du journal de synchronisation (`pnpm db:purge-journal`, #253) tourne avec l'identité des migrations, à la fin de chaque déploiement : jamais avec celle de l'application. C'est la seule étape du build dont l'échec n'est qu'un avertissement : `Warning: the journal could not be purged` ne demande rien, le déploiement suivant réessaie.
- **Postgres avant la version 15** : le schéma `public` donne `CREATE` à tout le monde. L'octroi le retire à `PUBLIC` pour le schéma de l'application. Neon utilise Postgres 18, où ce droit n'est déjà plus donné.

### Ce qui reste à constater dans votre compte

Rien de ceci n'a pu être vérifié sans toucher aux comptes (tout l'octroi et la lecture des droits l'ont été sur un Postgres de test) :

1. **L'écran de Neon.** Les libellés de la console (**SQL Editor**, **Connect**, le choix du rôle, **Connection pooling**) sont donnés de mémoire : s'ils diffèrent, suivez l'esprit (une adresse **avec pooler**, pour le rôle `courses_runtime`).
2. **L'appartenance à `neon_superuser`** d'un rôle créé en SQL : on attend que le contrôle de l'étape 3 donne `false`. Si c'est `true`, le rôle lit et écrit tout et le journal l'indiquera.
3. **Que le pooler de Neon accepte ce rôle** (il lit les rôles de la base ; un rôle créé en SQL doit être reconnu sans autre réglage).
4. **Que Vercel permet de modifier `DATABASE_URL`**, variable ajoutée par l'intégration de Neon (l'étape 2 dit qu'on ne peut pas modifier ces variables). Sinon : retirer cette variable de l'intégration (Storage, la base, la connexion au projet) et la recréer à la main, **avec le même nom**, pour Production seulement.
5. **Que l'ancienne `DATABASE_URL` revient avec un Instant Rollback**, comme on l'attend d'une version qui garde ses variables.
6. **Ce que l'écran Connect de Neon donne pour un rôle créé en SQL** : le rôle est-il proposé, et l'adresse contient-elle un mot de passe ? Neon ne connaît pas ce mot de passe, d'après nous : l'étape 4 donne la marche à suivre dans les deux cas, sans que le mot de passe passe ailleurs que du gestionnaire de mots de passe au champ de Vercel.

## Ajouter un membre de la famille

Les personnes qui peuvent se connecter sont toutes dans **une seule variable**, `AUTH_MEMBERS` : une table qui donne, pour chaque adresse, le prénom affiché. Tout le monde a les mêmes droits : mêmes menus, mêmes plats, même liste ; chacun peut tout modifier et supprimer. Le compte d'une personne est attaché à son **adresse** : l'ordre de la table et le prénom n'y changent rien.

**La valeur à saisir**, sur une seule ligne (valeurs fictives) :

```text
{"camille@example.test":"Camille","alex@example.test":"Alex","sam@example.test":"Sam"}
```

- Chaque entrée est `"adresse":"prénom"`, entre guillemets droits `"`, séparée de la suivante par une virgule ; pas de virgule après la dernière.
- **Pas de guillemets ni d'apostrophes autour** de la table : Vercel enregistre la valeur telle que vous la tapez, et des guillemets autour la feraient refuser.
- Un éditeur de texte qui transforme `"` en guillemets typographiques (`“ ”`) rend la valeur illisible : tapez-la ou collez-la directement dans Vercel.

**Ajouter quelqu'un :**

1. Vercel, **Settings → Environment Variables**, la variable `AUTH_MEMBERS` (environnement **Production**), **⋯ → Edit**.
2. Ajoutez son entrée à la fin, après une virgule : `,"sam@example.test":"Sam"` juste avant le `}` final. Enregistrez.
3. **Refaites un déploiement** : la variable n'est lue qu'au déploiement suivant. **Deployments**, le dernier déploiement de production, **⋯ → Redeploy**.
4. La personne ouvre l'application, saisit son adresse et reçoit son code.

Si la valeur est mal formée (JSON invalide, adresse invalide, prénom vide ou de plus de 60 caractères, deux fois la même adresse, plus de 50 personnes), **le déploiement échoue** : le journal de build dit quoi et à quelle position (« entry 3 »), sans jamais recopier une adresse, et la version en ligne reste en place. Corrigez, puis redéployez.

**Retirer quelqu'un :** enlevez son entrée (et la virgule qui la précède), enregistrez, refaites un déploiement. (Ce que cela ferme, et ce que cela ne ferme pas : [`incident.md`](incident.md).) Ses sessions sont refusées : son appareil se verrouille, **sans rien effacer**, et son adresse ne reçoit plus de code. Si vous la remettez plus tard, elle retrouve le même compte ; son appareil demande un nouveau code, puis tout réapparaît.

**Si la personne retirée ou renommée est celle d'`AUTH_ADMIN`**, changez ou supprimez aussi cette variable avant de redéployer : sinon, le déploiement échoue en la nommant, et la version en ligne reste en place, avec l'ancienne table.

**Changer le prénom de quelqu'un :** modifiez son prénom dans la table et redéployez. C'est le même compte ; le nouveau prénom s'affiche partout à la synchronisation suivante.

**Changer `AUTH_SECRET`** (étape 5) : le compte de chacun est calculé avec cette clé. Après le changement et le redéploiement, chaque appareil se verrouille une fois sans rien effacer, demande un code pour la même adresse, puis envoie ce qui attendait. Les anciens conflits gardent le prénom de leur auteur.

**En cas d'erreur dans l'une de ces deux variables :** une adresse mal tapée ou retirée, ou un `AUTH_SECRET` changé, ferme pour de bon les sessions concernées, et corriger la variable ne les rouvre pas. Rien n'est perdu sur les appareils : une fois la variable corrigée et l'application redéployée, chacun demande un nouveau code, puis tout réapparaît.

**Après six mois :** une session prend fin six mois après la connexion, même si l'appareil sert tous les jours. Au déploiement de cette règle (ticket #220), un appareil connecté depuis plus de six mois demande donc aussitôt un nouveau code, sans rien perdre.

**Changer l'adresse de quelqu'un :** c'est un **nouveau compte** pour l'application (ses anciens conflits gardent son prénom). Dans l'ordre :

1. Sur chacun de ses appareils, vérifiez qu'elle est **synchronisée** : l'indicateur de synchronisation dit « À jour », sans modification en attente.
2. Remplacez l'adresse dans la table, enregistrez, redéployez.
3. Sur chacun de ses appareils, elle se **déconnecte** (cela efface l'appareil ; l'écran prévient s'il restait des modifications en attente), puis se connecte avec la nouvelle adresse. Les menus, plats et listes reviennent du serveur.

**Au premier passage à `AUTH_MEMBERS`** (ticket #135), les anciennes variables `AUTH_MEMBER_1_EMAIL`, `AUTH_MEMBER_1_NAME`, `AUTH_MEMBER_2_EMAIL` et `AUTH_MEMBER_2_NAME` ne sont plus lues :

1. **Avant la fusion**, créez `AUTH_MEMBERS` (Production) avec les deux adresses actuelles. La version en ligne l'ignore ; ne supprimez pas encore les anciennes variables.
2. Après la fusion et son déploiement, chaque appareil demande **une fois** un code : il se verrouille sans rien effacer, accepte la même adresse, et envoie ensuite ce qui attendait. Rien n'est perdu.
3. Supprimez ensuite les quatre anciennes variables, quand vous voulez : le journal de build les signale tant qu'elles existent. Pas besoin de redéployer pour cela.

Si `AUTH_MEMBERS` manque au déploiement, celui-ci échoue en la nommant, et l'ancienne version reste en ligne : créez-la, puis redéployez.

## Revenir en arrière

**Revenir à la version précédente** : Vercel, **Deployments**, la version précédente en ligne, **⋯ → Instant Rollback**. Sur l'offre gratuite, seule la version immédiatement précédente est proposée. Après un retour arrière, Vercel **ne met plus en ligne automatiquement** les nouveaux merges : pour reprendre le cours normal, **promouvez** un déploiement (**⋯ → Promote to Production**) depuis la liste des déploiements. Les Deployment Checks de l'étape 9 supposent cette attribution automatique : tant qu'elle est désactivée, ils ne servent à rien.

**Revenir à un état passé de la base** (migration fautive, suppression par mégarde, import raté) : voir [`backup-restore.md`](backup-restore.md), qui dit aussi comment faire une copie avant une opération risquée et ce que la restauration implique pour l'application et pour les appareils.

**Un retour arrière ne défait pas les migrations de la base.** Il remet en ligne l'ancien code face à une base déjà migrée. Cela fonctionne tant que chaque migration reste compatible avec la version précédente de l'application, ce qui est la règle de l'équipe : une migration **ajoute** (table, colonne facultative) ; ce qui supprime ou renomme se fait en **deux versions**, la seconde ne partant qu'une fois la première sûre. Une migration déjà fusionnée n'est jamais modifiée.

**Si une migration échoue** : le déploiement échoue, la version en ligne ne change pas, et la migration qui a échoué est annulée en entier (chacune tourne dans une transaction). Les migrations précédentes du même déploiement, elles, restent appliquées. On corrige par une **nouvelle** migration, jamais en modifiant l'ancienne ; prévenez l'équipe en donnant le nom du fichier et le message.

## Quand un déploiement échoue, quoi regarder

Vercel, **Deployments**, le déploiement en échec, **Build Logs**. Le premier message en rouge donne la cause.

| Ce qu'on lit                                                                      | Ce que ça veut dire                                                         | Quoi faire                                                                                                 |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `The production environment is incomplete` suivi de noms de variables             | Une variable manque ou est mal formée (jamais sa valeur dans le journal).   | Corriger dans **Settings → Environment Variables**, puis **Redeploy**.                                     |
| `DATABASE_URL_UNPOOLED points at the pooled endpoint`                             | L'adresse directe a été remplacée par l'adresse avec pooler.                | Remettre l'adresse directe (sans `-pooler`) : reconnecter la base à Vercel ou recopier celle de Neon.      |
| `Migration 000X_….sql failed`                                                       | Une migration a échoué ; elle a été annulée.                                | Voir « Revenir en arrière » ci-dessus ; prévenir l'équipe.                                                 |
| Une version de pnpm autre que 12.30.1 en tête du journal                           | Vercel n'a pas pris la version de pnpm du dépôt.                            | Vérifier la variable `ENABLE_EXPERIMENTAL_COREPACK=1` (Production) ; sinon prévenir l'équipe.              |
| Une erreur sur la version de Node                                                  | Vercel n'a pas pris la version de Node du dépôt.                            | **Settings → Build and Deployment → Node.js Version : 26.x** ; sinon prévenir l'équipe.                    |
| `Cannot precache N of the 10 screens`, suivi de listes de dossiers et de fichiers    | Le service worker ne trouve pas les écrans que `next build` a préparés.     | Copier **tout** le message, listes comprises, et le transmettre à l'équipe : il dit où les écrans ont été cherchés et ce que le build contenait à la place. Rien n'est en ligne, les migrations n'ont pas tourné. |
| Un échec de `next build` (erreur de code)                                          | Le code fusionné ne se construit pas.                                       | Prévenir l'équipe : le correctif passe par une PR. En attendant, la version précédente reste en ligne.     |

**Lire l'échec d'une migration.** Le journal du build ne montre **que des faits sûrs**, jamais le message complet de la base (il peut citer une valeur de vos données). Exemple fictif :

```text
Migration 0042_add_members.sql failed.
  error: error
  code: 23505
  table: members
  column: email
  constraint: members_email_key
  routine: _bt_check_unique
```

La première ligne dit **quelle migration** (c'est le nom du fichier de `src/db/migrations/`). `error:` est la nature de l'erreur (`error` pour une erreur de la base). `code:` est un **SQLSTATE**, le code d'erreur standard de Postgres sur cinq caractères : `23505` est une valeur en double, `23503` une clé étrangère, `42P01` une table qui n'existe pas ; la liste est dans la documentation de Postgres, annexe « PostgreSQL Error Codes ». `table`, `column`, `constraint` et `routine` disent **où**, par leurs noms seulement. Pour obtenir le **message complet**, rejouez la migration **sur une base locale** (`pnpm db:migrate` avec `DATABASE_URL` pointant sur votre base de test), jamais en le demandant à la production, et ne le collez dans aucun ticket ni conversation avant de l'avoir relu : il peut contenir une de vos données.

Quand l'application **est en ligne mais se comporte mal** : **Logs** du projet (journaux d'exécution).

- La connexion répond une erreur d'indisponibilité, et le journal dit `Sign-in is not configured:` suivi de **noms** de variables : une variable de connexion manque ou est invalide ; corriger puis **Redeploy**.
- L'indicateur affiche « Synchronisation impossible » : regarder dans les journaux si la base répond. Sur l'offre gratuite, d'après la documentation de Neon, la base peut s'endormir après un moment d'inactivité ; la première requête qui la réveille prend alors quelques secondes de plus. Si l'indicateur reste en erreur, rouvrir l'application.
- L'indicateur affiche « Reconnexion requise » : la session a expiré ou le secret a changé ; se reconnecter.

## En-têtes de sécurité

Chaque réponse de l'application (écrans, routes de l'API, `sw.js`, manifeste) porte des _headers_ de sécurité, posés dans `next.config.ts` (liste `securityHeaders`) :

| Header                                  | Valeur                                                                                         | Ce que cela fait                                                                                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Content-Type-Options`                | `nosniff`                                                                                      | Le navigateur s'en tient au type déclaré de chaque fichier.                                                                                                       |
| `Referrer-Policy`                       | `same-origin`                                                                                  | L'adresse d'une page n'est transmise à aucun autre site (ni à Sentry, ni aux sites de recettes) ; nos propres routes lisent `Origin`, pas `Referer`.              |
| `Permissions-Policy`                    | `accelerometer=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), …`            | Les fonctions du navigateur que l'application n'utilise pas lui sont fermées. Pour en utiliser une un jour, la retirer de la liste.                              |
| `X-Frame-Options` et `frame-ancestors` | `DENY` et `Content-Security-Policy: frame-ancestors 'none'`                                    | Aucun autre site ne peut afficher une page de l'application dans un cadre. Les deux disent la même chose, pour les navigateurs qui n'en connaissent qu'un.        |
| `Cross-Origin-Opener-Policy`            | `same-origin`                                                                                  | Une page ouverte depuis un autre site ne partage pas son groupe de fenêtres avec l'application (qui n'ouvre aucune fenêtre elle-même).                            |
| `X-Powered-By`                          | absent (`poweredByHeader: false`)                                                              | Le serveur n'annonce plus le nom du framework.                                                                                                                    |

Le test `e2e/security-headers.spec.ts` lit ces headers sur un écran, une route de l'API et `sw.js`.

**`Strict-Transport-Security` (HSTS)** : il force le navigateur à n'ouvrir le site qu'en HTTPS. L'hébergeur l'envoie peut-être déjà ; **à constater** avant d'en ajouter un (deux en double seraient inutiles). Dans un terminal :

```bash
curl -sI https://courses.example.test | grep -i strict-transport-security
```

(remplacez l'adresse par celle de votre application). Une ligne `strict-transport-security: max-age=…` : rien à ajouter. Aucune ligne : le dire au chef de projet, qui fera ajouter le header.

**Attention : `curl` ne montre pas nos headers en production.** Vercel répond à `curl` par sa page de contrôle du navigateur (statut `429`, header `x-vercel-mitigated: challenge`), qui ne porte pas les headers de l'application : « aucune ligne » n'est donc pas une réponse avec cette commande. Lisez les headers depuis un vrai navigateur, sur la page ouverte :

- onglet **Network** des outils de développement : rechargez la page, cliquez sur la première ligne (le document), lisez **Response Headers** ;
- ou, dans la **Console** de la page ouverte : `fetch(location.href).then(r => console.log([...r.headers]))` (les headers apparaissent sous forme de paires nom / valeur).

Ne cherchez pas à contourner le contrôle de Vercel : le lire dans un navigateur suffit.

### Content-Security-Policy, en mode « rapport seul »

Une _Content-Security-Policy_ (CSP) dit au navigateur d'où une page peut charger des scripts, des styles, des images, et vers où elle peut envoyer des requêtes. Celle de l'application est envoyée aujourd'hui en **`Content-Security-Policy-Report-Only`** : le navigateur **n'applique rien** et signale ce que la politique aurait refusé. Elle est construite au build (`src/server/security/content-security-policy.ts`), sur tous les chemins (écrans, `sw.js`, routes de l'API : une règle unique ; le navigateur n'interprète la CSP que pour les documents et les workers), et **seulement dans un build de production** : le serveur de développement (`pnpm dev`) a besoin d'`eval` et d'un websocket que la politique refuse, et se remplirait de violations.

```text
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self'; connect-src 'self' <origine de Sentry>;
worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self';
form-action 'self'; report-uri <adresse de rapport de Sentry>
```

(sur une seule ligne dans le header). Ce qu'elle **refuserait** : tout script, requête, police, image, worker, manifeste, cadre ou cible de formulaire venant d'une autre origine que la nôtre et que celle de Sentry, les plugins, et un changement de `<base>`. Ce qu'elle **laisse** : les scripts et styles écrits dans la page même (`'unsafe-inline'`). Pas de _nonce_ ni d'empreinte : les écrans sont des documents statiques, servis hors ligne par le _service worker_, et leurs scripts en ligne (la charge du routeur, le script du thème) changent avec chaque page et chaque build. C'est une défense en profondeur, pas une CSP stricte. `frame-ancestors 'none'` est **imposé** à part (tableau ci-dessus) : il est ignoré en mode rapport seul.

**Ce qui part vers Sentry.** L'adresse de rapport est calculée **au build** à partir du DSN (`NEXT_PUBLIC_SENTRY_DSN`, la variable de Vercel déjà utilisée par le navigateur) : rien du DSN, de l'organisation ni du projet n'est écrit dans le dépôt. Sans DSN (la CI, le développement), la politique n'a ni origine Sentry ni `report-uri` ; un DSN illisible donne la même politique, avec un avertissement dans le journal du build, jamais un header cassé. Quand le navigateur constate une violation, **il envoie lui-même** un rapport à cette adresse (notre code n'est pas en jeu) : l'adresse de la page, l'adresse bloquée, la directive concernée, la politique, et pour un script ou un style en ligne, le fichier, la ligne et la colonne. L'adresse de rapport porte aussi l'environnement (`production`) et la _release_ (le commit du déploiement, `VERCEL_GIT_COMMIT_SHA`, la même que celle du SDK) : un rapport dit ainsi de quelle version il vient, ce qui compte parce qu'un document gardé par le _service worker_ garde la politique de l'ancienne version. Une valeur absente ou qui n'est pas faite de lettres, de chiffres et de `. _ -` est omise de l'adresse. **Jamais** d'extrait du script ou du style (`report-sample` est absent de la politique), de cookie, de contenu du foyer ni d'adresse e-mail ; les routes de l'application n'ont aucun paramètre et le fragment d'une adresse (où se trouve le jeton du lien de connexion) n'est jamais envoyé. Sentry voit, comme pour toute requête, l'adresse IP et le user-agent. **Deux résidus** : l'adresse de la page d'où l'on arrive (_referrer_) et une adresse bloquée peuvent être celles d'un autre site (une messagerie web, le script qu'une extension de navigateur injecte) ; les extensions produisent aussi des violations sans rapport avec notre code. Les réglages de nettoyage de Sentry (votre compte) peuvent les réduire.

**À constater après la mise en ligne** (en lecture seule, côté Sentry) : que les rapports sont acceptés sans rien activer, leur place dans le quota, et que Safari sur iPhone en envoie (`report-uri` : à constater avec un rapport provoqué sur l'application installée). Écran : la page **Security Headers** des réglages du projet donne l'adresse attendue (_à constater_).

**Passer à la politique imposée** (étape suivante, après quelques jours d'usage sans rapport inexpliqué, iPhone installé compris) : renommer le header `Content-Security-Policy-Report-Only` en `Content-Security-Policy` dans `policyHeaders` (`next.config.ts`), et ajouter `upgrade-insecure-requests` à la politique ; ce sera une PR à part.

**Ajouter une origine** (un service dont le navigateur chargerait un fichier ou à qui il enverrait des données) : l'ajouter à la directive qui convient dans `contentSecurityPolicy` (`src/server/security/content-security-policy.ts`) et à son test, puis constater que `e2e/csp.spec.ts` reste vert. Une future relecture d'écran par Sentry (_replay_) demanderait aussi `worker-src blob:` ; **ne pas l'ajouter maintenant** : l'application n'a pas de replay.

Le test `e2e/csp.spec.ts` ouvre chaque écran, en ligne puis hors ligne (documents servis par le _service worker_ avec l'en-tête enregistré avec eux), et échoue au moindre événement `securitypolicyviolation` ; il vérifie aussi que la politique est bien présente sur la page lue (un `eval` provoqué doit être signalé). `e2e/security-headers.spec.ts` lit le header sur un écran, une route de l'API et `sw.js`.

## Ce qui protège cette application privée

- **Connexion obligatoire** pour tout ce qui touche aux données : seules les adresses des membres du foyer, déclarées dans la variable d'environnement `AUTH_MEMBERS`, peuvent recevoir un code (voir [`auth.md`](auth.md)). La page de connexion est publique ; le reste de l'application n'affiche que ce que contient l'appareil, et la synchronisation refuse tout sans session.
- **Headers de sécurité** : voir la section précédente (pas de type deviné, pas d'affichage dans le cadre d'un autre site, fonctions du navigateur non utilisées fermées).
- **Dépendances** : une version n'est installée que 3 jours après sa publication (pnpm) et proposée que 3 jours après (Dependabot), aucune dépendance n'exécute de script à l'installation, et un audit en CI signale les avis de sécurité connus : voir `docs/dependencies.md`.
- **Pas d'indexation** : `robots.txt` interdit tous les robots et chaque réponse porte `X-Robots-Tag: noindex, nofollow, noarchive`. Aucune page n'apparaît dans un moteur de recherche (contrôle à l'étape 7).
- **Un secret qui a pu fuir, un membre à retirer, un appareil perdu** : [`incident.md`](incident.md) dit quoi faire, dans quel ordre, et ce qu'on doit voir.
- **Refus de démarrer sans configuration** : la configuration de connexion est contrôlée à chaque requête (les routes de connexion répondent alors une erreur d'indisponibilité, journal à l'appui) **et**, depuis ce guide, **au build** : un déploiement de production auquel il manque une variable échoue avant d'avoir rien construit. `AUTH_SECRET` et `APP_URL` sont obligatoires, le transport `capture` est refusé. Le caractère aléatoire d'`AUTH_SECRET` et le chiffrement des adresses de base ne sont contrôlés **qu'au build** : une valeur refusée laisse la version précédente en ligne, sans arrêter la synchronisation de personne. Hors de Vercel, ce contrôle se fait au démarrage du serveur (voir « Hors de Vercel », étape 5).
- **Dépôt public, `main` protégé** : le code est public ; le ruleset « Protect main » impose une PR, le squash seul et les contrôles `Quality checks` et `E2E tests` verts sur une branche à jour, sans exception (voir [`merge-process.md`](merge-process.md)). Un signalement de faille passe par [`SECURITY.md`](../SECURITY.md).
- **Aucun secret dans le dépôt** : les valeurs vivent dans Vercel (type Secret pour le secret et la clé Resend), jamais dans git.
- **Base chiffrée** : la connexion à Neon utilise TLS, certificat vérifié.
- **Application à droits réduits sur la base** (étape 12) : l'application lit et écrit les données, sans pouvoir changer le schéma ni vider une table, et les migrations gardent l'identité propriétaire. Tant que l'étape n'est pas faite, le build avertit.
- **Un seul environnement, pas de copie de la base** : pas de déploiement de test, donc pas de deuxième base à protéger.

## Ce qui n'a pas pu être vérifié sans les comptes

Ce guide et le dépôt ont été vérifiés **sans** créer ni toucher le moindre compte : build de production en local, migrations sur un Postgres de test (jusqu'à `Database is up to date.`), tests de la configuration, du service worker et des en-têtes. Ce qui suit ne peut se constater qu'au premier déploiement ; **le chef de projet et vous le contrôlez à l'étape 7** :

1. Que Vercel prend bien la version de **pnpm 12.30.1** (variable `ENABLE_EXPERIMENTAL_COREPACK`) et celle de **Node 26** (`engines.node` à `26.x`).
2. Que **`vercel.json`** est lu comme prévu : commande de build, région `fra1`, et **aucun déploiement des branches autres que `main`** (aucun déploiement de PR ne doit apparaître).
3. Que le **service worker** est bien servi par Vercel, à jour et avec son en-tête `Cache-Control` (contrôles de l'étape 7 : les lignes `Service worker:` du journal, `/sw.js` en `200`, l'ouverture hors ligne). Le chemin qu'il prend est établi d'après le code de Next.js et de l'adaptateur de Vercel, et reproduit en local avec un adaptateur qui l'imite (voir « Le service worker sur Vercel ») ; seul un déploiement le constate.
4. Que la **connexion à Neon** fonctionne telle quelle (TLS, pooler, réveil de la base) depuis les fonctions de Vercel, et que `pnpm db:migrate` joint la base **depuis l'environnement de build** de Vercel.
5. Que le **verrou consultatif et les transactions** de la synchronisation se comportent derrière le pooler de Neon. L'analyse du code dit que oui (voir ci-dessous), mais seul un essai à deux appareils le prouve : c'est le contrôle de synchronisation de l'étape 7.
6. Que **Resend** délivre : réception, délai, indésirables. Le domaine d'envoi est la partie la plus sujette aux surprises (DNS).
7. Les **Deployment Checks** (étape 9). Constaté sur le premier merge fait avec les deux contrôles créés : Vercel a retenu la version le temps de la CI, puis l'a mise en ligne environ une seconde après les statuts. Restent à constater, car cela ne se voit que dans votre compte et que cela n'est pas arrivé :
   - que **Force Promote** libère une version retenue, et qu'une relance de la CI (« Re-run all jobs ») met à jour la décision de Vercel ;
   - que Vercel retient bien une version quand aucun statut n'est écrit (cas d'un commit dont la CI a été remplacée avant de démarrer).
   Côté dépôt, le script qui écrit les statuts est testé avec un `gh` factice (succès, échec, annulation, saut, résultat vide ou inconnu).
8. Que le **modèle de l'offre gratuite** de Neon et de Vercel (limites, mise en veille) convient à l'usage du foyer : à regarder dans les pages de tarifs et de limites.
9. Que les **journaux et les traces** de l'étape 10 s'affichent comme décrit : une ligne avec votre prénom pour une synchronisation, et une requête à la base dans une trace (après avoir ajouté la règle d'échantillonnage). Le contenu des lignes et des spans est vérifié par les tests du dépôt ; leur affichage dans Vercel ne se constate que dans votre compte.
10. Que l'avertissement `pg` sur `sslmode` **a disparu** du journal de Vercel après le déploiement qui contient le mode strict imposé par le code (étape 2), et qu'une synchronisation passe. Le code et ses tests le montrent avec de fausses adresses ; seule la base de production le constate.
11. Que **Sentry** (étape 11) reçoit les erreurs, les traces et les logs d'un téléphone et du serveur avec le prénom et sans adresse, que les **source maps** s'appliquent, que les volumes de spans et de logs tiennent dans l'offre, et que les libellés de son interface sont ceux du guide. Le dépôt est vérifié sans compte : les tests couvrent chaque règle de nettoyage, et un essai sur le build de production, avec une fausse DSN et un récepteur local, a fait passer de vraies traces et de vrais logs par le SDK.
12. L'**identité d'exécution de la base** (étape 12) : les six points listés à la fin de cette étape (écran de Neon, appartenance à `neon_superuser`, rôle accepté par le pooler, modification de `DATABASE_URL` dans Vercel, Instant Rollback, adresse du rôle dans l'écran Connect).

## Pour l'équipe : ce qui change dans le travail courant

- **Deux adresses de base** : `DATABASE_URL` (exécution ; avec pooler en production) et `DATABASE_URL_UNPOOLED` (migrations et import, exigent une session continue). Partout ailleurs (poste de développement, CI), `DATABASE_URL` suffit et sert aux deux. `pnpm db:migrate` et `pnpm db:import-menus` **refusent** une adresse avec pooler, et une adresse non chiffrée vers une autre machine (#325).
- **Délais du serveur (#253)** : 5 s par requête SQL, 15 s pour attendre le verrou des pushes, 60 s par route (`maxDuration`, contre 300 s par défaut chez Vercel). Valeurs et raisons : [sync.md](sync.md), « Limites ». Toute nouvelle transaction du serveur commence par `beginBounded`, et une requête seule passe par `inTransaction` ou `inPoolTransaction` (`src/db/bounded.ts`). Toute nouvelle route exporte `maxDuration`.
- **Ce qui fonctionne derrière le pooler de Neon** (PgBouncer en mode transaction, d'après la documentation de Neon) : le code du serveur n'utilise que des **verrous consultatifs de transaction** (`pg_advisory_xact_lock`, pris dans la synchronisation, l'import et la connexion), des transactions ouvertes et fermées sur **une même connexion** prise au pool, et aucune instruction de session (pas de `set` qui dure plus que sa transaction, pas de requête nommée, pas de `listen`). Seul `set local` est permis, dans une transaction : il finit avec elle et ne suit pas la connexion chez le client suivant du pooler (`src/db/bounded.ts`, testé dans `bounded.pgtest.ts`). Ces usages sont ceux que le pooler permet. **Le verrou de session `pg_advisory_lock` des migrations, lui, ne tiendrait pas** : d'où l'adresse directe. À ne pas introduire dans le code serveur : `set`/`reset`, `listen`/`notify`, tables temporaires, `prepare`, verrou de session.
- **Deux identités de base** (étape 12) : `pnpm db:migrate` accorde les droits de l'application à l'utilisateur de `DATABASE_URL` quand il diffère de celui de `DATABASE_URL_UNPOOLED` (le code ne connaît aucun nom de rôle), puis `pnpm db:check-runtime` les relit avec la connexion de l'application : avec deux utilisateurs différents, **le build échoue** si l'application ne peut pas se connecter, utiliser le schéma, ou si un droit nécessaire manque ou ne peut pas être lu (la version précédente reste en ligne) ; un droit en trop, ou un seul utilisateur, ne donne qu'un avertissement. Une nouvelle table reçoit ses droits au déploiement qui la crée ; un `DELETE` hors des tables de connexion demande de modifier `RUNTIME_DELETABLE_TABLES`.
- **Le build ne lit pas la base** (et la CI le garantit : le build y tourne sans `DATABASE_URL`). Une route qui interrogerait Postgres à la construction ferait échouer le build. Les routes de synchronisation sont dynamiques.
- **Un nouvel écran** s'ajoute toujours à `SCREENS` de `scripts/build-service-worker.mjs` (voir `CLAUDE.md`).
- **Le service worker sur Vercel.** Vercel branche son adaptateur sur `next build` (variable `NEXT_ADAPTER_PATH`, ligne `Running onBuildComplete from Vercel` du journal). Deux conséquences, que `scripts/build-output.mjs` prend en charge :
  - **Les écrans prérendus ne sont plus au même endroit.** Avec un adaptateur, quel qu'il soit, Next.js 16.5 les écrit dans `.next/server/route-cache/APP_PAGE/<empreinte>/$/<écran>.html`, et plus dans `.next/server/app/<écran>.html` (fonction `getRouteCacheKey` de Next.js). Le script cherche dans les deux, exige un seul document par écran, et sinon échoue en listant ce que contient `.next/server/`. C'était la cause de l'échec du premier déploiement. Les charges RSC de navigation, intégrées à `sw.js`, sont lues à côté de chaque document.
  - **Le service worker est écrit après la sortie du déploiement.** L'adaptateur copie `public/` dans `.next/output/static/` pendant `next build`, donc avant que `public/sw.js` n'existe. Le builder de Vercel recopie ensuite `public/` à la fin de la commande de build, sans remplacer un fichier déjà là : sur un dépôt fraîchement cloné, c'est ce qui livre `sw.js`. Par précaution, le script copie lui-même `sw.js` et `sw.js.map` dans `.next/output/static/` quand `.next/output/config.json` existe : le service worker déployé reste celui du build même si un ancien `public/sw.js` traînait, ou si une autre version du builder ne faisait plus cette copie. Seul le premier point (les écrans déplacés) a causé l'échec ; celui-ci est une garantie. L'en-tête `Cache-Control` de `/sw.js` vient de `next.config.ts`, que l'adaptateur traduit en règles de routage.
  - **Reproduire en local**, sans compte : `NEXT_ADAPTER_PATH=<un adaptateur> pnpm build`. Un adaptateur qui ne fait rien suffit pour la disposition des écrans ; pour la copie du service worker, un adaptateur dont `onBuildComplete` copie `public/` dans `<distDir>/output/static/` et écrit `<distDir>/output/config.json`, comme celui de Vercel. Ne pas faire de l'adaptateur de Vercel une dépendance du projet.
- **Le job « Report to Vercel »** (`.github/workflows/ci.yml`, script `.github/scripts/report-vercel-status.sh`) n'existe que sur les pushes de `main`. Il écrit deux statuts de commit, `Vercel - courses: Quality checks` et `Vercel - courses: E2E tests`, que les Deployment Checks de Vercel lisent (étape 9). Il n'a que `contents: read` et `statuses: write`, et ne dépend d'aucune action tierce : le statut n'est « réussi » que si le résultat du job est exactement `success`. **Renommer le job `Quality checks` ou `E2E tests`, ou un statut, demande de mettre à jour les contrôles dans Vercel.**
- **Postgres** : Neon crée par Vercel utilise Postgres 18, la CI Postgres 17.12. Les migrations sont du SQL standard ; passer la CI à 18 serait un ticket à part.
- **Tester la commande de build en local** (sans compte, sans base distante) : `pnpm build:vercel` hors de Vercel ne fait que `pnpm build` ; avec `VERCEL_ENV=production` et des variables factices elle fait tout, migrations comprises, sur un Postgres local.

## Sources

Documentation consultée pour écrire ce guide et le paramétrage (décembre 2026) :

- Vercel : [versions de Node prises en charge](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [gestionnaires de paquets](https://vercel.com/docs/package-managers), [Corepack et commande de build](https://vercel.com/docs/builds/configure-a-build), [`vercel.json`](https://vercel.com/docs/project-configuration/vercel-json), [configuration Git (`deploymentEnabled`)](https://vercel.com/docs/project-configuration/git-configuration), [régions des fonctions](https://vercel.com/docs/functions/configuring-functions/region) et [liste des régions](https://vercel.com/docs/regions), [Skew Protection](https://vercel.com/docs/skew-protection), [Deployment Checks](https://vercel.com/docs/deployments/deployment-checks) (dont « GitHub Checks » et « Bypassing Deployment Checks »), [promotion d'un déploiement](https://vercel.com/docs/deployments/promoting-a-deployment), [Vercel pour GitHub](https://vercel.com/docs/git/vercel-for-github), [Instant Rollback](https://vercel.com/docs/instant-rollback), [variables sensibles](https://vercel.com/docs/environment-variables/sensitive-environment-variables), [ajouter un domaine](https://vercel.com/docs/domains/working-with-domains/add-a-domain).
- Journaux et traces (étape 10) : Vercel, [journaux d'exécution](https://vercel.com/docs/logs/runtime), [journaux des fonctions](https://vercel.com/docs/functions/logs), [traçage](https://vercel.com/docs/tracing), [configurer le traçage](https://vercel.com/docs/tracing/configure-tracing) et [`@vercel/otel`](https://vercel.com/docs/tracing/instrumentation) ; Next.js, `node_modules/next/dist/docs/app/guides/open-telemetry.md` et `…/api-reference/file-conventions/instrumentation.md`.
- Neon : [pooling de connexions](https://neon.com/docs/connect/connection-pooling), [intégration gérée par Vercel et variables injectées](https://neon.com/docs/guides/vercel-managed-integration), [régions](https://neon.com/docs/introduction/regions), [pooling serverless](https://neon.com/docs/guides/serverless-connection-pooling).
- Resend : [domaines](https://resend.com/docs/dashboard/domains/introduction), [ajouter et vérifier un domaine](https://resend.com/docs/add-a-domain), [clés d'API](https://resend.com/docs/dashboard/api-keys/introduction).
- Le service worker sur Vercel : la documentation des adaptateurs livrée avec Next.js (`node_modules/next/dist/docs/app/api-reference/adapters/`), le code de Next.js 16.5.3 (`next/dist/build/index.js`, appel de `onBuildComplete` ; `next/dist/server/lib/route-cache-key.js`), et le code publié de l'adaptateur de Vercel, `@vercel/next` 41.0.2 (`dist/index.js` : `NEXT_ADAPTER_PATH`, copie de `public/` après la commande de build ; `dist/adapter/index.js` : `handlePublicFiles`, `config.json`), lu dans un dossier temporaire sans l'exécuter.
- Next.js (documentation livrée avec la version installée) : `node_modules/next/dist/docs/app/guides/deploying-to-platforms.md`, `…/api-reference/config/next-config-js/deploymentId.md`, `…/api-reference/file-conventions/metadata/robots.md`.
