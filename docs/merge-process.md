# Procédure de merge

Ce document décrit comment le PR MERGER intègre les PR dans `main`, puis la protection de `main` proposée pour faire respecter ces règles par GitHub.

## Procédure du PR MERGER

1. **Ordre de merge.** Le chef de projet donne l'ordre dans lequel merger les PR prêtes. Le PR MERGER ne merge que les PR de cette liste, une à la fois.
2. **Vérifier la PR.** Titre au format Conventional Commits en anglais, corps avec `Closes #<numéro>`, une seule PR par ticket.
3. **Mettre la branche à jour avec `main`.** Si `main` a avancé depuis le dernier push de la PR :

   ```bash
   gh pr update-branch <numéro> -R achauve/courses
   ```

   En cas de conflit, ne pas le résoudre soi-même : le signaler au chef de projet, qui renvoie la PR à son auteur.

4. **Attendre les deux checks** sur le dernier commit de la branche : `Quality checks` et `E2E tests`.

   ```bash
   gh pr checks <numéro> -R achauve/courses --watch
   ```

5. **Squash merge et suppression de la branche.**

   ```bash
   gh pr merge <numéro> -R achauve/courses --squash --delete-branch
   ```

   Le titre du commit de squash est le titre de la PR.

6. **Recommencer à l'étape 3** pour la PR suivante : chaque merge fait avancer `main`.

## Si la CI est rouge

- Ne jamais merger une PR dont un des deux checks est rouge, en attente ou absent.
- Lire le job en échec : `gh run view <id> -R achauve/courses --log-failed`.
- Échec sans rapport avec le code (panne de runner, réseau) : relancer une fois avec `gh run rerun <id> -R achauve/courses --failed`.
- Échec lié au code, ou deuxième échec après relance : ne rien corriger soi-même, signaler au chef de projet le check et l'étape en échec ; l'auteur de la PR corrige.
- Si `main` est rouge après un merge : prévenir immédiatement le chef de projet et suspendre les merges jusqu'au correctif.

## PR Dependabot

- Elles suivent la même procédure : les deux checks verts, squash merge, sur ordre du chef de projet.
- Mises à jour mineures et correctives : groupées dans une seule PR par semaine, mergeables dès que la CI est verte.
- Mises à jour majeures : une PR par dépendance. Si la CI est rouge, la PR n'est ni mergée ni corrigée par le PR MERGER ; le chef de projet ouvre un ticket de migration ou demande d'ignorer cette version (`@dependabot ignore this major version`).
- Pour remettre une PR Dependabot à jour avec `main`, commenter `@dependabot rebase` plutôt que de pousser sur sa branche.
- Une mise à jour majeure durablement incompatible est écartée par une règle `ignore` ciblée et commentée dans `.github/dependabot.yml`, à retirer quand le blocage est levé. Seule règle en place : TypeScript 7 et suivants, parce que typescript-eslint (amené par `eslint-config-next`) ne prend en charge que TypeScript `<6.1.0` et fait échouer `pnpm lint`.
- Ne pas regrouper les mises à jour majeures dans une même PR : une seule dépendance incompatible bloquerait toutes les autres.

## Protection de `main` proposée

**Rien de ce qui suit n'est appliqué.** Adrien doit valider avant toute application.

### Ce que l'offre GitHub actuelle permet

Vérifié le 19 décembre 2026 par des appels en lecture seule à l'API :

- Le repo est privé et appartient à un compte personnel. Les rulesets et la protection de branche classique y sont refusés : les trois points d'accès (`/rulesets`, `/rules/branches/main`, `/branches/main/protection`) répondent `403 Upgrade to GitHub Pro or make this repository public to enable this feature`.
- `main` n'a donc aucune protection aujourd'hui, et **PR obligatoire, checks requis et historique linéaire ne peuvent pas être imposés** sans passer à GitHub Pro ou rendre le repo public.
- Les réglages de merge du repo (méthodes autorisées, suppression automatique des branches) ne dépendent pas de l'offre.

### Étape A : réglages du repo, possibles sur l'offre actuelle

| Réglage                     | Actuel                | Proposé    | Effet                                               |
| --------------------------- | --------------------- | ---------- | --------------------------------------------------- |
| `allow_squash_merge`        | `true`                | `true`     | inchangé                                            |
| `allow_merge_commit`        | `true`                | `false`    | plus de commit de merge                             |
| `allow_rebase_merge`        | `true`                | `false`    | squash uniquement, donc historique linéaire via PR  |
| `delete_branch_on_merge`    | `false`               | `true`     | suppression automatique des branches mergées        |
| `allow_update_branch`       | `false`               | `true`     | bouton « Update branch » sur les PR en retard       |
| `squash_merge_commit_title` | `COMMIT_OR_PR_TITLE`  | `PR_TITLE` | le commit de squash porte toujours le titre de la PR |

```bash
gh api -X PATCH repos/achauve/courses \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true -F allow_update_branch=true \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=COMMIT_MESSAGES
```

Limite : sans l'étape B, un push direct sur `main` et un merge avec des checks rouges restent techniquement possibles. Seule la procédure ci-dessus les empêche.

### Étape B : ruleset, nécessite GitHub Pro ou un repo public

Le ruleset est décrit dans [`.github/rulesets/main.json`](../.github/rulesets/main.json). Il s'applique à la branche par défaut et impose :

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
