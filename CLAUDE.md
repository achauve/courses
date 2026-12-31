# Courses

Application web sécurisée pour gérer les menus de la semaine et générer les listes de courses d'un foyer de deux personnes.

@AGENTS.md

## Conventions d'équipe

- Une branche par ticket, une PR par ticket vers `main`, corps de PR avec `Closes #<numéro>`.
- Titres de PR et commits au format Conventional Commits, en anglais.
- Code en anglais (identifiants, commentaires, noms de tests), interface en français.
- Ne pas merger soi-même : c'est le rôle du PR MERGER.
- Ne pas modifier le board : c'est le rôle du chef de projet.

## Commandes

Node.js est figé dans `.nvmrc`, pnpm dans le champ `packageManager` de `package.json`.

- `pnpm dev` : serveur de développement.
- `pnpm build` : build de production, puis génération du service worker `public/sw.js` (`scripts/build-service-worker.mjs`).
- `pnpm build:vercel` : commande de build de Vercel (variables de production, `pnpm build`, migrations en production) ; hors de Vercel, elle ne fait que `pnpm build`.
- `pnpm lint` : ESLint.
- `pnpm typecheck` : `next typegen` puis `tsc --noEmit`.
- `pnpm format` / `pnpm format:check` : Prettier (écriture / vérification).
- `pnpm test` : tests unitaires Vitest, une seule passe (`pnpm test:watch` pour le mode surveillance).
- `pnpm test:e2e` : build puis tests Playwright (`pnpm exec playwright install chromium webkit` une première fois).
- `pnpm test:db` : tests qui ont besoin de Postgres (`*.pgtest.ts`), dans un schéma temporaire ; `DATABASE_URL` requis.
- `pnpm test:coverage` / `pnpm test:db:coverage` : les mêmes tests avec la coverage, lue par l'analyse SonarCloud (`docs/sonarcloud.md`).
- `pnpm db:migrate` / `pnpm db:seed` : migrations et données de démonstration sur la base `DATABASE_URL` (lue aussi dans `.env.local`) ; en production, `DATABASE_URL_UNPOOLED` pour les migrations.
- `pnpm db:purge-journal` : supprime du journal de synchronisation les anciennes mutations refusées (`docs/sync.md`, « Journal ») ; lancée par `pnpm build:vercel` après les migrations, en production seulement et avec leur identité. Son échec n'est qu'un avertissement. Ne pas la renommer sans changer `scripts/vercel-build.ts`.
- `pnpm db:import-menus <fichier> [--dry-run]` : import de repas passés comme historique (`docs/data-model.md`, « Import de menus »).
- `node scripts/verify-image.mjs` : construit l'image Docker (`Dockerfile`), la lance contre un Postgres jetable et la vérifie (Docker requis ; `docs/self-hosting.md`). Elle tourne aussi dans le workflow informatif `.github/workflows/image.yml`.

Les noms `dev`, `build`, `lint`, `typecheck`, `format:check`, `test`, `test:db`, `test:coverage`, `test:db:coverage`, `db:migrate`, `db:seed` et `test:e2e` sont appelés tels quels par la CI : ne pas les renommer.

Avant d'ouvrir une PR, tout ceci doit passer :

```bash
pnpm lint && pnpm typecheck && pnpm format:check && pnpm test && pnpm build
```

## Structure du projet

