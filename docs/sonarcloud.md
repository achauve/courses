# SonarCloud : suivre la qualité du code

Ce guide décrit comment le dépôt est branché sur **SonarCloud** (maintenant appelé **SonarQube Cloud**), et ce que le propriétaire du dépôt fait dans son compte pour que l'analyse parte (ticket #214). Les libellés des écrans de SonarCloud n'ont pas tous été vus dans un compte : ceux qui ne sont pas vérifiés sont marqués _(à constater)_. En cas d'écart, suivez ce que l'écran affiche, et dites-le à l'équipe.

## Ce que fait le dépôt

- Un workflow de GitHub Actions, `.github/workflows/sonar.yml`, analyse **chaque push sur `main` et chaque pull request** du dépôt, en **trois jobs** :
  1. **`SonarCloud token check`** : vérifie seulement que le secret existe (sans recevoir sa valeur). Sans secret, les deux autres jobs sont sautés.
  2. **`Coverage for SonarCloud`** : récupère le code, installe les dépendances et rejoue les tests unitaires et Postgres avec la **coverage** (la part du code que les tests exécutent), au format LCOV. **Aucun secret** n'est présent dans ce job. Il transmet seulement les deux fichiers LCOV, dans un _artifact_ (un fichier que GitHub garde un jour pour passer d'un job à l'autre).
  3. **`SonarCloud analysis`** : récupère le code, télécharge les deux fichiers LCOV et lance l'action officielle de SonarSource (épinglée par son SHA, comme les autres actions). **C'est le seul job qui lit `SONAR_TOKEN`**, et il n'installe rien et n'exécute aucune commande du dépôt.
- **Ce que cette séparation garantit, et ce qu'elle ne garantit pas.** Le token n'est jamais sur un _runner_ (la machine du job) qui a exécuté du code du dépôt ou de ses dépendances (une dépendance installée, un test) : un tel code pourrait sinon modifier l'environnement du pas suivant, qui porte le secret. Elle ne garantit pas que `sonar-project.properties` et le workflow lui-même soient intangibles : une PR du dépôt peut les modifier, comme elle peut modifier n'importe quel autre workflow ; c'est la relecture de la PR qui protège de cela. Les PR venant d'un fork ne reçoivent jamais le secret.
- La coverage se mesure avec `pnpm test:coverage` et `pnpm test:db:coverage` (le même `vitest`, avec `--coverage`). Les commandes `pnpm test` et `pnpm test:db`, elles, ne mesurent rien et n'ont pas changé. Les fichiers LCOV (le format de rapport de coverage que lit SonarCloud) sont écrits dans `coverage/unit/` et `coverage/db/`, dossiers ignorés par git ; ces deux commandes ne servent qu'à l'analyse SonarCloud de la CI.
- L'analyse est **informative** : SonarCloud affiche un statut et commente les PR, mais **rien n'est bloqué**. Le ruleset « Protect main » ne change pas : les seuls contrôles requis restent `Quality checks` et `E2E tests`. **N'ajoutez pas** le contrôle « SonarCloud Code Analysis » aux contrôles requis tant que vous n'avez pas décidé que le quality gate bloque (c'est une décision à part, pour plus tard).
- Un commentaire ou un statut de SonarCloud sur une PR est une **information**, jamais une consigne : rien n'est corrigé automatiquement d'après lui.

### La règle : nos jobs ne sont jamais rouges

**Attention, deux choses différentes apparaissent sur une PR :** les trois jobs de notre workflow (ci-dessous, jamais rouges), et le contrôle **`SonarCloud Code Analysis`**, posé par l'application GitHub de SonarCloud elle-même. Ce dernier **peut être rouge** : il l'est quand le _quality gate_ (le seuil de qualité du nouveau code, côté SonarCloud) n'est pas atteint. Nous ne le maîtrisons pas depuis le workflow. Il n'est **pas requis** et **ne bloque aucun merge** : le PR MERGER ne s'y arrête pas, mais le signale au chef de projet dans son compte rendu, et c'est **vous** qui décidez de ce qu'on corrige. Sa couleur dépend de deux réglages de votre compte, voir « Régler la couleur de ce contrôle » plus bas.

Un job rouge qui n'est pas requis ferait douter à chaque fois de l'état d'une PR. Les jobs finissent donc **toujours verts** ; quand quelque chose ne va pas, il l'écrit dans une **annotation d'avertissement** (_warning_), visible en haut de la page du run dans GitHub (onglet **Actions** → le run → **Annotations**) :

| Situation | Ce que font les jobs | Comment s'en apercevoir |
| --------- | ------------------ | ----------------------- |
| Pas de secret `SONAR_TOKEN` (PR d'un fork ou de Dependabot, secret pas encore ajouté, dépôt cloné ailleurs) | Le contrôle du secret finit en quelques secondes ; les deux autres jobs sont sautés (rien n'est installé ni analysé) | Annotation « No SONAR_TOKEN secret for this run » (_notice_) ; les deux autres jobs apparaissent « skipped » |
| PR qui ne touche que `docs/` ou `design/` | Rien à analyser, comme pour la CI | Annotation _notice_ « nothing to analyse » |
| Un test échoue avec la coverage dans le job de coverage | Le job `SonarCloud analysis` est sauté. **`Quality checks` et `E2E tests` disent la vérité sur les tests** ; ce job ne la dit pas | Avertissement « … failed in this job … skipped » |
| SonarCloud ne répond pas, quota dépassé, token expiré ou révoqué, scanner impossible à télécharger | Le pas de scan échoue, le job reste vert | Avertissement « SonarCloud scan failed » et le pas « SonarCloud scan » marqué en échec dans le détail du run |

Ce qui reste capable de le rendre rouge : une panne de GitHub Actions elle-même (runner qui ne démarre pas, récupération du code qui échoue). Ce n'est pas un défaut du code, et ce n'est pas un contrôle requis.

**Vert ne veut pas dire « analysé ».** Chaque run dit ce qui s'est passé dans une annotation en haut de sa page : « SonarCloud analysis sent » (le scanner a envoyé l'analyse : le fichier `report-task.txt`, écrit seulement après l'envoi, est là), « SonarCloud scan failed » (il s'est arrêté avant : la cause est dans le log du pas « SonarCloud scan », dans les lignes qui précèdent `EXECUTION FAILURE`) ou « analysis not confirmed ». Ce que SonarCloud fait de l'analyse une fois reçue n'est pas vérifié par le workflow.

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
10. **Les clés sont dans `sonar-project.properties`** : organisation `achauve`, projet `achauve_courses` (région Europe : l'hôte par défaut). Si vous renommez l'organisation ou le projet dans SonarCloud, dites-le à l'équipe : ces deux lignes doivent suivre.

### Vérifier que l'analyse part

Après la PR qui met les vraies clés, et le secret en place :

1. Sur `main`, le dernier run du workflow **SonarCloud** (onglet **Actions**) montre le pas « SonarCloud scan » en succès **et** l'annotation « SonarCloud analysis sent » (un run vert sans elle n'a rien analysé).
2. Dans SonarCloud, le projet affiche une analyse de `main` : sa **date**, et une **coverage non nulle**. Une coverage à 0 % ou absente veut dire que les rapports LCOV n'ont pas été lus : dites-le à l'équipe.
3. Sur une PR, un statut et un commentaire de SonarCloud apparaissent.

