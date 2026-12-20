# Procédure de merge

Ce document décrit comment le PR MERGER intègre les PR dans `main`, puis les réglages du repo qui encadrent ces merges : ceux qui sont appliqués, ceux qui ne le sont pas, et la protection de `main` que l'offre GitHub actuelle ne permet pas.

## Procédure du PR MERGER

1. **Ordre de merge.** Le chef de projet donne l'ordre dans lequel merger les PR prêtes. Le PR MERGER ne merge que les PR de cette liste, une à la fois.
2. **Vérifier la PR.** Titre au format Conventional Commits en anglais, corps avec `Closes #<numéro>`, une seule PR par ticket. Les PR Dependabot n'ont pas de ticket : elles sont dispensées du `Closes #<numéro>` (voir [PR Dependabot](#pr-dependabot)).
3. **Mettre la branche à jour avec `main`.** Si `main` a avancé depuis le dernier push de la PR :

   ```bash
   gh pr update-branch <numéro> -R achauve/courses
   ```

   En cas de conflit, ne pas le résoudre soi-même : le signaler au chef de projet, qui renvoie la PR à son auteur.

4. **Attendre les deux checks** sur le dernier commit de la branche : `Quality checks` et `E2E tests`.

   ```bash
   gh pr checks <numéro> -R achauve/courses --watch
   ```

   Relever ensuite le SHA du commit dont les checks viennent d'être vus verts :

   ```bash
   gh pr view <numéro> -R achauve/courses --json headRefOid -q .headRefOid
   ```

5. **Squash merge de ce commit précis, et suppression de la branche.**

   ```bash
   gh pr merge <numéro> -R achauve/courses --squash --delete-branch --match-head-commit <sha>
   ```

   - `--match-head-commit <sha>` fait échouer le merge si la branche a reçu un nouveau commit depuis l'étape 4 : on ne merge que le commit dont les checks ont été vus verts. Si la commande est refusée pour cette raison, reprendre à l'étape 3.
   - `--delete-branch` est nécessaire : la suppression automatique des branches mergées n'est pas activée sur le repo.
   - Le titre du commit de squash est le titre de la PR (réglage `squash_merge_commit_title` à `PR_TITLE`).

6. **Recommencer à l'étape 3** pour la PR suivante : chaque merge fait avancer `main`.

## Si la CI est rouge

- Ne jamais merger une PR dont un des deux checks est rouge, en attente ou absent.
- Lire le job en échec : `gh run view <id> -R achauve/courses --log-failed`.
- Échec sans rapport avec le code (panne de runner, réseau) : relancer une fois avec `gh run rerun <id> -R achauve/courses --failed`.
- Échec lié au code, ou deuxième échec après relance : ne rien corriger soi-même, signaler au chef de projet le check et l'étape en échec ; l'auteur de la PR corrige.
- Si `main` est rouge après un merge : prévenir immédiatement le chef de projet et suspendre les merges jusqu'au correctif.

## PR Dependabot

Les PR Dependabot n'ont pas de ticket : leur corps ne contient pas de `Closes #<numéro>` et il ne faut pas en ajouter. Leur titre respecte déjà Conventional Commits (`chore(deps): …`, `chore(deps-dev): …`, `ci(deps): …`).

Elles sont mergées sur ordre du chef de projet, **une à la fois**, avec la même commande que les autres PR :

1. **Mettre la branche à jour avec `main`** en commentant la PR, plutôt qu'avec `gh pr update-branch` ou un push sur sa branche : Dependabot cesse de maintenir une PR dont la branche a été modifiée par quelqu'un d'autre.

   ```bash
   gh pr comment <numéro> -R achauve/courses --body "@dependabot rebase"
   ```

2. **Attendre les deux checks verts** (`Quality checks` et `E2E tests`) sur le commit produit par le rebase, puis relever son SHA, comme à l'étape 4 de la procédure.
3. **Squash merge** avec `--squash --delete-branch --match-head-commit <sha>`, comme à l'étape 5.
4. **Avant la PR Dependabot suivante, reprendre au point 1** : chaque merge modifie `package.json` et `pnpm-lock.yaml`, donc la suivante doit être rebasée et revalidée.

