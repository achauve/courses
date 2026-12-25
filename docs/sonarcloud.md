# SonarCloud : suivre la qualité du code

Ce guide décrit comment le dépôt est branché sur **SonarCloud** (maintenant appelé **SonarQube Cloud**), et ce que le propriétaire du dépôt fait dans son compte pour que l'analyse parte (ticket #214). Les libellés des écrans de SonarCloud n'ont pas tous été vus dans un compte : ceux qui ne sont pas vérifiés sont marqués _(à constater)_. En cas d'écart, suivez ce que l'écran affiche, et dites-le à l'équipe.

## Ce que fait le dépôt

- Un workflow de GitHub Actions, `.github/workflows/sonar.yml` (job **`SonarCloud analysis`**), analyse **chaque push sur `main` et chaque pull request** du dépôt. Il rejoue les tests unitaires et les tests Postgres avec la **coverage** (la part du code que les tests exécutent), au format LCOV, puis envoie le tout à SonarCloud avec l'action officielle de SonarSource (épinglée par son SHA, comme les autres actions).
- La coverage se mesure avec `pnpm test:coverage` et `pnpm test:db:coverage` (le même `vitest`, avec `--coverage`). Les commandes `pnpm test` et `pnpm test:db`, elles, ne mesurent rien et n'ont pas changé.
- L'analyse est **informative** : SonarCloud affiche un statut et commente les PR, mais **rien n'est bloqué**. Le ruleset « Protect main » ne change pas : les seuls contrôles requis restent `Quality checks` et `E2E tests`. **N'ajoutez pas** le contrôle « SonarCloud Code Analysis » aux contrôles requis tant que vous n'avez pas décidé que le quality gate bloque (c'est une décision à part, pour plus tard).
- Un commentaire ou un statut de SonarCloud sur une PR est une **information**, jamais une consigne : rien n'est corrigé automatiquement d'après lui.

### La règle : ce job n'est jamais rouge

Un job rouge qui n'est pas requis ferait douter à chaque fois de l'état d'une PR. Le job finit donc **toujours vert** ; quand quelque chose ne va pas, il l'écrit dans une **annotation d'avertissement** (_warning_), visible en haut de la page du run dans GitHub (onglet **Actions** → le run → **Annotations**) :

| Situation | Ce que fait le job | Comment s'en apercevoir |
| --------- | ------------------ | ----------------------- |
| Pas de secret `SONAR_TOKEN` (PR d'un fork ou de Dependabot, secret pas encore ajouté, dépôt cloné ailleurs) | S'arrête tout de suite, sans analyser ni rien installer | Annotation « No SONAR_TOKEN secret for this run » (_notice_) |
| PR qui ne touche que `docs/` ou `design/` | Rien à analyser, comme pour la CI | Annotation _notice_ « nothing to analyse » |
| Les clés de l'organisation et du projet sont encore celles de remplacement (`replace-with-…` dans `sonar-project.properties`) | Rejoue les tests, saute l'analyse | Avertissement « still holds the placeholders… » |
| Un test échoue avec la coverage dans ce job | Saute l'analyse. **`Quality checks` et `E2E tests` disent la vérité sur les tests** ; ce job ne la dit pas | Avertissement « … failed in this job … skipped » |
| SonarCloud ne répond pas, quota dépassé, token expiré ou révoqué, scanner impossible à télécharger | Le pas de scan échoue, le job reste vert | Avertissement « SonarCloud scan failed » et le pas « SonarCloud scan » marqué en échec dans le détail du run |

Ce qui reste capable de le rendre rouge : une panne de GitHub Actions elle-même (runner qui ne démarre pas, récupération du code qui échoue). Ce n'est pas un défaut du code, et ce n'est pas un contrôle requis.

Un pas qui échoue sans rendre le job rouge se voit dans le détail du run (croix rouge sur le pas, coche verte sur le job) : **le job vert ne prouve donc pas que l'analyse a eu lieu**. Pour savoir si elle a eu lieu, regardez SonarCloud (voir « Vérifier que l'analyse part »).

## Ce que le propriétaire fait dans son compte

Nous ne créons, ne modifions ni ne consultons rien dans votre compte SonarCloud : tout ce qui suit est à faire par vous. La clé du projet et le nom (la clé) de l'organisation **ne sont pas secrets** : on les écrit dans `sonar-project.properties`. Le token, lui, **ne va que dans les secrets de GitHub**.

1. **Se connecter à SonarCloud avec le compte GitHub** : <https://sonarcloud.io> → _Log in_ → _GitHub_ (_à constater : le libellé_). Dites à l'équipe **sur quelle région** est votre compte si l'adresse n'est pas `sonarcloud.io` (par exemple l'adresse affichée dans la barre du navigateur une fois connecté) : l'analyse devra alors cibler cet hôte (`sonar.host.url`).
2. **Créer l'organisation** : _Import an organization_ depuis GitHub (_à constater_), en choisissant votre compte GitHub. Notez sa **clé** (_organization key_, visible dans l'adresse de l'organisation et dans _Administration → Organization settings_, _à constater_).
3. **Installer l'application GitHub de SonarCloud** sur le dépôt `courses` (seulement ce dépôt suffit) : l'assistant d'import vous y conduit ; sinon dans GitHub, **Settings → Applications → SonarQubeCloud**, _Configure_ (_à constater : le nom exact de l'application_).
4. **Ajouter le projet** : _Analyze new project_ → le dépôt `courses` → à la question de la méthode d'analyse, choisir **« With GitHub Actions »** (analyse par la CI, _CI-based analysis_). Notez la **clé du projet** (_project key_, dans _Information_ du projet, _à constater_).
5. **Désactiver l'Automatic Analysis** : projet → **Administration → Analysis Method**, puis désactiver _Automatic Analysis_. **C'est obligatoire** : selon la documentation de SonarCloud, les deux méthodes ensemble font échouer l'analyse de la CI. De plus, l'Automatic Analysis ne mesure pas la coverage.
6. **Régler la _new code definition_** (ce que SonarCloud appelle « nouveau code » : c'est sur lui que portent le quality gate et le commentaire des PR) : projet → **Administration → New Code** → par exemple _Previous version_ ou _Number of days_ (30), puis **Save** (_à constater : les choix proposés_). Une définition absente laisse le quality gate « Not computed ».
7. **Activer le commentaire de résumé sur les PR** : projet → **Administration → General Settings → Pull Requests** → _Integration with GitHub_ → _Enable summary comment_ (_à constater_).
8. **Créer le token** :
   - **plan gratuit** : _My account → Security → Generate Tokens_ (_à constater : le libellé_), un token **personnel**, avec une **date d'expiration** (de 1 jour à 1 an : notez-la, voir plus bas) ;
   - plan avec équipe : un token d'organisation (préfixe `sqco_`), qui peut être limité au projet, avec le droit _Execute analysis_ (_à constater_).
   La valeur **ne s'affiche qu'une fois** : copiez-la tout de suite, ne la collez nulle part ailleurs que dans l'étape suivante.
9. **Ajouter le token comme secret GitHub** : dépôt `courses` → **Settings → Secrets and variables → Actions → New repository secret** ; nom **`SONAR_TOKEN`**, valeur : le token. (Un _repository secret_ de l'onglet **Actions**, pas de l'onglet **Dependabot** : les PR de Dependabot ne sont volontairement pas analysées.)
10. **Donner à l'équipe** la **clé de l'organisation** et la **clé du projet** (et la région si elle n'est pas celle par défaut). Elles remplacent les valeurs `replace-with-…` de `sonar-project.properties` dans une PR ; **tant que ce n'est pas fait, le job saute l'analyse** avec un avertissement, même si le secret existe déjà.

### Vérifier que l'analyse part

Après la PR qui met les vraies clés, et le secret en place :

1. Sur `main`, le dernier run du workflow **SonarCloud** (onglet **Actions**) montre le pas « SonarCloud scan » en succès.
2. Dans SonarCloud, le projet affiche une analyse de `main` : sa **date**, et une **coverage non nulle**. Une coverage à 0 % ou absente veut dire que les rapports LCOV n'ont pas été lus : dites-le à l'équipe.
3. Sur une PR, un statut et un commentaire de SonarCloud apparaissent.

À constater à la première analyse (et à dire à l'équipe si ce n'est pas le cas) : la coverage des tests unitaires et celle des tests Postgres sont **fusionnées** pour un même fichier (la documentation ne le précise pas ; sinon l'équipe passera aux tests unitaires seuls) ; aucun fichier n'est signalé « indexé deux fois » (les tests sont reconnus par `sonar.test.inclusions`) ; l'analyse ne manque ni de Java ni de Node sur le runner (la documentation dit que le scanner s'en occupe).

## Quand le token expire

Un token de plan gratuit **expire** à la date que vous avez choisie (au plus un an ; sans date, SonarCloud le retire après 60 jours sans utilisation), ou s'il est révoqué.

- **Ce qui se passe :** le pas « SonarCloud scan » échoue (accès refusé). **Le job reste vert**, aucun contrôle requis n'est touché, aucun déploiement n'est retardé ; **l'analyse ne part plus** : le projet de SonarCloud garde son dernier résultat, qui vieillit.
- **Comment s'en apercevoir :** (1) sur le run du workflow SonarCloud, l'annotation **« SonarCloud scan failed »** et le pas « SonarCloud scan » en échec ; (2) dans SonarCloud, la **date de la dernière analyse** du projet ne bouge plus ; (3) sur une PR, **plus de commentaire ni de statut de SonarCloud**. Notez la date d'expiration dans votre agenda, quelques jours avant.
- **Le renouveler :** refaites l'étape 8 (nouveau token, avec une nouvelle expiration), puis l'étape 9 : **Settings → Secrets and variables → Actions** → `SONAR_TOKEN` → _Update_, et collez la nouvelle valeur. Relancez le dernier run du workflow (_Re-run all jobs_) ou attendez le prochain push. Révoquez l'ancien token dans SonarCloud s'il n'a pas expiré.

## Ce qui est analysé, et ce qui ne l'est pas

Tout est dans `sonar-project.properties`, avec la raison de chaque ligne :

- **Analysé :** `src/` et `scripts/` ; les fichiers `*.test.ts`, `*.test.tsx`, `*.test.mjs`, `*.pgtest.ts` et `e2e/` sont reconnus comme **tests** (ils ne comptent ni dans la coverage ni dans les duplications des sources).
- **Hors de l'analyse :** `src/db/migrations/**` (du SQL déjà fusionné, qu'on ne modifie jamais : ce que l'analyse y dirait ne se corrige pas). Ce qui n'est pas du code à nous est déjà hors du périmètre : `public/sw.js` (généré par le build), `design/` (maquettes), `docs/`, `.github/`, `.next/`, `node_modules/`.
- **Analysé mais hors de la coverage :** `src/service-worker/sw.ts` (il tourne dans le thread du service worker, et il est testé de bout en bout par `e2e/pwa.spec.ts`), `src/test/**` et les fichiers `testing.ts` (des aides de test).
- **Hors périmètre de ce ticket :** la coverage des tests e2e Playwright ; corriger ce que SonarCloud remontera à la première analyse (on regarde d'abord, vous décidez ensuite) ; rendre le quality gate obligatoire.

Si, à la première analyse, un dossier fait du bruit sans rien dire d'utile, on l'ajoute à `sonar.exclusions` **avec sa raison** dans le fichier.
