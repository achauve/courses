# Faire tourner l'application dans une image Docker

Ce document décrit l'image Docker de l'application (ticket #324) : la construire, la migrer, la lancer, et ce que doit faire celui qui la lance. L'image est la première marche d'un hébergement hors de Vercel ; elle ne choisit ni l'hébergeur ni l'orchestrateur.

**La production reste sur Vercel**, avec `pnpm build:vercel` (`docs/deployment.md`). Rien de ce qui suit ne change ce déploiement, ni `pnpm build`, ni `pnpm start`, ni `pnpm test:e2e`.

## Construire

À la racine du dépôt, avec Docker :

```bash
docker build --tag courses .
```

L'image est construite en trois étapes : une étape de construction (pnpm, `pnpm build` tel quel, service worker compris), puis une image finale qui ne contient que le serveur Next.js et ce qu'il sert (`output: "standalone"`, demandé par la seule variable `NEXT_OUTPUT=standalone` du `Dockerfile`, donc absent des autres builds), les commandes de la base de données, et rien d'autre : ni pnpm, ni les dépendances de développement, ni les sources. Le processus tourne sous l'utilisateur `node`, sans privilèges.

- **Image de base** : `node:<version>-bookworm-slim`, épinglée par digest dans le `Dockerfile` et suivie par Dependabot (écosystème `docker`, dossier `/` de `.github/dependabot.yml`). Sa version majeure de Node.js doit rester celle de `.nvmrc` : `scripts/dockerfile.test.mjs`, lancé par `pnpm test`, le vérifie.
- **pnpm** est installé avec npm, dans la version du champ `packageManager` de `package.json` (Node.js n'embarque plus Corepack).
- **Taille et durée** : voir la PR du ticket #324 pour les chiffres du moment ; ils dépendent de la machine et du cache de Docker.

### Ce que le build fige dans l'image

Aucune valeur d'environnement n'est écrite dans l'image : la base, les membres et les secrets arrivent au lancement. Deux valeurs, en revanche, sont lues **au build** par Next.js, puis figées dans le code. Elles sont facultatives et se donnent avec `--build-arg` :

| Argument du build                                 | Ce qu'il fige                                                                                                                                                                                                  | Sans lui                                                                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SENTRY_DSN` (adresse du projet Sentry) | Le code Sentry des navigateurs et du service worker, l'adresse de rapport de l'en-tête `Content-Security-Policy-Report-Only` (`next.config.ts`), et l'adresse lue par le serveur. Elle est publique par conception. | Rien de Sentry n'est construit, ni chargé, ni envoyé.                                          |
| `VERCEL_GIT_COMMIT_SHA` (commit à nommer)         | Le nom de la release dans l'en-tête de rapport et dans la configuration Sentry du build (`next.config.ts`), et l'étiquette `org.opencontainers.image.revision` de l'image.                                      | Pas de nom de release : aucune valeur n'est inventée.                                          |

Changer l'une de ces deux valeurs demande de reconstruire l'image. Tout le reste se règle au lancement. Le téléversement des source maps vers Sentry (`SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`) n'est pas prévu par l'image : aucun de ces trois noms n'entre dans le contexte de build.

## Migrer

Les migrations **ne partent pas au démarrage du conteneur**. Une commande à part, lancée depuis la même image, les applique : elle se lance avant de démarrer une nouvelle version de l'image (une migration reste compatible avec la version précédente, `docs/deployment.md`).

```bash
docker run --rm --env DATABASE_URL courses node db/migrate.mjs
```

Elle utilise `DATABASE_URL_UNPOOLED` quand elle existe, sinon `DATABASE_URL` : une adresse qui passe par un pooler est refusée (les migrations tiennent un verrou de session), et une adresse qui ne demande pas une connexion chiffrée, au certificat vérifié (`sslmode=require` ou `sslmode=verify-full`), l'est aussi, sauf pour une base sur la machine elle-même (`localhost`, `127.0.0.1`, `::1`, ou un socket). Le refus nomme la variable, jamais l'adresse. Ces deux règles valent aussi pour les deux commandes qui suivent. Elle donne aussi ses droits à l'utilisateur de base de l'application quand `DATABASE_URL` et `DATABASE_URL_UNPOOLED` nomment deux utilisateurs différents (`docs/deployment.md`, étape 12). Relancée, elle ne trouve rien à faire.

Deux autres commandes de la même image, celles de `pnpm db:check-runtime` et `pnpm db:purge-journal` :

```bash
docker run --rm --env DATABASE_URL courses node db/check-runtime.mjs
docker run --rm --env DATABASE_URL courses node db/purge-journal.mjs
```

L'import des menus (`pnpm db:import-menus`) et les données de démonstration (`pnpm db:seed`) ne sont pas dans l'image.

## Lancer

```bash
docker run --detach --publish 127.0.0.1:3000:3000 --env-file courses.env courses
```

`courses.env` est un fichier à vous, **hors du dépôt**, au format `NOM=valeur` (sans guillemets autour des valeurs) : il contient les secrets et ne se commite jamais.

### Deux façons de le lancer

- **Serveur de production** : `APP_URL` en `https`. Avant toute autre chose, le serveur contrôle ses variables, avec les règles du build de Vercel (`docs/deployment.md`, « Hors de Vercel »). S'il en manque une, ou si l'une est fausse, il s'arrête avec le code 1 et nomme les variables en cause, jamais leur valeur. `DATABASE_URL` doit demander une connexion chiffrée au certificat vérifié (`sslmode=require` ou `sslmode=verify-full`) et ne pas désigner la machine elle-même ; `DATABASE_URL_UNPOOLED` est facultative : le serveur n'a pas à recevoir l'identité qui peut changer le schéma.
- **Essai sur la machine** : `APP_URL` en `http` sur la machine elle-même (`http://localhost:3000`). Rien n'est contrôlé, et le journal le dit ; le serveur ne répond qu'aux pages ouvertes depuis cette machine. Ce mode sert à regarder l'image tourner contre une base de la machine, pas à servir d'autres appareils.

### Variables du lancement

La liste complète, avec des valeurs factices, est dans `.env.example`. Pour l'image :

| Variable                                         | Rôle                                                                                                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                   | Postgres de l'application (requise), en connexion chiffrée au certificat vérifié.                                                                                             |
| `DATABASE_URL_UNPOOLED`                          | Adresse directe pour les commandes de la base, facultative : seulement si un pooler se place devant Postgres.                                                                  |
| `AUTH_MEMBERS`, `AUTH_SECRET`, `AUTH_ADMIN`      | Les membres du foyer, la clé de leurs comptes (32 caractères au moins, tirée au hasard : `openssl rand -base64 32`), et celui qui est averti des connexions (facultatif). |
| `APP_URL`                                        | L'adresse de l'application, en `https`, que le lien de l'e-mail de connexion reprend.                                                                                         |
| `RESEND_API_KEY`, `AUTH_MAIL_FROM`               | L'envoi des e-mails de connexion. `AUTH_MAIL_TRANSPORT` garde sa valeur par défaut.                                                                                           |
| `PORT` (3000), `HOSTNAME` (`0.0.0.0`)            | Où le serveur écoute dans le conteneur : `0.0.0.0` le rend joignable hors du conteneur.                         |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                    | Adresse d'un récepteur de traces OTLP, facultative (voir plus bas).                                                                                                           |
| `NEXT_PUBLIC_SENTRY_DSN` | La même valeur que celle du build, si l'image a été construite avec elle. |

Le serveur écrit ses journaux sur la sortie standard, une ligne JSON par appel. L'image a un contrôle de santé (`HEALTHCHECK`) qui interroge `/connexion`, page statique qui répond sans la base : il dit que le serveur répond, pas que la base est joignable.

L'application n'écrit rien de nécessaire dans son système de fichiers : le conteneur a été essayé avec `--read-only`, `--tmpfs /tmp` et `--cap-drop ALL` (page de connexion et refus de la synchronisation sans session), sans que la connexion complète y soit essayée.

### Les traces du serveur

`@vercel/otel` reste en place. Dans l'image, les traces du serveur partent en OTLP (`http/protobuf`) vers l'adresse donnée par `OTEL_EXPORTER_OTLP_ENDPOINT` (ou `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`), et vers nulle part sans l'une des deux. Elles ne passent pas par Sentry : sans `NEXT_PUBLIC_SENTRY_DSN`, le code de Sentry n'est pas chargé. Vérifié avec un faux récepteur local : une requête de `POST /v1/traces` arrive avec l'adresse donnée, aucune sans elle. Le récepteur lui-même (collecteur, Grafana Tempo, Jaeger…) n'est pas couvert.

## Ce que doit faire le reverse proxy placé devant

L'image sert du HTTP simple sur son port : elle ne fait ni HTTPS ni certificats. Celui qui la lance place devant elle un reverse proxy qui :

- sert l'application **en HTTPS** uniquement, avec `APP_URL` pour adresse ;
- pose l'adresse du client dans l'en-tête `x-real-ip` (jamais reprise de la requête reçue) ;
- transmet l'en-tête `Host` d'origine ou, à défaut, `x-forwarded-host`.

## Vérifier l'image

```bash
node scripts/verify-image.mjs
```

Le script construit l'image, démarre un Postgres jetable sur un réseau Docker à lui, et contrôle, avec l'image :

- les migrations : refusées pour une adresse non chiffrée vers une autre machine, appliquées pour la base de la machine elle-même (le conteneur partage le réseau de celui de Postgres), puis une seconde exécution n'a rien à faire ;
- l'application lancée en essai sur la machine : `/connexion` répond avec les en-têtes de sécurité de l'application ; `/api/sync/pull` et `/api/sync/push` refusent une requête sans session ; le processus n'est pas `root` ; l'image ne contient aucun réglage d'environnement ;
- l'application lancée comme serveur de production (`APP_URL` en `https`, base en `sslmode=require`) : le cookie de session part avec `Secure`, sous son nom `__Host-` (la fin de session sans session n'ouvre pas la base) ;
- le même serveur auquel il manque une variable : il s'arrête avec le code 1, nomme la variable et n'affiche aucune valeur.

Puis il supprime ce qu'il a créé. Toutes les valeurs qu'il donne à l'application sont inventées sur le moment. Options : `--no-build` (garde l'image existante), `--image <nom>`, `--keep` (ne supprime rien, pour regarder). Il demande Docker, rien d'autre ; il sort avec 1 si un contrôle échoue et 2 s'il ne peut pas s'exécuter. Il ne joint la base par TLS à aucun moment : la règle de l'adresse chiffrée est celle de `src/db/connection.test.ts`.