```text
ci/postgres/                Image Postgres des jobs de la CI, épinglée par digest ; hors de .github/ pour que Dependabot puisse ouvrir sa PR
design/                     Design system et maquettes : référence visuelle, tokens dans mockups/tokens.css
e2e/                        Tests de bout en bout Playwright (*.spec.ts) ; fixtures.ts (appareil connecté, synchro coupée) à importer à la place de @playwright/test, device.setup.ts l'enregistre ; un parcours appuie sur un contrôle avec `press` (press.ts : toucher sur le téléphone, clic ailleurs), `click()` seulement quand le clic à la souris est l'objet du test ; service-worker.ts attend le service worker avant un test hors ligne, local-db.ts écrit des données dans IndexedDB ; un test réservé à un navigateur se marque avec `onlyOn` (one-browser.ts), jamais avec `test.skip`
public/icons/               Icônes de l'application installée, générées par scripts/generate-icons.mjs
scripts/                    Scripts Node : build du service worker, génération des icônes, build de Vercel (vercel-build.ts)
src/app/                    Layout racine (police, thème, viewport, balises iOS), manifest.ts, icônes, globals.css (tokens du design, thème Tailwind)
src/app/(app)/              Routes rendues dans la coque : / (Menus), /plats, /plats/categories, /courses, /courses/magasins, /courses/reguliers, /historique, /conflits, /appareils
src/app/api/sync/           Routes de synchronisation `push` et `pull` (POST)
src/app/api/auth/           Routes de connexion `request`, `verify` et `logout`, et routes des appareils connectés `devices` et `devices/disconnect` (POST)
src/app/connexion/          Page de connexion, hors de la coque
src/components/app-shell/   Coque : AppShell, SignInGate (verrou), Sidebar (≥ 1024 px), TabBar (mobile), PageHeader, SyncStatusIndicator, ConflictCounter
src/components/pwa/         PwaProvider (service worker, stockage persistant, installation) et encarts « Installer l'application » / « Nouvelle version »
src/components/ui/          Composants shadcn/ui, ajoutés avec `pnpm dlx shadcn@latest add <composant>`, et composants du design écrits à la main : Sheet (panneau), ConfirmDialog (confirmation), Chip (pastille à bascule), UndoToast (message temporaire « Annuler »), SearchField (champ de recherche) ; styles.ts : classes des boutons de 44 px et des champs du design
src/features/<domaine>/     Écrans : composants client rendus par les pages de src/app/(app)/
src/db/                     Postgres, côté serveur uniquement : migrations SQL (`migrations/`), exécution, données de démonstration
src/lib/                    Utilitaires partagés (`cn` dans utils.ts, nom de l'application, état de synchronisation, `useIsDesktop`)
src/lib/local-db/           Base locale Dexie, côté navigateur uniquement
src/lib/model/              Modèle de données partagé client/serveur : catalogue des tables, schémas Zod, identifiants, liste de courses
src/lib/sync/               Synchronisation, côté navigateur : protocole (partagé avec le serveur), moteur, application des réponses
src/lib/pwa/                Enregistrement et mise à jour du service worker, stockage persistant, détection de l'installation
src/lib/auth/               Connexion, côté navigateur : protocole (partagé avec le serveur), appels des routes
src/lib/monitoring/         Sentry, côté navigateur : identité (prénom et appareil), filtrage de ce qui part
src/server/                 Code serveur des routes : connexion, session, garde `requireSession` et appareils connectés (`auth/`), push, pull et journal (`sync/`), logs, traces et Sentry des routes (`observability/`)
src/instrumentation*.ts     Démarrage de l'observabilité par Next.js : OpenTelemetry et Sentry côté serveur (instrumentation.ts), Sentry côté navigateur (instrumentation-client.ts)
src/service-worker/sw.ts    Source du service worker (Serwist), compilée dans public/sw.js par `pnpm build`
src/test/                   Initialisation de Vitest (setup.ts) et simulation d'un navigateur pour les tests (browser.ts)
```