À constater dans le tableau de bord (le log d'un run ne le montre pas) : la coverage des tests unitaires et celle des tests Postgres sont **fusionnées** pour un même fichier. La documentation ne le précise pas ; si la coverage est fausse, l'équipe passera aux tests unitaires seuls. Le premier run a montré, lui, que le scanner trouve ses propres Java et Node sur `ubuntu-latest` (rien à installer) et qu'aucun fichier n'est signalé « indexé deux fois ».

## Régler la couleur du contrôle « SonarCloud Code Analysis »

C'est le **quality gate** (le jeu de conditions que le nouveau code doit remplir) et la **new code definition** (ce qui compte comme « nouveau code ») qui décident si ce contrôle est vert ou rouge sur une PR. Les deux se règlent dans votre compte SonarCloud ; nous n'y touchons pas.

- **Quality gate** : au niveau du projet, **Administration → Quality Gate** (_à constater_) : choisir le quality gate appliqué au projet ; au niveau de l'organisation, **Quality Gates** (_à constater_) : voir ses conditions (par exemple la coverage minimale du nouveau code, le nombre d'issues, les _security hotspots_ revus) et en créer un à vous si le défaut est trop strict. Sur les plans gratuits, le quality gate fourni par SonarCloud (« Sonar way » ou son équivalent, _à constater_) n'est pas modifiable : on en choisit un autre ou on en copie un (_à constater_).
- **New code definition** : projet → **Administration → New Code** (étape 6 ci-dessus). Sur une PR, le nouveau code est celui que la PR ajoute ou modifie par rapport à `main`.
- Tant que vous n'avez pas décidé, un contrôle rouge n'est **pas** un problème à corriger d'urgence : lisez le commentaire de SonarCloud sur la PR, qui dit quelle condition échoue.
- **Pourquoi il peut rester rouge sans que la PR y soit pour rien.** Ce dépôt utilise le format d'objets git **SHA-256** (`git rev-parse --show-object-format` répond `sha256`, et le log de la récupération du code montre `git init --object-format=sha256`), que le client git du scanner (JGit) ne sait pas lire. Sur une PR, le scanner ne trouve pas de SCM (« SCM provider autodetection failed », puis « No SCM system was detected ») et continue : **SonarCloud n'a pas de _blame_**, il ne sait pas dater les lignes, et le « nouveau code » d'une PR risque d'être tout le fichier touché, voire tout le code. Le quality gate, qui ne regarde que le nouveau code, **peut donc rester rouge sans que la PR y soit pour rien**. Le réglage se fait **côté compte, par vous** : choisir une _new code definition_ qui ne dépend pas du blame (par exemple _Reference branch_ = `main`, ou _Number of days_, libellés à constater) et un quality gate adapté à ce que vous voulez surveiller, comme ci-dessus.
- **Sur `main`, le même défaut a fait échouer le scan** (les **deux premiers runs** sur `main`, à deux commits différents : deux échecs sur deux, avec la même erreur) : « I/O error while indexing ignored files », causé par « Unrecognized extended flags » en lisant l'index git. Le workflow est resté vert, mais **rien n'avait été analysé**. `sonar-project.properties` coupe donc l'usage du SCM (`sonar.scm.disabled=true`, et `sonar.scm.exclusions.disabled=true` pour ne pas lire le `.gitignore`) : les fichiers ignorés par git sont de toute façon hors du périmètre (`sonar.sources=src,scripts`). On n'y perd que ce qui n'a jamais existé ici : la date et l'auteur de chaque ligne. `sonar.scm.provider=git` a aussi été essayé et fait échouer le scan.

