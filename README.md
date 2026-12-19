# Courses

Application web pour planifier les menus de la semaine et générer les listes de courses d'un foyer de deux personnes.

Le projet en est à ses fondations : la coque de l'application (navigation, thèmes clair et sombre, tokens du design) et quatre écrans encore vides, Semaine (`/`), Plats (`/plats`), Courses (`/courses`) et Historique (`/historique`). Le nom affiché, « Menus & courses », est provisoire.

## Pile technique

- [Next.js](https://nextjs.org) 16 (App Router, dossier `src/`) et React 19
- TypeScript en mode `strict`
- Tailwind CSS 4 et [shadcn/ui](https://ui.shadcn.com) (style `base-nova`, primitives Base UI)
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

| Commande            | Rôle                                                                  |
| ------------------- | --------------------------------------------------------------------- |
| `pnpm dev`          | Lance le serveur de développement.                                    |
| `pnpm build`        | Construit l'application pour la production.                           |
| `pnpm start`        | Sert l'application construite.                                        |
| `pnpm lint`         | Analyse le code avec ESLint.                                          |
| `pnpm typecheck`    | Génère les types de routes Next.js puis vérifie les types TypeScript. |
| `pnpm format`       | Formate le code avec Prettier.                                        |
| `pnpm format:check` | Vérifie le formatage sans modifier les fichiers.                      |
| `pnpm test`         | Lance les tests unitaires (Vitest) une fois.                          |
| `pnpm test:watch`   | Lance les tests unitaires en mode surveillance.                       |
| `pnpm test:e2e`     | Construit l'application puis lance les tests de bout en bout.         |

### Tests de bout en bout

Playwright a besoin de ses navigateurs, à installer une fois :

```bash
pnpm exec playwright install chromium webkit
```

Les tests tournent sur Chromium (desktop) et sur WebKit avec le gabarit d'un iPhone.

`pnpm test:e2e` construit l'application, la sert sur le port 3000 puis lance les tests du dossier `e2e/`. Pour utiliser un autre port : `PORT=3100 pnpm test:e2e`.

## Structure

```text
design/                     Design system et maquettes (référence visuelle)
e2e/                        Tests de bout en bout (Playwright)
src/app/                    Layout racine, styles globaux et tokens du design
src/app/(app)/              Routes de l'application, rendues dans la coque
src/components/app-shell/   Coque : barre latérale, barre d'onglets, en-tête, état de synchronisation
src/components/ui/          Composants shadcn/ui
src/features/               Écrans (composants client), un dossier par domaine
src/lib/                    Utilitaires partagés
src/test/                   Configuration des tests unitaires
```

Les tests unitaires sont placés à côté du code testé (`*.test.ts` ou `*.test.tsx`).

## Contribuer

Les conventions d'équipe (branches, PR, commits, langues) sont décrites dans [CLAUDE.md](CLAUDE.md).
