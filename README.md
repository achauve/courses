# Courses

Application web pour planifier les menus de la semaine et générer les listes de courses d'un foyer.

Le projet en est à ses fondations : la coque de l'application (navigation, thèmes clair et sombre, tokens du design) et quatre écrans encore vides, Semaine (`/`), Plats (`/plats`), Courses (`/courses`) et Historique (`/historique`). Le nom affiché, « Menus & courses », est provisoire.

Les choix d'architecture (base locale Dexie, synchronisation maison, Postgres) sont décrits dans l'[ADR 0001](docs/adr/0001-offline-sync.md), le modèle de données dans [docs/data-model.md](docs/data-model.md), la synchronisation dans [docs/sync.md](docs/sync.md).

## Pile technique

- [Next.js](https://nextjs.org) 16 (App Router, dossier `src/`) et React 19
- TypeScript en mode `strict`
- Tailwind CSS 4 et [shadcn/ui](https://ui.shadcn.com) (style `base-nova`, primitives Base UI)
- Application web installable (PWA) : manifeste, service worker écrit avec [Serwist](https://serwist.pages.dev), écrans disponibles hors ligne
- ESLint et Prettier
- Vitest et Testing Library pour les tests unitaires, Playwright pour les tests de bout en bout

## Prérequis

- Node.js 26 (LTS) : la version exacte est figée dans `.nvmrc` (`fnm use` ou `nvm use`).
- pnpm 12 : la version exacte est figée dans le champ `packageManager` de `package.json`.

## Installation

```bash
pnpm install
```

```bash
pnpm dev
```

La page d'accueil est alors servie sur <http://localhost:3000>.

## Scripts

| Commande                         | Rôle                                                                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                       | Lance le serveur de développement.                                                                                                                             |
| `pnpm build`                     | Construit l'application pour la production, puis son service worker.                                                                                           |
| `pnpm build:vercel`              | Commande de build de Vercel : contrôle des variables, `pnpm build`, migrations (production seulement).                                                         |
| `pnpm start`                     | Sert l'application construite.                                                                                                                                 |
| `pnpm lint`                      | Analyse le code avec ESLint.                                                                                                                                   |
| `pnpm typecheck`                 | Génère les types de routes Next.js puis vérifie les types TypeScript.                                                                                          |
| `pnpm format`                    | Formate le code avec Prettier.                                                                                                                                 |
| `pnpm format:check`              | Vérifie le formatage sans modifier les fichiers.                                                                                                               |
| `pnpm test`                      | Lance les tests unitaires (Vitest) une fois.                                                                                                                   |
| `pnpm test:watch`                | Lance les tests unitaires en mode surveillance.                                                                                                                |
| `pnpm test:e2e`                  | Construit l'application puis lance les tests de bout en bout.                                                                                                  |
| `pnpm test:db`                   | Lance les tests qui ont besoin de Postgres (voir ci-dessous).                                                                                                  |
| `pnpm db:migrate`                | Applique les migrations en attente à la base Postgres.                                                                                                         |
| `pnpm db:seed`                   | Insère les données de démonstration dans la base Postgres.                                                                                                     |
| `pnpm db:import-menus <fichier>` | Importe des repas passés comme historique, et des plats avec leurs catégories de départ (`--dry-run` : compte rendu sans écriture, voir `docs/data-model.md`). |

### Tests de bout en bout

Playwright a besoin de ses navigateurs, à installer une fois :

```bash
pnpm exec playwright install chromium webkit
```

Les tests tournent sur Chromium (desktop) et sur WebKit avec le gabarit d'un iPhone.

`pnpm test:e2e` construit l'application, la sert sur le port 3000 puis lance les tests du dossier `e2e/`. Pour utiliser un autre port : `PORT=3100 pnpm test:e2e`.

### Installation sur l'appareil et mode hors ligne

L'application s'installe sur l'écran d'accueil (sur iPhone : Partager, puis « Sur l'écran d'accueil ») ; un encart l'explique tant qu'elle n'est pas installée. Après une première visite, ses écrans s'ouvrent sans réseau, et sans attendre un réseau affiché où rien ne passe.

- `pnpm build` génère le service worker `public/sw.js` (non versionné) à partir de `src/service-worker/sw.ts` : il met en cache, à l'installation, les documents des écrans, le JavaScript, les styles, les polices et les icônes. Il contient aussi les charges RSC que le routeur demande pour passer d'un écran à l'autre : changer d'écran ne demande rien au serveur, et une version ne sert jamais les charges d'une autre.
- Le service worker n'est enregistré qu'en production. Pour essayer le mode hors ligne : `pnpm build && pnpm start`, pas `pnpm dev`. `pnpm start` demande `APP_URL=http://localhost:3000` (l'adresse et le port utilisés), dans `.env.local` ou devant la commande : sans une adresse de cette machine, le serveur contrôle ses variables comme en production et refuse de démarrer.
- Une nouvelle version déployée est détectée au chargement, au retour au premier plan et toutes les heures. Elle attend que la personne touche « Mettre à jour » (ou que l'application soit complètement fermée), puis la page se recharge.
- Sur iPhone, le système peut arrêter le processus réseau de l'application en arrière-plan : la page perd alors son service worker sans le savoir. Au retour, elle compare ses fichiers à ceux du serveur et propose la mise à jour quand même, sans rien installer d'elle-même (`src/lib/pwa/service-worker.ts`). React ne peut plus non plus afficher un autre écran : au premier changement d'écran, la page s'en aperçoit et charge le document de l'écran demandé, qui vient de l'appareil (`src/lib/pwa/frozen-navigation.ts`).
- Les icônes viennent de `node scripts/generate-icons.mjs`, à relancer si le logo change.

### Base de données

`pnpm db:migrate`, `pnpm db:seed` et `pnpm test:db` ont besoin d'un Postgres local (version 14 ou plus) et de la variable `DATABASE_URL`. En production, la base est une base Neon : voir [docs/deployment.md](docs/deployment.md).

```bash
createdb courses
```

Indiquer ensuite la base dans un fichier `.env.local` à la racine (non versionné), en adaptant l'utilisateur et le port à l'installation locale :

```text
DATABASE_URL=postgres://localhost:5432/courses
```

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

`pnpm dev` lit aussi `DATABASE_URL` dans `.env.local` : c'est ce qui permet à l'application de se synchroniser en développement. Sans base, elle fonctionne en local et l'indicateur affiche « Synchronisation impossible ».

### Connexion

La synchro demande d'être connecté, en développement aussi. Copier [`.env.example`](.env.example) dans `.env.local` et y déclarer les membres (des adresses de test suffisent). En développement, aucun e-mail ne part : chaque e-mail de connexion est écrit dans `.mail-outbox/`, et le code est dans son champ `subject`. Le détail est dans [docs/auth.md](docs/auth.md).

`pnpm test:e2e` a besoin de `DATABASE_URL`, base migrée, pour les tests de connexion. Il fournit lui-même des membres factices.

`pnpm test:db` lit `DATABASE_URL` dans l'environnement du terminal et travaille dans un schéma temporaire, supprimé à la fin : il ne modifie pas les données de développement. Les tests unitaires (`pnpm test`) n'ont besoin d'aucune base.

## Déploiement

L'application est hébergée sur Vercel, avec une base Neon, en production seulement (la branche `main`). Le guide pas à pas, de la création des comptes à la première connexion, est dans [docs/deployment.md](docs/deployment.md) ; la sauvegarde et la restauration de la base sont dans [docs/backup-restore.md](docs/backup-restore.md).

## Structure

```text
design/                     Design system et maquettes (référence visuelle)
e2e/                        Tests de bout en bout (Playwright)
public/icons/               Icônes de l'application installée
scripts/                    Scripts de build : service worker, icônes, build de Vercel
src/app/                    Layout racine, styles globaux et tokens du design, manifeste web
src/app/(app)/              Routes de l'application, rendues dans la coque
src/app/api/sync/           Routes de synchronisation (push, pull)
src/components/app-shell/   Coque : barre latérale, barre d'onglets, en-tête, état de synchronisation
src/components/pwa/         Installation et mise à jour : fournisseur, encarts
src/components/ui/          Composants shadcn/ui
src/features/               Écrans (composants client), un dossier par domaine
src/db/                     Postgres : migrations SQL, exécution, données de démonstration
src/lib/                    Utilitaires partagés
src/lib/local-db/           Base locale de l'appareil (Dexie)
src/lib/model/              Modèle de données partagé : catalogue, validation, identifiants
src/lib/pwa/                Enregistrement du service worker, stockage persistant, détection de l'installation
src/lib/sync/               Synchronisation côté navigateur : protocole, moteur, application des réponses
src/server/                 Code serveur des routes : garde d'accès, push, pull, journal des écritures
src/service-worker/         Source du service worker
src/test/                   Configuration des tests unitaires
```

Les tests unitaires sont placés à côté du code testé (`*.test.ts` ou `*.test.tsx`).

## Contribuer

Les conventions d'équipe (branches, PR, commits, langues) sont décrites dans [CLAUDE.md](CLAUDE.md).
