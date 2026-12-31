# Connexion

Ce que fait le code du ticket #10 : connexion par e-mail sans mot de passe, réservée aux adresses des membres (variables d'environnement), et session qui garde l'appareil connecté. Les écrans suivent [`design/mockups/connexion.html`](../design/mockups/connexion.html) et la section « Connexion » de [`design/README.md`](../design/README.md). La synchronisation, que la session ouvre, est décrite dans [sync.md](sync.md).

## Où se trouve quoi

| Chemin | Rôle |
|---|---|
| `src/server/auth/config.ts` | Configuration lue dans l'environnement à chaque requête : les membres (`AUTH_MEMBERS`), le secret, le transport des e-mails. |
| `src/server/auth/routes.ts` | Les trois routes : demande d'un e-mail, vérification du code ou du lien, déconnexion. |
| `src/server/auth/session.ts` | `requireSession`, le garde unique des routes de données, et le renouvellement du cookie. |
| `src/server/auth/tokens.ts` | Tirage et hachage des jetons et des codes. |
| `src/server/auth/store.ts` | Ce que la connexion garde dans Postgres. |
| `src/features/devices/` | L'écran « Appareils connectés » (`/appareils`), ouvert depuis la page Compte (#220). |
| `src/server/auth/devices.ts` | Les deux routes des appareils connectés : la liste, et la déconnexion à distance (#220). |
| `src/server/auth/device.ts` | Ce que le serveur retient d'un appareil connecté : navigateur et système, chacun dans une liste fermée. |
| `src/server/auth/cookies.ts` | Le cookie de session : attributs, lecture. |
| `src/server/auth/mail.ts` | L'e-mail du code, l'e-mail « nouvelle connexion » (#255), et leurs deux transports : Resend, ou un dossier local. |
| `src/app/api/auth/request`, `verify`, `logout`, `devices`, `devices/disconnect` | Les routes, qui ne font qu'appeler `routes.ts` et `devices.ts`. |
| `src/lib/auth/` | Protocole partagé avec le navigateur, et appels des routes depuis le navigateur. |
| `src/features/auth/` | Écran de connexion (`/connexion`). |
| `src/components/app-shell/sign-in-gate.tsx` | Le verrou de l'application : rien de la coque tant que l'appareil n'est pas ouvert (#116). |
| `src/components/app-shell/account-link.tsx` | Avatar « Compte de … ». |
| `src/lib/local-db/meta.ts` | Ce que l'appareil sait de la connexion : compte, déconnexion, session refusée (`readDeviceLock`, `refuseIfLocked`). |
| `src/db/migrations/0006_auth.sql` | Tables `auth_challenges`, `auth_sessions`, `auth_requests`. |
| `src/db/migrations/0013_auth_challenge_without_member.sql` | Un défi sans membre, pour une adresse sans compte (#114). |
| `src/db/migrations/0022_session_device.sql` | L'appareil d'une session (#220). |
| `src/db/migrations/0023_session_wipe.sql` | La marque « à vider » d'une session déconnectée à distance (#220). |

## Variables d'environnement

Aucune adresse, aucune clé, aucun secret dans le dépôt : tout vient de l'environnement. [`.env.example`](../.env.example) donne les noms avec des valeurs factices.

| Variable | Rôle | Obligatoire |
|---|---|---|
| `AUTH_MEMBERS` | Les membres : un objet JSON sur une ligne, adresse → prénom, par exemple `{"camille@example.test":"Camille","alex@example.test":"Alex"}` (#135). | Oui, au moins un membre. |
| `AUTH_ADMIN` | L'administrateur : le prénom d'un membre, tel qu'il est écrit dans `AUTH_MEMBERS`. Il reçoit aussi l'e-mail « nouvelle connexion » (#255). | Non : sans elle, seul le membre le reçoit. |
| `AUTH_SECRET` | Clé des hachages des codes, des adresses et des origines, et des comptes des membres. 32 caractères au moins. | En production. Ailleurs, tiré au démarrage s'il manque : à fixer dans `.env.local`, sinon chaque redémarrage change les comptes. |
| `AUTH_MAIL_TRANSPORT` | `resend` (par défaut en production) ou `capture` (par défaut ailleurs). | — |
| `AUTH_MAIL_OUTBOX` | Dossier où `capture` écrit les e-mails (par défaut `.mail-outbox`, non versionné). | — |
| `RESEND_API_KEY`, `AUTH_MAIL_FROM` | Clé de l'API de Resend et expéditeur. | Avec `resend`. |
| `APP_URL` | Adresse de l'application vers laquelle pointe le lien de l'e-mail, en `https` avec `resend`. En production hors de Vercel, elle dit aussi si l'application n'est servie que sur la machine elle-même, en `http` (#325). | En production et avec `resend`. |

**Les membres (#135).** `AUTH_MEMBERS` contient toute la famille : 50 adresses au plus (une borne de sécurité, pas une limite pour un foyer), un prénom de 1 à 60 caractères. Tous les membres ont les mêmes droits ; il n'y a ni rôle, ni invitation, ni compte en base. La configuration est refusée pour :

- une variable absente, vide, qui n'est pas du JSON, ou qui n'est pas un objet ;
- une adresse mal formée, un prénom qui n'est pas un texte, vide ou trop long ;
- deux clés qui sont la même adresse une fois normalisées (espaces, casse), y compris deux clés identiques, que `JSON.parse` garderait sans rien dire (`objectKeysOf` lit les clés dans le texte) ;
- plus de 50 entrées.

Un message désigne une entrée par sa position (« `AUTH_MEMBERS, entry 3: not an email address` »), jamais par son adresse, et ne recopie jamais le message de `JSON.parse`, qui cite un morceau du texte. En production, un refus fait échouer le déploiement, la version en ligne restant en place. Les anciennes variables `AUTH_MEMBER_<n>_EMAIL` et `_NAME` ne sont plus lues ; le build de production les nomme dans un avertissement (sans leur valeur) tant qu'elles existent.

**L'identité d'un compte** se calcule à partir de son adresse normalisée, en un seul endroit : `memberId(adresse, secret)` (`config.ts`), qui appelle `memberIdHash` (`tokens.ts`). C'est une empreinte de l'adresse **avec la clé `AUTH_SECRET`** (décision du client, #135) : HMAC-SHA-256 dans le contexte `member`, distinct du contexte `address` des défis (#114), si bien qu'une même adresse n'a jamais la même valeur aux deux endroits. Les 128 premiers bits forment un UUID de version 8 (RFC 9562), valide pour les colonnes qui portent un compte (`member_id`, `user_id`, `conflict_by`, `members.id`). Sans la clé, elle ne dit rien de l'adresse. C'est elle qui signe les sessions, les écritures et les conflits. Elle ne dépend ni de l'ordre de la table ni du prénom : changer un prénom garde le compte, et le nouveau prénom s'affiche partout à la synchro suivante. Changer l'adresse d'une personne lui donne un nouveau compte ; ses anciens conflits gardent son prénom (table `members`). Retirer une adresse refuse ses sessions à la requête suivante : son appareil se verrouille sans rien vider (#116), et son adresse est traitée comme une adresse sans compte. La remettre redonne le même compte, mais pas ses sessions : il faut un nouveau code (voir « Quand une session prend fin »).

Le garde lit les membres et la clé, sans le reste de la configuration (`readMembersOnly`). Une clé absente ou trop courte, ou une variable qui ne donne aucun membre (absente, illisible, aucune entrée valide), n'ouvre rien et ne refuse pas non plus les sessions une à une : le garde lève `AuthConfigError`, et la synchro répond `503`, qui ne verrouille aucun appareil. Une entrée fausse parmi d'autres ne retire que cette personne.

**Changer `AUTH_SECRET`** donne un nouveau compte à tout le monde, en plus d'invalider les codes en cours : chaque session est refusée une fois, chaque appareil se verrouille sans rien vider, accepte la même adresse, et envoie ensuite ses modifications en attente. Les conflits déjà enregistrés gardent le prénom de leur auteur (table `members`). Un test le prouve (`routes.pgtest.ts`, « a change of AUTH_SECRET »). En développement, une clé vide est tirée à chaque démarrage : chaque redémarrage fait alors ce changement ; il suffit de fixer `AUTH_SECRET` dans `.env.local` pour l'éviter.

**Passage aux comptes par adresse.** Avant #135, l'identité venait du numéro de la variable (`AUTH_MEMBER_1_…`). Au premier déploiement qui lit `AUTH_MEMBERS`, les sessions ouvertes sous l'ancienne identité sont refusées une fois : chaque appareil se verrouille sans rien vider, accepte la même adresse (il compare l'adresse du compte, pas son identifiant), et envoie ses modifications en attente sous la nouvelle identité. Elles ne sont ni refusées ni mises en conflit avec elles-mêmes : la règle de conflit compare les appareils, pas les comptes. Les conflits déjà enregistrés gardent le prénom de leur auteur, parce que `members` garde les lignes des anciens identifiants. Un test le prouve (`routes.pgtest.ts`, « the two accounts of before »).

**Rythme des demandes.** Les limites par adresse e-mail ne dépendent pas du nombre de membres. La limite par origine (20 demandes par heure depuis une même adresse réseau) vaut pour toute la famille connectée au même réseau, alors qu'une session dure 90 jours : elle reste telle quelle.

Une configuration incomplète ne plante pas un serveur en marche. Les routes de connexion répondent `503`, et le journal donne le nom des variables en cause, jamais leur valeur. En production, elle est refusée avant : par le build sur Vercel, au démarrage du serveur ailleurs (`src/server/startup-check.ts`, #325 ; voir [`deployment.md`](deployment.md), « Hors de Vercel »). Sur un build de production, `capture` n'est accepté que si `APP_URL` désigne la machine locale (`localhost`, hors de tout hébergeur) : c'est le cas des tests de bout en bout.

## Parcours

1. **Demande** (`POST /api/auth/request`, `{ email }`) : toute adresse valide reçoit la même réponse, `200 { challengeId, expiresAt, resendAfter }`, et l'écran dit « Si un compte existe pour <adresse>, un code à six chiffres vient de lui être envoyé. ». Derrière :
   - l'adresse d'un membre a un défi, et un e-mail qui porte un code à six chiffres et un lien, envoyé **après** la réponse ;
   - une adresse sans compte a un défi sans membre (`member_id` nul), dont le code et le lien sont tirés au hasard et jamais envoyés ; aucun e-mail ne part. Voir « Une réponse identique pour toute adresse » ci-dessous.
2. **Code** (`POST /api/auth/verify`, `{ challengeId, code }`) : un code juste ouvre une session. Un code faux répond `400 invalid_code` avec les essais restants. Un code expiré, déjà utilisé, à court d'essais, ou dont le membre a été retiré de l'environnement depuis l'e-mail répond `410 expired`. Un défi sans membre suit le même chemin : son code tiré au hasard n'est jamais le bon, et `consumeChallenge` ne donne jamais de membre pour lui.
3. **Lien** (`/connexion#jeton=…`) : la page lit le jeton dans le fragment, l'efface de l'adresse et l'envoie à `verify` (`{ token }`). Le fragment n'atteint jamais un serveur : le jeton n'apparaît dans aucun journal d'accès ni dans un `Referer`. Ouvrir le lien n'a d'effet qu'après exécution de la page, ce qui évite qu'un logiciel qui suit les liens d'un e-mail le consomme.
4. **Session** : cookie `__Host-courses_session`, valable 90 jours (voir « Le nom du cookie »). Chaque synchro réussie repousse l'échéance à 90 jours, en base et dans le navigateur (au plus une écriture par heure en base), sans jamais dépasser 6 mois après la connexion (#220).
5. **Déconnexion** (`POST /api/auth/logout`) : la session est révoquée sur le serveur, et le cookie effacé.

Sur iPhone, le lien s'ouvre dans Safari et non dans l'application installée, qui a ses propres cookies : le code est le chemin normal. Son champ déclare `autocomplete="one-time-code"`, et iOS propose le code reçu.

## Règles de sécurité

| Règle | Valeur | Où |
|---|---|---|
| Réponse à la demande | La même pour toute adresse valide : statut, corps, en-têtes. L'e-mail part après la réponse (`after()`) : sa durée ne dit rien de l'envoi | `request`, option `defer` |
| Adresse sans compte | Un défi sans membre, à code et lien aléatoires jamais envoyés ; mêmes essais, même expiration, même nettoyage ; jamais de session | `createChallenge`, `consumeChallenge` |
| Validité du code et du lien | 10 minutes. Un nouvel e-mail n'annule pas le précédent : sans quoi quiconque connaît l'adresse pourrait annuler, chaque minute, le code que son titulaire est en train de saisir | `CODE_VALIDITY_MINUTES`, `createChallenge` |
| Essais d'un code | 3, le bon compris ; l'essai est décompté avant la comparaison, en une seule requête | `CODE_ATTEMPTS`, `spendCodeAttempt` |
| Durée d'une session | 90 jours après la dernière synchro, et 6 mois calendaires au plus après la connexion, quelle que soit l'activité | `sessionEnd` |
| Session impossible à ouvrir (#253) | Si la base échoue pendant l'ouverture de la session, le code ou le lien reste utilisable ; l'essai du code, lui, reste décompté : il a sa propre transaction | `verify` |
| Usage unique | Le code et le lien d'un même e-mail se consomment ensemble, en une seule requête : deux vérifications simultanées n'ouvrent qu'une session | `consumeChallenge` |
| Rythme des demandes, par adresse et par origine | 1 par minute, 5 par heure, 10 par jour pour une même adresse demandée depuis une même origine | `DEFAULT_LIMITS` |
| Rythme des demandes, par adresse (#253) | Un maximum par heure et par jour, toutes origines confondues | `DEFAULT_LIMITS` |
| Rythme des demandes, par origine | 20 par heure, toutes adresses confondues | `DEFAULT_LIMITS` |
| Échecs de `verify`, par origine (#253) | Un maximum par heure, codes et liens confondus. Au-delà, `429` avant de regarder le code : aucun essai n'est dépensé, et un code reste utilisable depuis une autre origine | `DEFAULT_LIMITS`, `failureWait` |
| Stockage | Jeton du lien et jeton de session : SHA-256 (256 bits aléatoires). Code, adresse, adresse réseau et compte d'un membre : HMAC-SHA-256 avec `AUTH_SECRET`, chacun dans son propre contexte. Rien en clair, et aucune empreinte sans clé d'une adresse. | `tokens.ts` |
| Cookie | Préfixe `__Host-` : le navigateur ne l'accepte que de cet hôte, en HTTPS et pour tout le site (#254). `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` de 90 jours. `Secure` partout sauf en HTTP sur la machine locale. La configuration seule en décide, jamais la requête (#325) : voir « Le nom du cookie » | `isSecureContext` (`cookies.ts`) |
| Taille des entrées | 4 096 octets de body au plus pour `request` et `verify` : au-delà, `400 invalid_request` sans lire la suite. `logout` ne lit aucun body. La longueur est vérifiée avant toute regex : adresse, 254 caractères au plus ; code, 6 ; identifiant de défi, 36 ; jeton, 43. La regex d'une adresse s'exécute en temps linéaire | `MAX_BODY_BYTES`, `readSmallJson`, `src/lib/auth/protocol.ts` |
| Délais (#253) | Chaque requête SQL a 5 s au plus, attente d'un verrou comprise, et une route 60 s : au-delà, `503 unavailable`, ou l'arrêt de la fonction par l'hébergeur | `src/db/bounded.ts`, `maxDuration` des routes |
| Requête | Toutes les routes, synchro comprise, ne prennent que ce que l'application envoie (#254) : un `Origin` égal à l'hôte, sinon `403 forbidden_origin` (absent compris), et un body annoncé en `application/json`, sinon `415 invalid_request`. Un build de production en mode local (`APP_URL` en `http` sur la machine elle-même) ne sert que la machine elle-même : tout autre `Origin` y reçoit le même `403` (#325). Contrôlé avant de lire le body, et après le garde pour les routes qui en ont un. Jamais un `401` : un tel refus ne verrouille pas l'appareil et ne ferme pas la session | `refuseForeignRequest` (`src/server/http.ts`) |
| Objet de l'e-mail | Ne contient jamais le code, qui n'est que dans le corps (décision du foyer, #254) | `signInMessage` |
| Lien de l'e-mail | Construit sur `APP_URL`, obligatoire en production : jamais sur l'en-tête `Host` de la requête, sauf avec `capture` en développement | `readAppUrl` |
| Journaux | Ni adresse, ni code, ni jeton : les erreurs nomment des variables, des statuts HTTP ou le nom de l'erreur. Un envoi raté se journalise « Sign-in: … », ce qui ne dit rien d'autre que l'échec d'un envoi | `routes.ts`, `mail.ts` |

### Une réponse identique pour toute adresse

Décision du foyer (#114, qui remplace le point 10 de `design/README.md`) : la page de connexion ne doit pas permettre de tester si une adresse a un compte. Le serveur ne distingue donc pas une adresse sans compte :

- **la demande** : même statut, mêmes clés du corps, mêmes en-têtes, même travail en base (un tour de rythme, puis un défi) ;
- **le code** : un défi sans membre décompte ses essais et compare le code comme un autre ; son code n'est jamais le bon (c'est un jeton de 256 bits, pas six chiffres), donc il répond `400 invalid_code` avec les essais restants, puis `410 expired` ;
- **le rythme** : les mêmes limites et les mêmes `429`, comptés avant de regarder l'adresse ;
- **la durée** : l'e-mail part après la réponse, avec `after()` de Next.js. Une panne d'envoi n'est donc plus montrée à la page : elle est journalisée, et « Renvoyer un code » la rattrape. `after()` ne reprend pas un envoi raté, et s'arrête au `maxDuration` de la route ;
- **un membre retiré** de l'environnement depuis l'e-mail répond comme un code expiré, pas `not_allowed`.

`503 unavailable` ne reste que pour une base ou une configuration en panne, qui touchent toutes les adresses de la même façon. `not_allowed` reste dans le protocole pour un serveur de la version précédente, et l'écran le prend pour une panne.

**Ce qui reste distinguable, et pourquoi c'est acceptable.**

- **L'e-mail lui-même** : seule la personne qui lit la boîte de l'adresse le voit. Elle en est donc déjà titulaire, et n'apprend rien sur les autres adresses.
- **Une connexion réussie** : elle suppose d'avoir reçu le code, donc encore d'avoir accès à la boîte.

Pour qui se trompe d'adresse, l'écran du code rappelle l'adresse tapée et dit « Rien reçu ? Vérifiez l'adresse ci-dessus et vos courriers indésirables, ou changez d'adresse. ». « Changer d'adresse » revient au champ d'adresse en un geste, sans perdre ce qui était tapé.

La page de connexion est publique : ni la note sous le formulaire (« Application privée. Pas de mot de passe, pas d'inscription. »), ni aucun texte visible sans connexion (e-mail du code, description de l'application dans les balises `<meta>` et le manifest) ne dit qui utilise l'application ni combien d'adresses y ont accès.

L'origine d'une requête est l'adresse réseau que donne l'hébergeur dans `x-real-ip` (Vercel le pose lui-même, quoi qu'envoie le client). `x-forwarded-for` n'est pas lu : sa première entrée est au choix du client. D'une adresse IPv6, seul le réseau compte (ses 64 premiers bits, `clientOrigin`) : c'est ce qu'un fournisseur d'accès attribue à un client. Sans `x-real-ip`, toutes les requêtes comptent comme une seule origine. Derrière un autre hébergeur, il faudra vérifier qu'il pose cet en-tête et écrase celui du client.

Un code a six chiffres. Le nombre d'essais possibles est borné trois fois : par code, par le nombre de codes envoyés à une adresse, et par le nombre d'échecs d'une origine. Chaque code demandé envoie un e-mail à la personne concernée, qui le voit. Une adresse sans compte n'a aucun code à deviner.

Limite connue : quand le rythme d'une adresse e-mail est épuisé, son titulaire attend lui aussi avant de recevoir un code. Les sessions ouvertes, de 90 jours, ne sont pas touchées.

### L'e-mail « nouvelle connexion »

Quand un appareil ouvre une session, par le code ou par le lien, un e-mail part au membre concerné (#255). Si `AUTH_ADMIN` nomme un autre membre, l'administrateur en reçoit un aussi.

- **Deux messages séparés** : aucun des deux ne voit l'adresse de l'autre, et l'échec de l'un n'arrête pas l'autre. Si l'administrateur est celui qui se connecte, un seul message part.
- **Contenu** : le prénom, l'appareil (le nom que donne l'écran « Appareils connectés », `src/lib/auth/device-name.ts`), la date et l'heure de Paris, et où déconnecter un appareil. **Ni lien, ni code, ni adresse réseau.** Tous les mots sont dans une seule fonction, `newSignInMessage` (`mail.ts`). Le texte pour l'administrateur renvoie au membre : chacun ne déconnecte que ses propres appareils.
- **Quand** : une fois la session écrite, et après la réponse (`after`). Un code refusé, un code périmé ou une adresse sans compte n'envoient rien.
- **Un échec ne touche pas la connexion.** Il laisse dans les journaux de Vercel une phrase fixe et sa cause (`Resend answered 500`), sans adresse ni prénom. L'e-mail n'est pas renvoyé.

`AUTH_ADMIN` n'ouvre **aucun droit** dans l'application. Un prénom absent d'`AUTH_MEMBERS`, ou porté par plusieurs membres, fait échouer le déploiement (`production-env.ts`), sans être cité. À l'exécution, il ne bloque jamais la connexion : l'e-mail part alors au membre seul.

### Le nom du cookie

Le cookie s'appelle `__Host-courses_session` depuis #254, et `courses_session` en HTTP sur la machine locale, où le navigateur refuse ce préfixe (développement et tests de bout en bout).

Le nom et l'attribut `Secure` vont ensemble, et viennent de la configuration seule, jamais de l'adresse ni des en-têtes de la requête (#325) :

| Serveur | Cookie |
|---|---|
| Sur Vercel | `__Host-courses_session`, `Secure`, quelle que soit `APP_URL`. |
| Build de production hors de Vercel | `__Host-courses_session`, `Secure`, y compris si `APP_URL` manque ou est illisible. |
| Build de production hors de Vercel, `APP_URL` en `http` sur `localhost`, `127.0.0.1` ou `[::1]` | `courses_session`, sans `Secure`. |
| Développement (`pnpm dev`) | `courses_session`, sans `Secure`. |

Une session ouverte avant ce changement reste ouverte :

- le serveur lit encore l'ancien nom, **seulement en l'absence du nouveau** ;
- la synchro suivante donne le nouveau nom à la même session ;
- l'ancien cookie n'est pas effacé à ce moment-là, pour qu'un retour arrière vers la version précédente ne verrouille personne. Il n'est plus renouvelé et disparaît au plus tard 90 jours après la dernière synchro faite avec cette version. Une déconnexion ou une nouvelle connexion l'efface tout de suite.

**À retirer** 90 jours après la mise en production de #254 : la lecture de l'ancien nom (`readSessionToken`) et `clearedPreviousCookie`.

### Quand une session prend fin

Pas à pas pour le propriétaire (secret remplacé, membre retiré, appareil perdu) : [`incident.md`](incident.md).

| Cas | Ce qui se passe |
|---|---|
| 90 jours sans synchro, ou 6 mois après la connexion (#220) | La session est refusée. Le garde calcule les 6 mois à partir de la date de connexion, même si la ligne porte une échéance plus lointaine. |
| « Se déconnecter » | La session est révoquée, le cookie effacé. |
| Nouvelle connexion dans le même navigateur (#220) | `verify` révoque la session dont le navigateur envoie encore le cookie. Les autres appareils ne changent pas. |
| Personne retirée de `AUTH_MEMBERS` (#220) | Sa session est révoquée dès que son appareil se présente. Celles de ses appareils qui ne viennent pas le sont au renouvellement suivant de la session d'un autre membre, au plus une fois par heure et par appareil. Elles ne revivent pas si l'adresse est remise ; une adresse retirée puis remise avant tout passage garde ses sessions. |
| Déconnectée depuis un autre appareil (#220) | La session est révoquée, et **son appareil se vide** : c'est le seul cas. Voir « Déconnecter un appareil à distance ». |
| `AUTH_SECRET` changé | Comme une personne retirée, pour tout le monde. Remettre l'ancien secret ne rouvre pas les sessions déjà révoquées. |

Sauf déconnexion à distance, l'appareil se verrouille à sa synchro suivante, sans rien vider (« Se déconnecter » l'a vidé avant).

### Ce qui décrit un appareil

`auth_sessions` garde, pour qu'un membre reconnaisse ses appareils (#220) :

- le **navigateur** et le **système**, tirés de l'en-tête `User-Agent` par `describeDevice` et pris dans une liste fermée (`safari`, `chrome`… ; `iphone`, `windows`…). Tout le reste donne `unknown` ;
- si l'**application est installée** : l'appareil le dit par l'en-tête `X-Courses-Display`, à la connexion et à chaque synchro ;
- la **date de connexion** et la **dernière activité**, à une heure près.

Ni le texte du `User-Agent`, ni l'adresse IP ne sont gardés, en base ou dans un log. Ces valeurs sont écrites à la connexion, puis dans la requête qui renouvelle déjà la session : une synchro ordinaire ne fait aucune requête de plus. Une session ouverte avant #220 reçoit sa description à la synchro suivante. Sur iPad, Safari s'annonce souvent comme un Mac.

## Le garde

`requireSession(request)` lit le cookie, cherche le hachage du jeton parmi les sessions ni expirées ni révoquées, vérifie que le membre est toujours dans `AUTH_MEMBERS`, et renvoie `{ userId, displayName }`. Sinon il lève `UnauthenticatedError` (la route répond `401`). Une base injoignable n'est pas un refus : la route répond `503`.

L'identité `DEV_SESSION` ne subsiste que pour les tests automatisés : elle n'est acceptée que dans Vitest (`NODE_ENV=test` et `VITEST` ; un build Next.js force `production`, `next dev` force `development`), jamais chez l'hébergeur (`VERCEL_ENV`), **et** si le test la demande (`AUTH_TEST_IDENTITY=dev`). En développement, on se connecte comme en production, avec le transport `capture`. Les tests des routes de synchro passent l'identité voulue au garde (`createSyncRoutes(connect, guard)`).

## Sur l'appareil

- La page ne peut pas lire le cookie (`HttpOnly`). Ce qu'elle sait de la connexion est dans la table locale `meta` : `account` (adresse, prénom) et `signedInAt`, écrits après une vérification réussie, `signedOut` après une déconnexion, `sessionRefused` après un refus du serveur. C'est ce que lisent le verrou, l'avatar et l'écran de connexion, hors ligne compris.
- `/connexion` est un document statique, mis en cache par le service worker comme les écrans.

### L'application est verrouillée tant qu'on n'est pas connecté

Décision du foyer (#116) : on ne peut rien faire dans l'application sans être connecté. `readDeviceLock` (`src/lib/local-db/meta.ts`) dit, d'après `meta`, dans quel état est l'appareil :

| État | Quand | Ce qu'on voit |
|---|---|---|
| `open` | Connecté, et le serveur n'a pas refusé la session. **Hors ligne, serveur injoignable, délai dépassé, `503` : toujours `open`.** | Toute l'application, écritures comprises : la liste de courses reste utilisable en magasin sans réseau. |
| `neverSignedIn` | Aucun compte sur l'appareil. | `/connexion` seule. |
| `signedOut` | Déconnecté, et l'appareil vidé (voir plus bas). | `/connexion` seule. |
| `sessionRefused` | Le serveur a refusé la session (`401` de nos routes). | `/connexion` seule, en version « session expirée ». La base locale et la file restent, **cachées, rien n'est vidé** ; tout réapparaît et la file part après la reconnexion. |

**Ce qui verrouille.** Seul un refus explicite du serveur de l'application : une réponse `401` de `push` ou `pull` dont le corps porte le code d'erreur de `requireSession` (`{ "error": "unauthenticated" }`). Le moteur pose alors `sessionRefused` (`markSessionRefused`), par une simple écriture de `meta` qui ne crée aucune mutation. Tout le reste est une panne, qui ne verrouille jamais : pas de réseau, requête qui échoue, `503`, autre `5xx`, réponse illisible, et un `401` au corps inattendu (un proxy, le portail d'un réseau public, une page d'erreur d'hébergeur). Un refus qui répond à une requête partie avant une nouvelle connexion, avec l'ancien cookie, est ignoré : `markSessionRefused` compare `signedInAt` à celui du début de la synchro.

**Ce qui déverrouille.** Une vérification réussie, et rien d'autre : `storeAccount` écrit le compte et `signedInAt`, et efface `signedOut` et `sessionRefused`, dans une même transaction. La synchro part aussitôt, dans tous les onglets.

**Où vit le verrou.**

- Dans la coque, `SignInGate` (`src/components/app-shell/sign-in-gate.tsx`) ne rend rien tant que la base n'a pas répondu (et de nouveau à chaque fois que la coque se réaffiche : Next.js garde une page quittée, avec ce qu'elle a lu, par exemple au bouton Retour après une déconnexion), puis la coque si l'appareil est ouvert, sinon rien et une redirection vers `/connexion`. Le document statique est pré-rendu sans base locale : il ne contient aucun écran, et rien ne s'affiche avant la redirection. Le moteur de synchro et les lectures des écrans ne démarrent qu'à l'intérieur.
- Dans la base locale : toute transaction qui écrit commence par `refuseIfLocked`, sur une portée qui inclut `meta` (`write`, `resolveConflict`, `storeDeviceSetting`, `readDeviceId`, `seedLocalDb`, et `apply.ts` pour ce qui vient du serveur). Une écriture sur un appareil verrouillé lève `DeviceLockedError` et n'écrit rien.
- Le verrou suit `meta` en direct, dans tous les onglets et l'application installée : un refus reçu ou une déconnexion dans un onglet ferme les autres sans rechargement, et une reconnexion dans l'un rouvre les autres (la page de connexion repart vers `/`). La page de connexion ne repart que si elle a lu l'appareil verrouillé depuis qu'elle est affichée (`useOnDeviceOpened`) : Next.js garde cachée une page quittée, avec ce qu'elle a lu en dernier, et cette valeur peut dater d'avant la connexion. **Un formulaire non enregistré au moment où le verrou tombe est perdu** : l'écran est démonté. C'est accepté ; ce qui était enregistré reste sur l'appareil.
- Dans la mémoire de la page (`src/lib/local-db/shared-reads.ts`, #238) : ce que les écrans ont lu est gardé pour s'afficher sans attendre. L'onglet qui verrouille l'appareil (`purgeDevice`, `purgeDisconnectedDevice`, `markSessionRefused`) le vide aussitôt la transaction finie, et une lecture commencée avant n'y entre plus. Les autres onglets le vident quand leur lecture en direct voit le verrou, comme pour `SignInGate`. Ensuite, chaque lecture vérifie le verrou dans sa propre transaction et ne donne rien sur un appareil verrouillé. Seul reste ce que la page de connexion affiche : le compte, le verrou et le nombre de modifications en attente (et l'identifiant de l'appareil, pour Sentry).

Le verrou est **côté appareil** : il empêche d'utiliser l'application, il ne chiffre pas la base locale. Quelqu'un qui a l'appareil en main et les outils du navigateur peut lire IndexedDB. Le serveur, lui, ne répond à rien sans session (`requireSession`).

**L'adresse reste celle du compte.** Après un refus, la page de connexion demande un code pour l'adresse du compte, sans champ ni « Changer d'adresse ». Les modifications en attente sont celles de ce membre : elles ne doivent pas partir sous le nom de l'autre, ce qui arriverait si l'autre se connectait sur l'appareil. Pour changer de compte, on se déconnecte, avec l'avertissement sur les modifications qui seraient perdues. Un code ou un lien de l'autre compte (un e-mail ouvert dans ce navigateur, une saisie commencée avant le refus) est refusé sur tout appareil qui a un compte : `verify` reçoit l'adresse de ce compte (`account`), et répond `409 other_account` sans ouvrir de session ni changer celle de l'appareil (« Ce code est celui d'un autre compte »). L'appareil refait ce contrôle sur la réponse avant d'enregistrer quoi que ce soit.

**Un appareil jamais connecté** ne garde que les catégories de départ, identiques à celles du serveur (migration `0002`) et que la déconnexion laisse aussi. Il ne charge plus de données de démonstration, en développement non plus : elles viennent du serveur (`pnpm db:seed`) par la synchro, après connexion.

**Appareils restés sur la version précédente.** Un appareil jamais connecté qui avait déjà écrit en local se verrouille à la mise à jour : ses données restent cachées. À sa première connexion, sa file part sous le compte qui se connecte, comme avant ; ses lignes jamais mises en file ne sont que les catégories de départ, déjà sur le serveur. Un appareil connecté et à jour ne voit pas de différence, sauf les bandeaux « Connexion requise » et « Reconnexion requise », retirés : l'application les remplace par la page de connexion.

### Se déconnecter efface l'appareil

Décision du foyer (#63). « Se déconnecter » (avatar, puis `/connexion`) :

1. **envoie d'abord les modifications en attente**, en attendant la synchro au plus 10 secondes (`SIGN_OUT_SYNC_TIMEOUT`) ;
2. s'il en reste (hors ligne, serveur injoignable, session déjà expirée), **demande confirmation** en disant combien seront perdues ; « Annuler » ne touche à rien ;
3. **vide l'appareil** (`purgeDevice`, `src/lib/local-db/purge.ts`), même si le serveur ne répond pas : toutes les tables, la file, le curseur, l'identifiant de l'appareil, les prénoms des membres, les réglages de l'appareil (« Masquer les articles pris », dernier magasin choisi) et le compte, donc l'adresse préremplie. Seules restent les catégories de départ, comme sur un appareil neuf. Les fichiers mis en cache par le service worker restent : ils ne contiennent aucune donnée ;
4. **révoque la session** sur le serveur, qui efface aussi le cookie. Sans réponse, l'écran de connexion redemande à chaque ouverture et au retour du réseau (`revocationPending`).

Ensuite l'appareil n'affiche que l'écran de connexion : la coque y renvoie tant que l'appareil est déconnecté, dans tous les onglets. À la connexion suivante, quelle que soit la personne, tout revient du serveur, avec un nouvel identifiant d'appareil.

**Courses entre la purge et le reste.** La purge est une seule transaction IndexedDB sur toutes les tables, qui laisse dans `meta` la marque `signedOut`. Toute autre transaction qui écrit commence par `refuseIfSignedOut` sur la même table `meta` : un geste (`write`), la réponse d'un envoi ou d'une lecture (`apply.ts`), la création de l'identifiant de l'appareil, un réglage de l'appareil (`storeDeviceSetting`). IndexedDB exécute l'une après l'autre les transactions qui touchent les mêmes tables, dans tous les onglets et l'application installée : chacune passe avant la purge, qui l'efface, ou après, et n'écrit rien. Une réponse du serveur arrivée après la purge est donc jetée, et un formulaire resté ouvert dans un autre onglet n'enregistre rien. Le moteur ne contacte plus le serveur tant que la marque est là, même si le cookie ouvre encore la session.

La base est vidée plutôt que supprimée : supprimer attend que les autres onglets ferment leur connexion, et un onglet qui écrit entre-temps la recréerait, sans la marque.

**Limites connues.**

- Si le serveur n'a pas pu révoquer la session, le cookie reste valable sur l'appareil jusqu'à ce qu'il réponde, ou jusqu'à la connexion suivante qui le remplace ; l'application ne s'en sert pas. L'écran de connexion ne redemande pas pendant qu'on se reconnecte : le cookie de la nouvelle session partirait avec la demande.
- Sur iPhone, Safari et l'application installée ont chacun leur propre stockage : se déconnecter dans l'un n'efface pas l'autre.
- Un envoi déjà parti quand la purge a lieu arrive au serveur ; seule sa réponse est jetée.
- Une modification faite dans un autre onglet pendant les quelques secondes de la confirmation est effacée sans être comptée.
- Le navigateur peut garder l'adresse dans ses suggestions de formulaire : cela ne dépend pas de l'application.

### Déconnecter un appareil à distance

Décision du foyer (#220) : un membre peut déconnecter un de ses appareils depuis un autre, et cet appareil se vide.

**Les routes**, en `POST`, passent par `requireSession` avant de lire quoi que ce soit, puis contrôlent la requête (`refuseForeignRequest`) :

| Route | Réponse |
|---|---|
| `/api/auth/devices` | `{ devices }` : les sessions ouvertes du membre, celle de la demande d'abord. Chacune a l'identifiant de sa ligne, son navigateur, son système, si l'application est installée, la date de connexion et la dernière activité. Ni adresse, ni jeton, ni empreinte. |
| `/api/auth/devices/disconnect` | `{ id }` ou `{ others: true }` → `{ disconnected }` : les identifiants des sessions réellement déconnectées. Jamais celle de la demande, ni celle d'un autre membre : un tel identifiant reçoit la même réponse qu'un identifiant inconnu, une liste vide. |

**L'écran** (`/appareils`, d'après `design/mockups/appareils.html`) s'ouvre depuis la page Compte. La liste vient du serveur à chaque ouverture, au retour du réseau et au retour au premier plan. Elle n'est jamais gardée sur l'appareil : hors ligne, l'écran le dit et n'en montre pas de copie. Une déconnexion n'est jamais mise en attente : si le serveur ne répond pas, un bandeau le dit et l'appareil reste dans la liste. Une session refusée sur ces routes ne verrouille ni ne vide rien elle-même : l'écran demande une synchro, qui s'en charge.

**Le signal.** `disconnectSessions` révoque la session et pose `wipe_requested`, en une seule requête. C'est le seul endroit qui pose cette marque, et la base la refuse sur une session non révoquée. À sa synchro suivante, l'appareil reçoit `401 { "error": "unauthenticated", "wipe": true }`. Toute autre session refusée reçoit `401` sans `wipe`. Un appareil de la version précédente ne lit pas `wipe` : il se verrouille.

**Sur l'appareil**, seule la synchro vide, avec `purgeDisconnectedDevice`. Une seule transaction, sur toutes les tables :

1. `refuseIfLocked` : un appareil déjà verrouillé garde ce qu'il a ;
2. `signedInAt` est comparé à celui du début de la synchro : une réponse tardive ne vide pas un appareil reconnecté depuis ;
3. les modifications en attente sont comptées ;
4. tout est vidé, et la marque `signedOut` porte leur nombre (`lostChanges`).

Si la page se ferme au milieu, IndexedDB annule tout : l'appareil est intact, et le serveur redonne le signal à la synchro suivante. Si elle se ferme juste après, l'appareil est vide et l'écran de connexion dit pourquoi à la prochaine ouverture. L'écran fait ensuite effacer le cookie par `logout`, comme après « Se déconnecter ».

Ne vident **jamais** : une session inconnue, expirée ou remplacée, un secret changé, une personne retirée, un `503`, un `401` au corps inattendu, un `wipe` qui n'est pas exactement `true`. Chaque cas a son test (`routes.pgtest.ts`, « disconnecting a device from another one » ; `engine.test.ts`, « a device disconnected from another one »).

**Limites connues.**

- Un appareil gardé hors ligne n'est jamais vidé.
- Le serveur garde la marque jusqu'à l'échéance qu'avait la session, plus un jour, puis l'oublie quand quelqu'un demande un code. Le cookie, lui, expire 90 jours après la dernière synchro. Passé l'un ou l'autre, l'appareil se verrouille sans se vider.
- Un appareil qui tourne encore sur une version de l'application antérieure à cette règle quand il reçoit le signal se verrouille sans se vider, car il ne lit pas `wipe`. Verrouillé, il ne synchronise plus : il ne se videra pas non plus une fois l'application à jour.
- Les modifications en attente d'un appareil vidé sont perdues : c'est voulu.
- Se reconnecter avec un code avant la première synchro annule le vidage.
- Quelqu'un qui tient un appareil ouvert peut déconnecter, donc vider, les autres appareils du membre.

## En développement et en test

- `pnpm dev` : remplir `.env.local` d'après `.env.example`. Les e-mails sont écrits dans `.mail-outbox/`, un fichier JSON par e-mail ; le code et le lien sont dans `text`. Rien n'est envoyé.
- `pnpm test` et `pnpm test:db` n'envoient rien non plus : les routes reçoivent un transport en mémoire. `src/server/auth/routes.pgtest.ts` couvre chaque règle du tableau ci-dessus.
- `pnpm test:e2e` démarre le build avec quatre membres factices dans `AUTH_MEMBERS`, un `AUTH_SECRET` tiré pour l'occasion et partagé avec les processus des tests, le transport `capture` dans `.mail-outbox/e2e` (`e2e/auth-env.ts`), et `APP_URL` sur la machine locale. Chaque navigateur a trois projets Playwright (`playwright.config.ts`) :
  - `<navigateur>-device` enregistre un appareil connecté (`e2e/device.setup.ts`) : le compte du membre dans `meta`, rien d'autre ;
  - `<navigateur>` part de cet appareil pour tous les tests, synchro coupée comme sans réseau (`e2e/fixtures.ts`, qui remplace `@playwright/test` dans les imports). Pas de session, rien de partagé sur le serveur entre les tests, et un appareil qui reste utilisable. **Un nouveau fichier de test importe `test` et `expect` de `./fixtures`** : sinon la première synchro reçoit `401` et l'appareil se verrouille ;
  - `<navigateur>-sign-in` exécute `e2e/auth.spec.ts`, `e2e/lock.spec.ts` et `e2e/two-devices.spec.ts` (liste `SIGN_IN_SPECS`, `e2e/auth-env.ts`), qui se connectent pour de vrai et lisent le code dans `.mail-outbox/e2e`, un test à la fois (`workers: 1`). Chaque test commence par oublier les demandes précédentes (`resetSignIn`) : à tout moment ne comptent que celles du test en cours dans chaque navigateur, au plus une par adresse (un test qui redemande pour la même adresse oublie d'abord les demandes) et quatre par origine (deux par test au plus, celui des deux téléphones ; les deux navigateurs sont une seule origine, faute de `x-real-ip`), loin des limites, relances comprises. Ces tests ont besoin de `DATABASE_URL` (base migrée) ; les autres non.
- **Un test e2e tourne sur les deux navigateurs, sauf s'il est marqué `onlyOn("webkit", "<raison>")` ou `onlyOn("chromium", "<raison>")`** à côté de son titre (`e2e/one-browser.ts`, ticket #312). Restent sur les deux : un parcours complet par domaine, et tout ce qui touche au service worker, au toucher ou à une mise en page propre à chaque format. Un parcours secondaire dont la règle est testée plus bas passe sur WebKit seul, celui des iPhone ; une réponse du serveur, sur Chromium seul. L'autre navigateur n'a pas le test du tout : il n'est pas compté « skipped ». Pas de `test.skip` pour choisir un navigateur.
  - La liste se lit avec `pnpm exec playwright test --list --grep @only-webkit` (ou `@only-chromium`), ou en cherchant `onlyOn` dans `e2e/`.
  - `scripts/e2e-browsers.test.mjs`, joué par `pnpm test`, échoue si un test écrit dans `e2e/` ne tourne sur aucun navigateur, ou sur d'autres que ceux que dit sa marque.
- L'API de Resend n'est appelée par aucun test : son transport est testé avec un `fetch` simulé.