Fichiers de configuration à la racine : `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `.prettierrc.json`, `vitest.config.mts`, `vitest.pg.config.mts` (tests Postgres), `playwright.config.ts`, `components.json` (shadcn/ui), `pnpm-workspace.yaml` (réglages pnpm), `vercel.json` (déploiement), `sonar-project.properties` (SonarCloud), `Dockerfile` et `.dockerignore` (image Docker : un fichier lu par le build qui n'est pas dans `.dockerignore` n'entre pas dans l'image).

Dossiers gérés par d'autres rôles : `.github/` (CI), `design/` (design system et maquettes), `docs/adr/` (décisions d'architecture).

## Règles de code

- TypeScript `strict` ; importer le code de `src/` avec l'alias `@/` (par exemple `@/lib/utils`).
- Styles avec les classes Tailwind et les jetons du thème définis dans `src/app/globals.css` (`bg-background`, `text-muted-foreground`, etc.) ; composer les classes conditionnelles avec `cn`.
- Composants d'interface génériques via shadcn/ui dans `src/components/ui/`.
- Tests unitaires à côté du code testé (`*.test.ts` ou `*.test.tsx`), avec Testing Library et des requêtes par rôle accessible.
- Tests de bout en bout dans `e2e/`, exécutés sur le build de production.
- Textes d'interface en français, `lang="fr"` sur la balise `<html>`.
- Un écart de peer dependencies accepté s'ajoute à `scripts/peer-exceptions.json` (raison, date de revue) ; voir `docs/dependencies.md`.

## Installation et mode hors ligne

- Les écrans doivent s'ouvrir sans réseau : pas de chargement de données dans les Server Components, chaque route d'écran reste un document statique.
- Un nouvel écran s'ajoute à la liste `SCREENS` de `scripts/build-service-worker.mjs` (documents mis en cache à l'installation) et aux tests de `e2e/pwa.spec.ts`.
- Le service worker est un fichier statique généré après `next build`, pas une route Next.js. Il n'est enregistré qu'en production : le mode hors ligne s'essaie avec `pnpm build && pnpm start`, avec `APP_URL=http://localhost:3000` dans `.env.local` : sans une adresse de cette machine, `pnpm start` contrôle ses variables comme en production et refuse de démarrer.
- Le service worker ne met en cache aucune réponse d'API : seuls les fichiers du build passent par lui. Les charges RSC de navigation sont intégrées à `sw.js` par le build (`scripts/build-service-worker.mjs`) et ne sont jamais demandées au réseau ; un nouvel écran y entre par la liste `SCREENS`.

## Modèle de données

Décrit dans `docs/data-model.md`, d'après l'ADR `docs/adr/0001-offline-sync.md`.

- `src/lib/model/tables.ts` est le catalogue des tables synchronisées. Le schéma Dexie en est généré ; les schémas Zod et les migrations Postgres sont vérifiés contre lui par les tests. Ajouter ou modifier une table se fait dans les trois à la fois.
- Identifiants générés sur l'appareil (`newId`), déterministes pour ce qui est unique par nature (`src/lib/model/ids.ts`). Jamais d'auto-incrément.
- Suppressions logiques uniquement (`deletedAt`) ; `createdAt`, `updatedAt` et `serverVersion` ne sont écrits que par le serveur.
- Une migration fusionnée n'est jamais modifiée : en ajouter une nouvelle dans `src/db/migrations/`.
- Les écrans lisent et écrivent dans la base locale, pas dans Postgres ; `src/db/` ne doit pas être importé depuis le code du navigateur.
- Une nouvelle lecture partagée des données du foyer passe par `householdQuery` (`src/lib/local-db/hooks.tsx`), qui ne donne rien sur un appareil verrouillé.
- Toute lecture de `mealDishes` qui montre un plat passe par `src/lib/model/merged-dishes.ts` (`shownMealDishes`, `shownDishOf`) : un plat fusionné se lit comme le plat gardé. `src/lib/model/meal-reads.test.ts` liste ces lectures ; une nouvelle s'y ajoute.

## Synchronisation

Décrite dans `docs/sync.md`, d'après l'ADR (§ 6.2).