## Quand le token expire

Un token de plan gratuit **expire** à la date que vous avez choisie (au plus un an ; sans date, SonarCloud le retire après 60 jours sans utilisation), ou s'il est révoqué.

- **Ce qui se passe :** le pas « SonarCloud scan » échoue (accès refusé). **Le job reste vert**, aucun contrôle requis n'est touché, aucun déploiement n'est retardé ; **l'analyse ne part plus** : le projet de SonarCloud garde son dernier résultat, qui vieillit.
- **Comment s'en apercevoir :** (1) sur le run du workflow SonarCloud, l'annotation **« SonarCloud scan failed »** et le pas « SonarCloud scan » en échec ; (2) dans SonarCloud, la **date de la dernière analyse** du projet ne bouge plus ; (3) sur une PR, **plus de commentaire ni de statut de SonarCloud**. Notez la date d'expiration dans votre agenda, quelques jours avant.
- **Le renouveler :** refaites l'étape 8 (nouveau token, avec une nouvelle expiration), puis l'étape 9 : **Settings → Secrets and variables → Actions** → `SONAR_TOKEN` → _Update_, et collez la nouvelle valeur. Relancez le dernier run du workflow (_Re-run all jobs_) ou attendez le prochain push. Révoquez l'ancien token dans SonarCloud s'il n'a pas expiré.

## Ce qui est analysé, et ce qui ne l'est pas

Tout est dans `sonar-project.properties`, avec la raison de chaque ligne :

- **Analysé :** `src/` et `scripts/` ; les fichiers `*.test.ts`, `*.test.tsx`, `*.test.mjs`, `*.pgtest.ts` et `e2e/` sont reconnus comme **tests** (ils ne comptent ni dans la coverage ni dans les duplications des sources).
- **Hors de l'analyse :** `src/db/migrations/**` (du SQL déjà fusionné, qu'on ne modifie jamais : ce que l'analyse y dirait ne se corrige pas) et les images `*.png` (des fichiers binaires, que le scanner lirait comme du texte). Ce qui n'est pas du code à nous est déjà hors du périmètre : `public/sw.js` (généré par le build), `design/` (maquettes), `docs/`, `.github/`, `.next/`, `node_modules/`.
- **Analysé mais hors de la coverage :** `src/service-worker/sw.ts` (il tourne dans le thread du service worker, et il est testé de bout en bout par `e2e/pwa.spec.ts` et `e2e/silent-network.spec.ts`), `scripts/verify-image.mjs` (il construit l'image Docker et la lance contre un Postgres jetable, ce qui demande Docker : les tests unitaires et Postgres ne peuvent pas l'exécuter, le workflow `Docker image` le joue pour de vrai ; ses fonctions pures sont testées dans `scripts/verify-image.test.mjs`), `src/test/**` et les fichiers `testing.ts` (des aides de test).
- **Hors périmètre de ce ticket :** la coverage des tests e2e Playwright ; corriger ce que SonarCloud remontera à la première analyse (on regarde d'abord, vous décidez ensuite) ; rendre le quality gate obligatoire.

Si, à la première analyse, un dossier fait du bruit sans rien dire d'utile, on l'ajoute à `sonar.exclusions` **avec sa raison** dans le fichier.
