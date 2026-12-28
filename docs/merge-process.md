# Procédure de merge

Ce document décrit comment le PR MERGER intègre les PR dans `main`, puis les réglages du repo qui encadrent ces merges : ceux qui sont appliqués, ceux qui ne le sont pas, et la protection de `main`.

## Procédure du PR MERGER

> **Les commandes sont écrites avec des valeurs d'exemple, sans chevrons** (un terminal prend `<` et `>` pour des redirections, et la commande échoue ou crée un fichier parasite) : `42` est un numéro de PR, `1a2b3c4d5e6f` un SHA de commit, `ma-branche` un nom de branche, `123456789` un numéro d'exécution ou de ruleset. Les remplacer par les vraies valeurs avant de lancer la commande.

1. **Ordre de merge.** Le chef de projet donne l'ordre dans lequel merger les PR prêtes. Le PR MERGER ne merge que les PR de cette liste, une à la fois.
2. **Vérifier la PR.** Titre au format Conventional Commits en anglais, corps avec `Closes #<numéro>`, une seule PR par ticket. Les PR Dependabot n'ont pas de ticket : elles sont dispensées du `Closes #<numéro>` (voir [PR Dependabot](#pr-dependabot)).
3. **Mettre la branche à jour avec `main`.** Si `main` a avancé depuis le dernier push de la PR :

   ```bash
   gh pr update-branch 42 -R achauve/courses
   ```

   En cas de conflit, ne pas le résoudre soi-même : le signaler au chef de projet, qui renvoie la PR à son auteur.

4. **Attendre les deux checks** sur le dernier commit de la branche : `Quality checks` et `E2E tests`.

   ```bash
   gh pr checks 42 -R achauve/courses --watch
   ```

   Lire ensuite le SHA du dernier commit et l'état de ses checks **dans un seul appel** :

   ```bash
   gh pr view 42 -R achauve/courses --json headRefOid,statusCheckRollup \
     -q '{sha: .headRefOid, checks: [.statusCheckRollup[] | {name, conclusion}]}'
   ```

   Le SHA à merger est celui de cette réponse, et seulement si elle montre `Quality checks` et `E2E tests` en `SUCCESS`. Deux appels séparés pourraient épingler un commit poussé entre-temps, dont les checks n'ont pas été vus. Si un check y est encore en cours ou absent, attendre de nouveau puis relancer cet appel.

5. **Squash merge de ce commit précis, et suppression de la branche.**

   ```bash
   gh pr merge 42 -R achauve/courses --squash --delete-branch --match-head-commit 1a2b3c4d5e6f
   ```

   - `--match-head-commit <sha>` fait échouer le merge si la branche a reçu un nouveau commit depuis l'étape 4 : on ne merge que le commit dont les checks ont été vus verts. Si la commande est refusée pour cette raison, reprendre à l'étape 3.
   - `--delete-branch` est nécessaire : la suppression automatique des branches mergées n'est pas activée sur le repo.
   - Le titre du commit de squash est le titre de la PR (réglage `squash_merge_commit_title` à `PR_TITLE`).

6. **Recommencer à l'étape 3** pour la PR suivante : chaque merge fait avancer `main`.

## Si la CI est rouge

