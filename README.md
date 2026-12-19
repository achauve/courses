# Courses

Application web pour planifier les menus de la semaine et générer les listes de courses d'un foyer de deux personnes.

Le projet en est à son socle technique : une page d'accueil minimale, l'outillage de qualité et les tests. L'hébergement, l'authentification et la synchronisation hors ligne ne sont pas encore décidés.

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

Playwright a besoin de son navigateur, à installer une fois :

```bash
pnpm exec playwright install chromium
```

`pnpm test:e2e` construit l'application, la sert sur le port 3000 puis lance les tests du dossier `e2e/`. Pour utiliser un autre port : `PORT=3100 pnpm test:e2e`.

## Structure

```text
e2e/                  Tests de bout en bout (Playwright)
src/app/              Routes, layouts et styles globaux (App Router)
src/components/ui/    Composants shadcn/ui
src/lib/              Utilitaires partagés
src/test/             Configuration des tests unitaires
```

Les tests unitaires sont placés à côté du code testé (`*.test.ts` ou `*.test.tsx`).

## Contribuer

Les conventions d'équipe (branches, PR, commits, langues) sont décrites dans [CLAUDE.md](CLAUDE.md).