Ce que Dependabot ouvre, d'après `.github/dependabot.yml` :

- Mises à jour mineures et correctives : groupées dans une seule PR par semaine.
- Mises à jour majeures : une PR par dépendance, jamais regroupées, pour qu'une dépendance incompatible ne bloque pas les autres.

Si la CI d'une PR Dependabot est rouge, elle n'est ni mergée ni corrigée par le PR MERGER : il le signale au chef de projet, qui ouvre un ticket de migration ou fait écarter la mise à jour.

Une mise à jour majeure durablement incompatible est écartée par une règle `ignore` ciblée et commentée dans `.github/dependabot.yml`, à retirer quand le blocage est levé. Seule règle en place : TypeScript 7 et suivants, parce que typescript-eslint (amené par `eslint-config-next`) ne prend en charge que TypeScript `<6.1.0` et fait échouer `pnpm lint`.

## Réglages du repo et protection de `main`

État relu le 19 décembre 2026 par des appels en lecture seule à l'API (`gh api repos/achauve/courses`). Toute modification de ces réglages doit être validée par Adrien avant d'être appliquée.

### Réglages de merge

| Réglage                     | Valeur     | État                              | Effet                                                |
| --------------------------- | ---------- | --------------------------------- | ---------------------------------------------------- |
| `allow_squash_merge`        | `true`     | inchangé                          | le squash merge est autorisé                         |
| `allow_merge_commit`        | `false`    | **appliqué** le 19 décembre 2026  | plus de commit de merge                              |
| `allow_rebase_merge`        | `false`    | **appliqué** le 19 décembre 2026  | squash seul, donc historique linéaire via les PR     |
| `squash_merge_commit_title` | `PR_TITLE` | **appliqué** le 19 décembre 2026  | le commit de squash porte toujours le titre de la PR |
| `delete_branch_on_merge`    | `false`    | proposé à `true`, **non appliqué** | pas de suppression automatique des branches mergées  |
| `allow_update_branch`       | `false`    | proposé à `true`, **non appliqué** | pas de bouton « Update branch » sur les PR en retard |

Conséquences des deux réglages non appliqués :

- la branche d'une PR mergée n'est supprimée que par le `--delete-branch` de la commande de merge ;
- la mise à jour d'une branche en retard passe par `gh pr update-branch`, qui fonctionne sans ce réglage.

Pour les appliquer plus tard, après validation :

```bash
gh api -X PATCH repos/achauve/courses -F delete_branch_on_merge=true -F allow_update_branch=true
```

### Protection de `main` : indisponible sur l'offre actuelle

- Le repo est privé et appartient à un compte personnel sans GitHub Pro. Les rulesets et la protection de branche classique y sont refusés : les points d'accès `/rulesets`, `/rules/branches/main` et `/branches/main/protection` répondent `403 Upgrade to GitHub Pro or make this repository public to enable this feature`.
- `main` n'a donc aucune protection : **PR obligatoire, checks requis et historique linéaire ne sont pas imposés par GitHub**. Un push direct sur `main` et un merge avec des checks rouges restent techniquement possibles ; seule la procédure ci-dessus les empêche.

Le ruleset à appliquer si le repo passe sur GitHub Pro ou devient public est décrit dans [`.github/rulesets/main.json`](../.github/rulesets/main.json). Il s'applique à la branche par défaut et impose :

- PR obligatoire pour modifier `main`, sans approbation requise (toutes les PR sont ouvertes avec le compte d'Adrien, et GitHub interdit d'approuver sa propre PR) ;
- squash comme seule méthode de merge ;
- les checks `Quality checks` et `E2E tests` verts, émis par GitHub Actions, sur une branche à jour avec `main` ;
- historique linéaire ;
- interdiction du force-push et de la suppression de `main` ;
- aucun contournement, y compris pour l'administrateur.

```bash
gh api -X POST repos/achauve/courses/rulesets --input .github/rulesets/main.json
```

Pour revenir en arrière : `gh api -X DELETE repos/achauve/courses/rulesets/<id>`.

Si un job de `.github/workflows/ci.yml` est renommé, mettre à jour ce fichier et le ruleset, sinon les PR restent bloquées en attente d'un check qui n'existe plus.