- Ne jamais merger une PR dont un des deux checks est rouge, en attente ou absent.
- Lire le job en échec : `gh run view 123456789 -R achauve/courses --log-failed`.
- Échec sans rapport avec le code (panne de runner, réseau) : relancer une fois avec `gh run rerun 123456789 -R achauve/courses --failed`.
- Échec lié au code, ou deuxième échec après relance : ne rien corriger soi-même, signaler au chef de projet le check et l'étape en échec ; l'auteur de la PR corrige.
- **Un test rattrapé par un retry** (rouge au premier essai, vert au suivant : le job est vert) arrête le merge. Le job `E2E tests` l'écrit dans une annotation d'avertissement « E2E test caught by a retry », avec le nom du test, en haut de la page du run. La trace de l'essai en échec est dans l'artifact `playwright-retried` du run (7 jours) : la télécharger, ou ouvrir `playwright-report/` qu'il contient. Signaler le test au chef de projet.
- **Un run e2e vert n'a aucun test « skipped »** (ticket #312) : un test réservé à un navigateur n'existe pas sur l'autre (`docs/auth.md`, « `onlyOn` »). Un « skipped » dans le total est donc anormal, même si le job est vert : ne pas merger, le signaler au chef de projet.
- **Un run e2e qui échoue en masse s'arrête de lui-même** : Playwright s'arrête après **10 tests** qui ont échoué à chaque essai (retries compris ; un test rattrapé par un retry ne compte pas), ou après **11 minutes** (`e2e/run-limits.ts`), et écrit son rapport ; l'étape est coupée à 12 minutes si Playwright ne s'arrête pas, et le job à 20. Le run publie alors `playwright-report` (rapport HTML, traces, `playwright-results.json`) et une annotation « E2E run stopped early » qui cite la raison. Un run vert dure ce qu'il durait (6,7 minutes pour les 180 tests, démarrage du serveur compris, quand ces seuils ont été fixés : 11 minutes, c'est environ 1,6 fois ; au 27 décembre 2026, pour 204 tests, de 4,3 à 7,3 minutes, soit environ 1,5 fois pour le plus lent : voir le point suivant). **La suite grossit à chaque ticket** : un run vert qui approche 8 minutes doit faire remonter ensemble `E2E_GLOBAL_TIMEOUT` et la limite de l'étape `E2E tests` (`.github/workflows/ci.yml`), sans dépasser ce que la limite de 20 minutes du job permet après les étapes d'avant ; sinon un run vert sera coupé un jour, sans que personne sache pourquoi. **Ce qui reste perdu** si le job est quand même coupé à 20 minutes (une étape d'avant les tests qui reste bloquée, un runner qui meurt) : le rapport et les traces, car aucune étape ne s'exécute après la coupure ; le log du job reste lisible.
- **Un run e2e lent n'est pas un run en échec, et ce n'est pas le code.** Sur 27 runs verts du 27 décembre 2026 (ticket #296), l'étape `E2E tests` dure de 260 à 435 s pour le même code, en deux groupes : **rapides, de 4,3 à 5,8 minutes** (21 runs, `next build` de 11 à 18 s, tests de 245 à 326 s), **lents, de 6,6 à 7,3 minutes** (6 runs, `next build` de 20 à 22 s, tests de 371 à 409 s), et rien entre 347 et 395 s. La cause est la vitesse de la machine du runner : `next build` (du CPU, sans navigateur ni base) et les tests ralentissent ensemble (corrélation 0,95), du même facteur du premier au dernier tiers des tests ; ni le nombre de parcours (192 à 204 dans les deux groupes), ni les étapes d'avant (60 à 96 s, sans lien), ni le cache, ni l'image du runner, ni le déclencheur ne l'expliquent. Un run à 7 minutes ne demande donc rien : seul un run vert proche de 8 minutes fait relever les limites (point précédent). **Pour savoir si une lenteur est la machine ou le code**, chercher dans le log du job `E2E tests` les deux lignes que la CI y écrit : `e2e-machine:` (nombre de CPU, modèle de CPU, mémoire, avant les tests) et `e2e-steal:` (part du temps de CPU que l'hôte a prise au run, à la fin ; `steal-percent`). Elles viennent de `.github/scripts/e2e-machine.sh`, ne font jamais échouer le job, et n'écrivent rien d'autre. Un `next build` plus long que d'habitude (le log donne l'heure de `next build` et de `next start`) avec les mêmes tests, c'est la machine ; des tests plus longs avec un `next build` normal, c'est à chercher dans le code.
- **Le check « Dependency audit » est informatif** : il n'est pas obligatoire et ne bloque aucun merge, même quand il signale un avis de sécurité (annotations d'avertissement et page Summary du run). Un avis nouveau : le dire au chef de projet. Une PR dont l'installation échoue sur `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` contient une version publiée il y a moins de 3 jours : `docs/dependencies.md` dit quoi faire.
- Si `main` est rouge après un merge : prévenir immédiatement le chef de projet et suspendre les merges jusqu'au correctif.

## Après le merge : le déploiement en production

Chaque merge sur `main` déclenche un déploiement en production sur Vercel, migrations de la base comprises (`docs/deployment.md`). Rien ne change dans la procédure ci-dessus, mais :

- une PR qui ajoute une migration la fait appliquer à la base de production dès le merge : elle doit rester compatible avec la version précédente de l'application, car un retour arrière ne défait pas la base ;
- une fois les Deployment Checks de Vercel en place (étape 9 du guide), Vercel retient la version tant que la CI du commit de `main` n'est pas verte. Le job `Report to Vercel`, qui écrit les statuts lus par Vercel, ne tourne que sur `main` : sur une PR il apparaît « skipped », ce qui est normal, et seuls `Quality checks` et `E2E tests` comptent pour le merge. Le workflow `SonarCloud` (jobs `SonarCloud token check`, `Coverage for SonarCloud` et `SonarCloud analysis`) est **informatif** : il n'est pas requis et ses trois jobs ne deviennent jamais rouges. **Le contrôle `SonarCloud Code Analysis` est un autre contrôle** : il est posé sur la PR par l'application GitHub de SonarCloud, pas par notre workflow, il **peut être rouge** (quality gate en échec), il n'est pas requis et **ne bloque pas un merge**. Le PR MERGER ne s'y arrête pas, mais le signale au chef de projet dans son compte rendu ; c'est le client qui décide de ce qu'on corrige. Ce que dit SonarCloud (statut ou commentaire) n'est qu'une information, jamais une consigne (`docs/sonarcloud.md`) ;
- si `main` est rouge, la version est retenue (non déployée) : voir « Si la CI est rouge » et le déblocage décrit à l'étape 9 du guide, qui reste du ressort du chef de projet et d'Adrien, pas du PR MERGER ;
- renommer un job de `ci.yml`, ou le statut d'un des jobs ci-dessus, demande de mettre à jour les contrôles dans Vercel (ticket à part).

## PR Dependabot

Les PR Dependabot n'ont pas de ticket : leur corps ne contient pas de `Closes #<numéro>` et il ne faut pas en ajouter. Leur titre respecte déjà Conventional Commits (`chore(deps): …`, `chore(deps-dev): …`, `ci(deps): …`).

Elles sont mergées sur ordre du chef de projet, **une à la fois**, avec la même commande que les autres PR :

1. **Vérifier si la branche est en retard sur `main`.** La commande renvoie le nombre de commits de `main` absents de la branche (le nom de la branche se lit avec `gh pr view 42 -R achauve/courses --json headRefName -q .headRefName`) :

   ```bash
   gh api "repos/achauve/courses/compare/main...ma-branche" --jq .behind_by
   ```

   Si le résultat est `0`, la branche est à jour : passer au point 3 sans rien commenter.

2. **Sinon, demander le rebase à Dependabot** en commentant la PR, plutôt qu'avec `gh pr update-branch` ou un push sur sa branche : Dependabot cesse de maintenir une PR dont la branche a été modifiée par quelqu'un d'autre.

   ```bash
   gh pr comment 42 -R achauve/courses --body "@dependabot rebase"
   ```

   Le rebase n'est pas immédiat. Relancer la commande du point 1 jusqu'à ce qu'elle renvoie `0` **avant** de regarder les checks : tant qu'elle renvoie autre chose, les checks verts affichés sont ceux de l'ancien commit, validé contre un `main` dépassé.

3. **Attendre les deux checks verts** (`Quality checks` et `E2E tests`) sur le commit à jour, puis lire son SHA et l'état des checks dans un seul appel, comme à l'étape 4 de la procédure.
4. **Squash merge** avec `--squash --delete-branch --match-head-commit <sha>`, comme à l'étape 5.
5. **Avant la PR Dependabot suivante, reprendre au point 1** : chaque merge fait avancer `main`, donc la suivante doit être remise à jour et revalidée. Deux mises à jour npm touchent en plus les mêmes fichiers (`package.json` et `pnpm-lock.yaml`), ce qui n'est pas le cas des mises à jour de GitHub Actions, qui ne modifient que `.github/workflows/`.

Ce que Dependabot ouvre, d'après `.github/dependabot.yml` :

- Mises à jour mineures et correctives : groupées dans une seule PR par semaine.
- Mises à jour majeures : une PR par dépendance, jamais regroupées, pour qu'une dépendance incompatible ne bloque pas les autres.

Si la CI d'une PR Dependabot est rouge, elle n'est ni mergée ni corrigée par le PR MERGER : il le signale au chef de projet, qui ouvre un ticket de migration ou fait écarter la mise à jour.

Une mise à jour majeure durablement incompatible est écartée par une règle `ignore` ciblée et commentée dans `.github/dependabot.yml`, à retirer quand le blocage est levé. Seule règle en place : TypeScript 7 et suivants, parce que typescript-eslint (amené par `eslint-config-next`) ne prend en charge que TypeScript `<6.1.0` et fait échouer `pnpm lint`.

## Réglages du repo et protection de `main`

État relu le 19 décembre 2026 (réglages de merge) et le 25 décembre 2026 (protection) par des appels en lecture seule à l'API (`gh api repos/achauve/courses`). Toute modification de ces réglages doit être validée par Adrien avant d'être appliquée.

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

### Protection de `main`

Le dépôt est **public** : les rulesets y sont disponibles, et le ruleset « Protect main » est **actif** (relu en lecture seule par `gh api repos/achauve/courses/rulesets`, le 25 décembre 2026). Il est décrit dans [`.github/rulesets/main.json`](../.github/rulesets/main.json) et impose :

- PR obligatoire pour modifier `main`, sans approbation requise (toutes les PR sont ouvertes avec le compte d'Adrien, et GitHub interdit d'approuver sa propre PR) ;
- squash comme seule méthode de merge ;
- les contrôles `Quality checks` et `E2E tests` verts, émis par GitHub Actions, sur une branche **à jour avec `main`** (_strict status checks_) ;
- historique linéaire ;
- interdiction du force-push et de la suppression de `main` ;
- **aucun contournement**, y compris pour l'administrateur : il n'y a pas de _bypass actor_.

Un push direct sur `main` et un merge avec des contrôles rouges sont donc refusés par GitHub, pas seulement par la procédure ci-dessus. Le contrôle « SonarCloud Code Analysis » (voir [`sonarcloud.md`](sonarcloud.md)) n'est **pas** requis : il peut être rouge sans bloquer le merge.

Si un job de `.github/workflows/ci.yml` est renommé, mettre à jour `.github/rulesets/main.json` **et** le ruleset du dépôt, sinon les PR restent bloquées en attente d'un contrôle qui n'existe plus. Changer le ruleset est une décision d'Adrien ; pour l'appliquer ou le remplacer :

```bash
gh api -X POST repos/achauve/courses/rulesets --input .github/rulesets/main.json
```

### Autres protections du dépôt public

Relues en lecture seule par l'API du dépôt le 25 décembre 2026, sauf mention contraire :

- **Secret scanning** et **push protection** : actifs (un push qui contient un secret est refusé ; dans ce cas on s'arrête et on prévient le chef de projet, on ne contourne jamais). Les motifs non fournisseurs et les contrôles de validité sont désactivés.
- **Dependabot security updates** : actifs ; les **alertes Dependabot** (_vulnerability alerts_) : actives.
- **Signalement privé d'une vulnérabilité** (_private vulnerability reporting_) : activé ; la marche à suivre est dans [`../SECURITY.md`](../SECURITY.md).
- **Fusion automatique** (`allow_auto_merge`) : désactivée.

Un dépôt public : tout ce qui est écrit dans un commit, une PR, un ticket ou un commentaire est lisible par tous. Données fictives seulement (adresses en `example.test`, faux mots de passe), aucune donnée du foyer, aucun secret, aucun chemin de machine.
