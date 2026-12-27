# En cas d'incident : secret qui a pu fuir, membre à retirer, appareil perdu

Ce guide est pour **le propriétaire** de l'application. Il se suit pas à pas, sans rien supposer. Il dit quoi faire, dans quel ordre, et **ce que vous devez voir** quand une étape a réussi.

**Règles de ce guide**

- Aucune valeur réelle n'y est écrite : les exemples sont fictifs (`example.test`). Ne collez jamais un secret dans le dépôt, une PR, un ticket ou une conversation : un secret écrit à un tel endroit est à considérer comme **fuité**.
- Les écrans de vos comptes (Vercel, Neon, Resend, Sentry, SonarCloud, GitHub) ne nous sont pas accessibles : quand l'écran exact n'est pas connu, le guide écrit **« à constater »**. Si un écran ne ressemble pas à ce qui est dit, arrêtez-vous et dites-le au chef de projet.
- Les gestes de Vercel utilisés partout ici (déjà décrits dans [`deployment.md`](deployment.md)) : changer une variable = **Settings → Environment Variables**, la variable (environnement **Production**), **⋯ → Edit**, enregistrer ; la prendre en compte = **Deployments**, le dernier déploiement de production, **⋯ → Redeploy**. **Une variable changée n'agit qu'au déploiement suivant.** Vous devez voir le déploiement passer à **Ready**, et, dans son journal de build, la ligne `Production environment: complete.`
- Gardez une note privée (dans votre gestionnaire de mots de passe, **pas dans le dépôt**) de ce que vous faites et à quelle heure : elle servira à comprendre ensuite.

## L'ordre d'une réponse à incident

