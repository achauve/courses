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
- `pnpm build` : build de production.
- `pnpm lint` : ESLint.
- `pnpm typecheck` : `next typegen` puis `tsc --noEmit`.
- `pnpm format` / `pnpm format:check` : Prettier (écriture / vérification).
- `pnpm test` : tests unitaires Vitest, une seule passe (`pnpm test:watch` pour le mode surveillance).
- `pnpm test:e2e` : build puis tests Playwright (`pnpm exec playwright install chromium webkit` une première fois).

Les noms `dev`, `build`, `lint`, `typecheck`, `format:check`, `test` et `test:e2e` sont appelés tels quels par la CI : ne pas les renommer.

Avant d'ouvrir une PR, tout ceci doit passer :

```bash
pnpm lint && pnpm typecheck && pnpm format:check && pnpm test && pnpm build
```

## Structure du projet

```text
design/                     Design system et maquettes : référence visuelle, tokens dans mockups/tokens.css
e2e/                        Tests de bout en bout Playwright (*.spec.ts)
src/app/                    Layout racine (police, thème, viewport) et globals.css (tokens du design, thème Tailwind)
src/app/(app)/              Routes rendues dans la coque : / (Semaine), /plats, /courses, /historique
src/components/app-shell/   Coque : AppShell, Sidebar (≥ 1024 px), TabBar (mobile), PageHeader, SyncStatusIndicator
src/components/ui/          Composants shadcn/ui, ajoutés avec `pnpm dlx shadcn@latest add <composant>`
src/features/<domaine>/     Écrans : composants client rendus par les pages de src/app/(app)/
src/lib/                    Utilitaires partagés (`cn` dans utils.ts, nom de l'application, état de synchronisation)
src/test/setup.ts           Initialisation de Vitest (matchers jest-dom, nettoyage du DOM)
```

Fichiers de configuration à la racine : `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `.prettierrc.json`, `vitest.config.mts`, `playwright.config.ts`, `components.json` (shadcn/ui), `pnpm-workspace.yaml` (réglages pnpm).

Dossiers gérés par d'autres rôles : `.github/` (CI), `design/` (design system et maquettes), `docs/adr/` (décisions d'architecture).

## Règles de code

- TypeScript `strict` ; importer le code de `src/` avec l'alias `@/` (par exemple `@/lib/utils`).
- Styles avec les classes Tailwind et les jetons du thème définis dans `src/app/globals.css` (`bg-background`, `text-muted-foreground`, etc.) ; composer les classes conditionnelles avec `cn`.
- Composants d'interface génériques via shadcn/ui dans `src/components/ui/`.
- Tests unitaires à côté du code testé (`*.test.ts` ou `*.test.tsx`), avec Testing Library et des requêtes par rôle accessible.
- Tests de bout en bout dans `e2e/`, exécutés sur le build de production.
- Textes d'interface en français, `lang="fr"` sur la balise `<html>`.

## Pas encore décidé

L'hébergement, la méthode d'authentification et la technologie de synchronisation hors ligne ne sont pas choisis : ne pas les anticiper dans le code.