Le workflow `.github/workflows/image.yml` le lance sur les PR qui touchent l'image. Il est **informatif** : ce n'est pas un contrôle obligatoire, et la protection de `main` ne le connaît pas.

## Ce que l'image fait des réglages qui dépendent de Vercel

| Lecture                                                                                       | Ce qu'elle décide                                                           | Dans l'image                                                                                                                                                        |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERCEL_GIT_COMMIT_SHA`, `next.config.ts` (en-tête `Content-Security-Policy-Report-Only`)     | L'étiquette de release du rapport.                                          | Donnée par `--build-arg` ; sans elle, pas d'étiquette.                                                                                                              |
| `VERCEL_GIT_COMMIT_SHA`, `next.config.ts` (`withSentryConfig`)                                | Le nom de la release du build, seulement avec `NEXT_PUBLIC_SENTRY_DSN`.     | Donnée par `--build-arg` ; sans elle, pas de nom de release.                                                                                                        |
| `VERCEL_GIT_COMMIT_SHA`, `src/server/observability/sentry-spans.ts` | La release des spans du serveur, lue à chaque démarrage. | Celle du build : l'image la garde (variable `VERCEL_GIT_COMMIT_SHA`, vide sans `--build-arg`), et le lancement peut la remplacer ; vide, l'attribut est omis. |
| `VERCEL_ENV`, `scripts/vercel-build.ts`                                                       | Les contrôles de production et les migrations pendant le build de Vercel.   | Non utilisé : l'image n'exécute pas ce script. Les migrations sont une commande à part ; le contrôle des variables est fait au démarrage du serveur (plus haut).     |
| `VERCEL_ENV`, `src/server/auth/cookies.ts` | Les attributs du cookie de session. | `Secure` et nom `__Host-`, décidés par la configuration : `APP_URL`, jamais la requête. Sans `Secure` seulement si `APP_URL` est une adresse `http` de la machine elle-même (le mode d'essai). |
| `VERCEL_ENV`, `src/server/auth/config.ts` | Le transport `capture` des e-mails de connexion, refusé en production. | Accepté seulement s'il est écrit explicitement, avec une `APP_URL` sur la machine elle-même ; le défaut est `resend`. |
| `VERCEL_ENV`, `src/server/auth/session.ts` | L'identité de test des tests automatisés. | Jamais acceptée : le serveur de l'image impose `NODE_ENV=production`. |
| En-tête `x-real-ip`, `src/server/http.ts`                                                     | L'adresse du client.                                                        | Posée par le reverse proxy (voir plus haut).                                                                                                                        |
| `NEXT_ADAPTER_PATH`, `scripts/build-output.mjs`                                               | L'emplacement des pages pré-rendues, que lit le service worker.             | Absent : le build produit la même disposition que `pnpm build` et `pnpm test:e2e`.                                                                                  |

## Ce qui n'est pas couvert

- **L'hébergeur et l'orchestrateur** (Docker Compose, Kubernetes), le **reverse proxy**, les **certificats**, l'**hébergement de Postgres**, ses **sauvegardes** (`docs/backup-restore.md`) : rien n'est décidé.
- **La publication de l'image** : aucune image n'est publiée, vers aucun registry.
- **Le téléversement des source maps vers Sentry**, et **le récepteur des traces**.
- **Plusieurs instances** en parallèle : l'application garde du cache sur le disque de chaque instance (`.next/cache`), et la configuration pour plusieurs instances (`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, cache partagé) n'a pas été étudiée.
- **La connexion chiffrée à Postgres** : aucune connexion chiffrée et vérifiée d'une image à un Postgres n'est essayée ; la vérification joint la base comme la machine elle-même.
- **L'architecture** : l'image est construite et vérifiée pour l'architecture de la machine qui la construit.

## Reste à décider

- La place de ces commandes dans une procédure de mise à jour (migrer, puis démarrer la nouvelle version), selon l'orchestrateur choisi.