1. **Couper.** Fermer ce qui est ouvert, tout de suite, sans chercher à comprendre : remplacer le secret qui a pu fuir, retirer le membre, déconnecter l'appareil. Une clé qui a pu être lue se **remplace** (la supprimer ne suffit pas, et la laisser en place « pour voir » laisse la porte ouverte).
2. **Remplacer.** Mettre la nouvelle valeur là où l'application la lit, et déployer. L'ancienne valeur n'est détruite qu'**après** avoir vérifié que la nouvelle marche (sinon l'application tombe pendant que vous cherchez).
3. **Vérifier.** Se connecter, synchroniser, constater ce que chaque étape dit qu'on doit voir. Constater aussi que **l'ancienne valeur ne marche plus** quand c'est possible.
4. **Comprendre.** Seulement ensuite : d'où est venue la fuite, quoi d'autre a pu être touché, que corriger pour que cela ne se reproduise pas (voir la dernière section de ce guide, et prévenez le chef de projet). Les journaux utiles : Vercel (onglet **Logs**), Sentry si vous l'avez branché ([`deployment.md`](deployment.md), étapes 10 et 11), et la liste des appareils de chaque membre (écran **Appareils connectés**).

**Si un secret a été écrit dans le dépôt** (même retiré dans un commit suivant, même dans une PR fermée) : l'historique est public et copié. **Remplacez d'abord le secret** (section suivante), puis seulement parlez du nettoyage de l'historique au chef de projet. GitHub bloque en général l'envoi d'un secret qu'il reconnaît : un blocage est un signal, pas un obstacle à contourner.

## 1. Chaque secret et chaque variable sensible

Légende de la colonne « Ce que le remplacement change pour les appareils » : **rien** = aucun appareil ne s'en aperçoit ; **verrou** = chaque appareil se verrouille une fois, **sans rien perdre**, et demande un nouveau code envoyé par e-mail.

### Production (Vercel : **Settings → Environment Variables**)

| Variable | À quoi elle sert | Secret ? | Ce que le remplacement change pour les appareils |
|---|---|---|---|
| `AUTH_SECRET` | La clé des empreintes des codes, des adresses et des comptes des membres. | **Oui.** | **Verrou** pour tout le monde (voir ci-dessous). |
| `AUTH_MEMBERS` | Les adresses qui peuvent se connecter, et leur prénom. | Pas un secret de chiffrement, mais **personnelle** (les adresses du foyer). | Retirer une adresse : **verrou** pour cette personne (voir « 2. Retirer un membre »). |
| `AUTH_ADMIN` | Le prénom du membre prévenu de chaque nouvelle connexion (facultative). | Non, mais **personnelle**. | Rien. |
| `RESEND_API_KEY` | La clé de l'envoi des e-mails de connexion. | **Oui.** | **Rien.** Entre le remplacement et le déploiement, aucun code ne part. |
| `AUTH_MAIL_FROM` | L'expéditeur des e-mails. | Non. | Rien. |
| `APP_URL` | L'adresse de l'application, dans le lien de l'e-mail. | Non. | Rien. |
| `DATABASE_URL` | La connexion de l'application à la base (par le _pooler_ de Neon). **Contient le mot de passe de la base.** | **Oui.** | **Rien** (voir ci-dessous : brèves erreurs pendant le changement). |
| `DATABASE_URL_UNPOOLED` | La connexion directe, pour les migrations. **Contient le mot de passe de la base.** | **Oui.** | **Rien.** |
| `NEXT_PUBLIC_SENTRY_DSN` | L'adresse du projet Sentry. | **Non, par construction** : elle est dans le code envoyé aux téléphones. | **Rien.** |
| `SENTRY_ORG`, `SENTRY_PROJECT` | Les noms de l'organisation et du projet Sentry, pour envoyer les _source maps_. | Non. | Rien. |
| `SENTRY_AUTH_TOKEN` | Le jeton qui envoie les _source maps_ à Sentry, au build. | **Oui.** | **Rien.** |
| `AUTH_MAIL_TRANSPORT`, `AUTH_MAIL_OUTBOX` | **Ne pas les définir en production** (le transport est `resend` par défaut ; `capture` y est refusé). | Non. | Rien. |
| `ENABLE_EXPERIMENTAL_COREPACK` | Fait installer par Vercel la bonne version de pnpm. | Non. | Rien. |

### Intégration continue et dépôt (GitHub)

| Élément | À quoi il sert | Où il vit | Comment le remplacer |
|---|---|---|---|
| `SONAR_TOKEN` | Le jeton de l'analyse SonarCloud (informative, jamais obligatoire). | Secret du dépôt : **Settings → Secrets and variables → Actions**. | [`sonarcloud.md`](sonarcloud.md), « Quand le token expire » : **révoquer** l'ancien dans SonarCloud, **créer** le nouveau, le coller dans le secret (_Update_). Rien ne change pour l'application ni pour les appareils ; l'analyse est vide jusqu'au remplacement, sans bloquer personne. |
| `GITHUB_TOKEN` | Le jeton que GitHub crée tout seul pour chaque exécution de la CI. | Nulle part : il n'existe que le temps d'une exécution. | Rien à faire. |
| Valeurs des tests | Les e-mails, secrets et clés des tests de la CI. | Dans le code des tests. | **Toutes fictives** : aucune ne donne accès à quoi que ce soit. |
| Clé de signature des commits | Prouve que les commits viennent de vous. | Votre gestionnaire de mots de passe, côté poste de travail. | Si le poste ou le gestionnaire a pu être pris : retirez la clé de **GitHub → Settings → SSH and GPG keys** (_à constater_) et créez-en une nouvelle. Aucun effet sur l'application. |
| Comptes Vercel, Neon, Resend, Sentry, SonarCloud, GitHub | Donnent accès à tout ce qui précède. | Vos comptes. | Si un compte a pu être pris : changez son mot de passe, fermez ses autres sessions et révoquez ses jetons et clés d'API (_à constater : chaque écran_), vérifiez que l'authentification à deux facteurs est active, **puis** remplacez tout ce que ce compte contient (les lignes ci-dessus). |

### Remplacer `AUTH_SECRET`

C'est le remplacement qui touche tout le monde. À faire si la clé a pu être lue, ou si vous voulez fermer toutes les sessions d'un coup.

1. Fabriquez une nouvelle clé dans un terminal : `openssl rand -base64 32`. **Copiez-la dans votre gestionnaire de mots de passe** (en gardant l'ancienne, notée « ancienne », jusqu'à la fin).
2. Vercel : changez `AUTH_SECRET` (type **Secret**), puis **Redeploy**.
3. **Ce que vous devez voir** : le déploiement **Ready**. Ouvrez l'application sur votre téléphone : elle se **verrouille** (l'écran de connexion, « session expirée »), sans rien avoir effacé. Saisissez votre adresse : un e-mail arrive avec un code ; après le code, tout réapparaît.
4. **Ce que cela fait pour chaque appareil** : il se verrouille **une fois** à sa synchro suivante (au plus tôt à la prochaine ouverture ou au retour du réseau), accepte la même adresse, demande un code, puis **envoie ce qui attendait** : les modifications en attente ne sont pas perdues. Un appareil qui reste hors ligne ne se verrouille pas avant d'avoir parlé au serveur. Les anciens codes en cours ne marchent plus. Les conflits déjà enregistrés gardent le prénom de leur auteur.
5. **Remettre l'ancienne clé ne rouvre pas les sessions déjà fermées** : ne le faites pas « pour revenir en arrière ». Corrigez la nouvelle valeur, redéployez, et chacun redemande un code.
6. Quand tout le monde est reconnecté, supprimez l'ancienne clé de votre gestionnaire.