- Toute route qui lit ou écrit des données passe d'abord par `requireSession` (`src/server/auth/session.ts`), avant de lire la requête ou d'ouvrir la base. Ne pas l'assouplir, ne pas le contourner : l'identité de développement n'existe que pour Vitest.
- Rien n'est écrasé ni supprimé par une mutation périmée : la règle de conflit est dans `src/server/sync/push.ts` et, pour un plat déplacé dans un autre repas, dans `src/server/sync/moves.ts` ; chaque ligne du tableau de cas de l'ADR a son test dans `src/server/sync/conflicts.pgtest.ts`. Toute modification de la règle passe par ces tests.
- L'état local est l'état du serveur sur lequel les mutations en attente sont rejouées. Ce qui vient du serveur entre par `src/lib/sync/apply.ts`, jamais par `write` : cela ne doit pas créer de mutation.
- Un échec de synchro ne vide jamais la file de mutations, et un verrouillage non plus.
- Trier un conflit passe par `resolveConflict` (`src/lib/local-db/resolve.ts`) : une écriture ordinaire, jamais une mention posée par l'appareil.
- Changer le protocole de façon incompatible : augmenter `SYNC_SCHEMA_VERSION` et `MIN_CLIENT_SCHEMA_VERSION` (`src/lib/sync/protocol.ts`).
- En développement, l'application a besoin de `DATABASE_URL` dans `.env.local`, de `pnpm db:migrate` et de `pnpm db:seed`, et d'une connexion (membres dans `.env.local`, d'après `.env.example`) : sans connexion, elle reste verrouillée, et les données de démonstration n'arrivent que par la synchro.

## Connexion

Décrite dans `docs/auth.md`.

- Aucune adresse réelle, aucune clé, aucun secret dans le dépôt, les tests ou les journaux : tout vient de l'environnement, documenté avec des valeurs factices dans `.env.example`.
- Aucun e-mail réel en développement ni en test : transport `capture` (dossier `.mail-outbox/`). Aucun test n'appelle l'API de Resend.
- Les jetons, codes et adresses ne sont stockés que hachés (`src/server/auth/tokens.ts`). Toute modification des règles de la connexion passe par `src/server/auth/routes.pgtest.ts`.
- Le nom du cookie de session et son attribut `Secure` viennent de la configuration seule (`isSecureContext`, `src/server/auth/cookies.ts`), jamais de la requête.
- L'application est verrouillée tant que l'appareil n'est pas connecté (`readDeviceLock`, `SignInGate`) : seule `/connexion` s'affiche. Seul un `401` de nos routes avec `{ "error": "unauthenticated" }` verrouille un appareil connecté ; une panne réseau, un `503` ou un `401` au corps inattendu ne verrouillent jamais. Le verrou ne vide rien et ne chiffre rien.
- Se déconnecter vide l'appareil (`purgeDevice`), sur place ou depuis un autre appareil (`purgeDisconnectedDevice`). À distance, seul un `401` de nos routes avec `{ "error": "unauthenticated", "wipe": true }` vide l'appareil, et le serveur ne l'envoie que pour une session que le membre a lui-même déconnectée ; toute autre session refusée (expirée, remplacée, secret changé, personne retirée) verrouille sans rien vider. Toute nouvelle transaction qui écrit dans la base locale commence par `refuseIfLocked`, sur une portée qui inclut `meta`.
- `pnpm test:e2e` a besoin de `DATABASE_URL` (base migrée) pour `e2e/auth.spec.ts` et `e2e/lock.spec.ts`, qui se connectent pour de vrai, un test à la fois (projets `-sign-in`). Tout autre fichier `e2e/*.spec.ts` importe `test` et `expect` de `./fixtures` : un appareil connecté dont la synchro est coupée.

## Déploiement

Décrit dans `docs/deployment.md` (guide pas à pas pour créer le projet Vercel et la base Neon).

- Production seule, branche `main` seule (`vercel.json`) : pas de déploiement par PR. Aucun secret dans le dépôt : les variables vivent dans Vercel.
- Vercel construit avec `pnpm build:vercel` (`scripts/vercel-build.ts`) : contrôle des variables de production, `pnpm build`, puis `pnpm db:migrate` en production seulement. Un échec fait échouer le déploiement ; la version précédente reste en ligne.
- Deux adresses de base : `DATABASE_URL` (exécution, avec pooler de Neon) et `DATABASE_URL_UNPOOLED` (migrations et import, session continue : une adresse `-pooler` est refusée). Le code serveur n'utilise que des verrous et transactions de transaction (`pg_advisory_xact_lock`) sur une connexion prise au pool : pas de `set` qui survive à sa transaction (`set local` seulement, `src/db/bounded.ts`), de `listen`, de requête nommée ni de verrou de session hors des migrations.
- Un retour arrière ne défait pas les migrations : une migration doit rester compatible avec la version précédente de l'application (ajouter d'abord, supprimer dans une version suivante).
- Le service worker ignore le paramètre `?dpl=` des ressources (protection contre le décalage de version de Vercel). Les en-têtes `X-Robots-Tag` et `robots.txt` interdisent l'indexation.
- Une nouvelle variable de production obligatoire s'ajoute à `src/server/production-env.ts` (ou à la configuration de connexion), à `docs/deployment.md` et à `docs/self-hosting.md`.
- Hors de Vercel : image Docker (`docs/self-hosting.md`), jamais publiée ; les migrations y sont une commande à part (`node db/migrate.mjs`), pas le démarrage. Un serveur de production y contrôle ses variables au démarrage (`src/server/startup-check.ts`) et s'arrête s'il en manque une.
- Sauvegarde, copie à la demande et restauration de la base : `docs/backup-restore.md`.