### Remplacer `RESEND_API_KEY`

1. **Resend** : créez une **nouvelle** clé d'API (_à constater : l'écran_), avec le droit d'envoi seulement si l'écran le propose. Gardez l'ancienne en place pour l'instant.
2. Vercel : changez `RESEND_API_KEY` (type **Secret**), **Redeploy**.
3. **Ce que vous devez voir** : sur l'application, demandez un code pour votre propre adresse : l'e-mail arrive en moins d'une minute.
4. **Seulement alors**, dans Resend, **supprimez l'ancienne clé**. Vérifiez qu'une demande de code marche encore.

### Remplacer le mot de passe de la base (`DATABASE_URL` et `DATABASE_URL_UNPOOLED`)

Les deux adresses contiennent le même mot de passe : **elles changent ensemble**.

> **Si l'étape 12 de [`deployment.md`](deployment.md) est faite** (identité d'exécution à droits réduits), les deux adresses portent **deux rôles et deux mots de passe distincts** : `DATABASE_URL` celui du rôle de l'application, `DATABASE_URL_UNPOOLED` celui du rôle propriétaire. Un mot de passe qui a fuité se remplace pour **son** rôle seulement ; pour le rôle de l'application, la commande SQL est donnée à l'étape 12 (« Changer le mot de passe du rôle »). Le rôle propriétaire, lui, s'ouvre par l'écran de Neon comme ci-dessous, et la variable `DATABASE_URL_UNPOOLED` suit.

1. **Neon** : réinitialisez le mot de passe du rôle de la base (_à constater : l'écran, souvent « Roles » du projet puis « Reset password »_). **Neon peut mettre à jour les variables de Vercel lui-même** si l'intégration est installée (étape 2 de [`deployment.md`](deployment.md)) : à constater ; sinon, collez les deux nouvelles adresses dans Vercel (type **Secret**).
2. Vérifiez dans Vercel que **les deux** variables portent le nouveau mot de passe (comparez les adresses sans les recopier : seul le mot de passe change), puis **Redeploy**.
3. **Brèves erreurs possibles** : entre la réinitialisation et la fin du déploiement, l'application en ligne se connecte avec l'ancien mot de passe et échoue. Les appareils **ne se verrouillent pas** (une panne ne verrouille jamais) : leurs modifications restent en attente et partent ensuite. Pour réduire ce temps, préparez les nouvelles adresses **avant** de réinitialiser.
4. **Ce que vous devez voir** : déploiement **Ready** (la migration de fin de build se connecte avec la nouvelle adresse directe : si elle échoue, le journal de build le dit sans recopier de valeur) ; l'application se synchronise (l'indicateur dit « À jour »).
5. Le mot de passe a aussi pu être dans une copie de la base ou dans une sauvegarde : voir [`backup-restore.md`](backup-restore.md).

### Remplacer `SENTRY_AUTH_TOKEN`

1. **Sentry** : créez un nouveau jeton d'organisation avec le même droit (étape 11 de [`deployment.md`](deployment.md), point 4) puis **révoquez l'ancien** une fois le suivant en place.
2. Vercel : changez `SENTRY_AUTH_TOKEN` (type **Secret**), **Redeploy**.
3. **Ce que vous devez voir** : le déploiement **Ready** ; dans Sentry, la nouvelle _release_ avec ses _source maps_ (_à constater_). Sans le jeton, le build passe quand même et n'envoie rien.

### Remplacer l'adresse du projet Sentry (`NEXT_PUBLIC_SENTRY_DSN`)

Elle est publique par construction ; la remplacer ne sert que si quelqu'un envoie du bruit à votre projet.

1. **Sentry** : créez une nouvelle clé de projet (_Client Keys_, _à constater_), puis désactivez l'ancienne.
2. Vercel : changez la variable, **Redeploy**. Les téléphones prennent la nouvelle adresse à leur mise à jour de l'application (le code qu'ils ont déjà téléchargé garde l'ancienne jusque-là).

### Ce que `AUTH_MEMBERS` ne protège pas

Les adresses des membres ne sont pas chiffrées dans la variable (une variable de type **Secret** n'est plus relisible dans Vercel après coup, pas les autres : _à constater_). Si la liste a pu être lue : il n'y a rien à « remplacer » ; on peut seulement changer les adresses concernées ([`deployment.md`](deployment.md), « Changer l'adresse de quelqu'un »).

## 2. Retirer un membre

À faire quand quelqu'un ne doit plus accéder à l'application (départ du foyer, compte de messagerie qui a pu être pris).

**Avant**, si c'est possible et que la personne est de confiance : demandez-lui de **se déconnecter** sur chacun de ses appareils (avatar, puis « Se déconnecter » : cela **efface** l'application de l'appareil). C'est le seul moyen d'effacer ce qui est sur un appareil que vous ne tenez pas : voir les limites plus bas.

1. Vercel : **Environment Variables**, `AUTH_MEMBERS`, **⋯ → Edit** : supprimez l'entrée de la personne (et la virgule qui la précède ou la suit : pas de virgule en trop). **Il doit rester au moins un membre.** Si `AUTH_ADMIN` porte son prénom, changez-la ou supprimez-la aussi : sinon le déploiement échoue. Enregistrez.
2. **Redeploy** (le retrait n'agit qu'au déploiement suivant). Si la valeur est mal formée, le déploiement échoue et la version en ligne reste : le journal de build dit à quelle position (« entry 3 »), jamais l'adresse.
3. **Ce que vous devez voir** : déploiement **Ready**. Puis, sur l'appareil de la personne retirée (si elle accepte d'essayer ; sinon vous ne le verrez pas) : à sa synchro suivante, il se **verrouille** (l'écran de connexion). Sa demande de code par e-mail **ne reçoit aucun e-mail**, avec la même réponse que n'importe quelle adresse inconnue : l'écran ne dit rien de plus.

**Ce qui est immédiat** (dès que le déploiement est en ligne) : le **serveur** ne répond plus rien à ses appareils (le garde refuse ses sessions à la requête suivante), et aucun code ne lui est envoyé.

**Ce qui ne l'est pas, ou ne l'est pas définitivement :**

- **Ce qui est déjà sur son appareil y reste.** Le verrou empêche d'utiliser l'application ; il **ne chiffre ni n'efface** la base locale (menus, plats, listes, prénoms du foyer) : quelqu'un qui tient l'appareil et sait ouvrir les outils du navigateur peut la lire. Seule la déconnexion faite **par la personne elle-même** efface l'appareil. Ni vous, ni un autre membre ne pouvez déconnecter à distance l'appareil d'une autre personne (l'écran **Appareils connectés** ne montre et ne déconnecte que ses propres appareils).
- **Un appareil hors ligne ne se verrouille pas** tant qu'il n'a pas parlé au serveur : il reste ouvert, et utilisable, jusqu'à son retour sur le réseau. À son premier contact, il est refusé et se verrouille.
- **Ses sessions ne sont pas toutes fermées au même moment** : celle d'un appareil qui se présente l'est tout de suite ; celles de ses appareils qui ne se présentent pas le sont au renouvellement suivant de la session d'un autre membre, au plus une fois par heure et par appareil. Pendant ce temps le serveur les refuse déjà.
- **Ce n'est pas définitif.** Remettre l'adresse dans `AUTH_MEMBERS` redonne **le même compte** ; la personne demande un nouveau code et retrouve tout. Une adresse retirée puis remise **avant** qu'un appareil se soit présenté garde ses sessions.
- **Son travail reste.** Ses plats, ses menus, ses modifications font partie des données du foyer et restent ; son prénom reste affiché sur les conflits qu'elle a créés. Il n'existe pas de suppression d'un compte.
- **Le cookie** de session reste dans son navigateur jusqu'à expiration (90 jours après la dernière synchro) ; le serveur le refuse déjà.

Si la personne a pu **lire sa propre boîte mail compromise** : retirer l'adresse ferme l'accès. Pour une **adresse qu'un tiers aurait pu utiliser pour demander des codes**, retirez-la sans attendre, avant de chercher pourquoi.

## 3. Appareil perdu ou volé

Se fait **par le membre à qui l'appareil appartient**, depuis un autre de ses appareils (ou un navigateur sur lequel il se connecte avec son adresse).

1. Sur un autre appareil du membre : l'avatar ouvre la page **Compte**, puis **Appareils connectés**. Si aucun autre appareil n'est disponible : ouvrez l'application dans n'importe quel navigateur, **connectez-vous** avec l'adresse du membre (un code arrive par e-mail), puis allez à **Compte → Appareils connectés**.
2. La liste montre les appareils connectés du membre (navigateur, système, installé ou non, date de connexion, dernière activité : l'appareil perdu se reconnaît à ces deux dates). Choisissez l'appareil perdu, puis **Déconnecter**. « **Déconnecter tous les autres appareils** » les ferme tous d'un coup (sauf celui qu'on tient) ; l'écran demande une confirmation.
3. **Ce que vous devez voir** : l'appareil **disparaît de la liste**. Au même instant, sa session est fermée **côté serveur** : l'appareil perdu ne peut plus rien lire ni écrire sur le serveur.
4. **Ce que fait la déconnexion à distance** : à la **première synchro** de l'appareil perdu, il reçoit le signal, **se vide** (toutes les données, la file des modifications, le compte) et n'affiche plus que l'écran de connexion. Les modifications qui y attendaient sont perdues : c'est voulu.
5. **Ce qu'elle ne peut pas faire** : tant que l'appareil est **hors ligne** ou éteint, il ne reçoit rien : il ne se vide pas, et **ne se verrouille pas** non plus (il reste utilisable hors ligne, avec ses données). L'effacement se fera à sa première connexion au réseau. Si l'appareil ne revient jamais sur le réseau, ses données restent dessus ; c'est le verrouillage de l'appareil lui-même (code de téléphone, chiffrement du stockage) qui les protège alors, et l'application ne chiffre pas sa base locale. Le serveur oublie le signal d'effacement un jour après l'échéance de la session, et le cookie expire 90 jours après la dernière synchro : passé ce délai, l'appareil se verrouille **sans se vider**.
6. Si vous pensez que l'appareil, et pas seulement l'application, est entre de mauvaises mains : utilisez aussi les moyens du système du téléphone ou de l'ordinateur (localiser, verrouiller, effacer à distance : ce n'est pas du ressort de l'application).
7. Si l'appareil perdu a pu servir à lire des e-mails (la boîte du membre) : changez le mot de passe de la messagerie, **puis** déconnectez ses appareils, **puis** envisagez de remplacer `AUTH_SECRET` si vous voulez fermer toutes les sessions de tout le monde d'un coup.

**À savoir** : sur iPhone, Safari et l'application installée ont **chacun** leur stockage et leur session : ils apparaissent comme deux appareils.

## Manques révélés par l'écriture de ce guide

Une étape impossible, incomplète ou fragile aujourd'hui. Rien n'est corrigé dans ce ticket : le chef de projet décide lesquels deviennent des tickets.

1. **Pas d'effacement ni de déconnexion d'un autre membre.** Le propriétaire ne peut pas déconnecter l'appareil d'une personne retirée ou d'un membre qui a perdu un appareil et ne peut pas se connecter : l'écran **Appareils connectés** ne gère que ses propres appareils. Le seul moyen de « couper » un membre est de le retirer de `AUTH_MEMBERS`, qui ne vide jamais son appareil.
2. **La base locale n'est pas chiffrée.** Un appareil verrouillé (session refusée, membre retiré) garde ses données lisibles avec les outils du navigateur.
3. **Un appareil hors ligne reste ouvert indéfiniment** : rien ne le verrouille tant qu'il n'a pas parlé au serveur, et il n'y a pas de durée maximale hors ligne. Même chose pour l'effacement à distance.
4. **Aucun « bouton d'arrêt ».** Pour couper l'application d'un coup, le plus proche est le changement d'`AUTH_SECRET` (qui verrouille tout le monde sans rien effacer, et laisse chacun se reconnecter). Une `AUTH_MEMBERS` sans personne est refusée au déploiement ; aucune page de maintenance n'existe.
5. **`AUTH_SECRET` ne se change pas en douceur** : pas de période où l'ancienne et la nouvelle clé marchent ensemble ; tout le monde se reconnecte.
6. **Tout changement de variable passe par un déploiement complet** (build, tests de migration compris) : une coupure urgente prend le temps d'un déploiement. À constater : si Vercel permet de redéployer sans reconstruire.
7. **Pas de journal de connexion consultable.** On ne peut pas dire qui s'est connecté quand (la liste des appareils ne montre que les sessions encore ouvertes, avec leur dernière activité à une heure près), ni si une session volée a servi : l'étape « comprendre » reste pauvre.
8. **Le mot de passe de la base** : le changer demande une brève coupure de l'application en ligne, et la même identité sert à l'exécution et aux migrations. L'identité à droits réduits pour l'exécution (étape 12 de [`deployment.md`](deployment.md)) y répond en partie : une fois en place, seul le rôle de l'application est exposé à l'exécution, mais les variables du propriétaire restent dans l'environnement du serveur.
9. **Les remplacements dans les comptes tiers sont « à constater »** : Neon (réinitialisation du mot de passe, synchronisation de l'intégration avec Vercel), Resend, Sentry, SonarCloud, GitHub. Aucun écran n'a été consulté pour écrire ce guide ; un premier exercice réel (ou à blanc) du propriétaire devrait corriger les libellés.
10. **Peu d'alertes automatiques** : celles de GitHub (analyse des secrets du dépôt, alertes Dependabot), l'e-mail « nouvelle connexion » (#255), et les alertes de connexion que vous créez dans Sentry ([`deployment.md`](deployment.md), « Être alerté d'une connexion anormale »). Rien ne prévient d'une clé utilisée de façon anormale.
11. **La clé de signature des commits** et les comptes personnels du propriétaire ne sont pas gérés par le dépôt : leur plan de remplacement dépend de l'outil de gestion des mots de passe, non décrit ici.
