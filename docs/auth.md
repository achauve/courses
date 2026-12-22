# Connexion

Ce que fait le code du ticket #10 : connexion par e-mail sans mot de passe, réservée aux deux adresses du foyer, et session qui garde l'appareil connecté. Les écrans suivent [`design/mockups/connexion.html`](../design/mockups/connexion.html) et la section « Connexion » de [`design/README.md`](../design/README.md). La synchronisation, que la session ouvre, est décrite dans [sync.md](sync.md).

## Où se trouve quoi

| Chemin | Rôle |
|---|---|
| `src/server/auth/config.ts` | Configuration lue dans l'environnement à chaque requête : les deux membres, le secret, le transport des e-mails. |
| `src/server/auth/routes.ts` | Les trois routes : demande d'un e-mail, vérification du code ou du lien, déconnexion. |
| `src/server/auth/session.ts` | `requireSession`, le garde unique des routes de données, et le renouvellement du cookie. |
| `src/server/auth/tokens.ts` | Tirage et hachage des jetons et des codes. |
| `src/server/auth/store.ts` | Ce que la connexion garde dans Postgres. |
| `src/server/auth/cookies.ts` | Le cookie de session : attributs, lecture. |
| `src/server/auth/mail.ts` | L'e-mail de connexion, et ses deux transports : Resend, ou un dossier local. |
| `src/app/api/auth/request`, `verify`, `logout` | Les routes, qui ne font qu'appeler `routes.ts`. |
| `src/lib/auth/` | Protocole partagé avec le navigateur, et appels des routes depuis le navigateur. |
| `src/features/auth/` | Écran de connexion (`/connexion`). |
| `src/components/app-shell/account-link.tsx`, `sign-in-banner.tsx` | Avatar « Compte de … » et bandeau « Connexion requise » / « Reconnexion requise ». |
| `src/db/migrations/0006_auth.sql` | Tables `auth_challenges`, `auth_sessions`, `auth_requests`. |

## Variables d'environnement

Aucune adresse, aucune clé, aucun secret dans le dépôt : tout vient de l'environnement. [`.env.example`](../.env.example) donne les noms avec des valeurs factices.

| Variable | Rôle | Obligatoire |
|---|---|---|
| `AUTH_MEMBER_1_EMAIL`, `AUTH_MEMBER_1_NAME` | Adresse et prénom du premier membre. | Au moins un membre. |
| `AUTH_MEMBER_2_EMAIL`, `AUTH_MEMBER_2_NAME` | Adresse et prénom du second. | — |
| `AUTH_SECRET` | Clé des hachages des codes, des adresses et des origines. 32 caractères au moins. | En production. Ailleurs, tiré au démarrage s'il manque. |
| `AUTH_MAIL_TRANSPORT` | `resend` (par défaut en production) ou `capture` (par défaut ailleurs). | — |
| `AUTH_MAIL_OUTBOX` | Dossier où `capture` écrit les e-mails (par défaut `.mail-outbox`, non versionné). | — |
| `RESEND_API_KEY`, `AUTH_MAIL_FROM` | Clé de l'API de Resend et expéditeur. | Avec `resend`. |
| `APP_URL` | Adresse de l'application vers laquelle pointe le lien de l'e-mail, en `https` avec `resend`. | En production et avec `resend`. |

Le numéro du membre est l'identité du compte (`memberId("1")`) : c'est lui qui signe les écritures et les conflits. Changer l'adresse d'un numéro garde son historique ; échanger deux numéros échange les comptes. Retirer une adresse de l'environnement ferme ses sessions à la requête suivante.

Une configuration incomplète ne plante pas le serveur. Les routes de connexion répondent `503`, et le journal donne le nom des variables en cause, jamais leur valeur. Sur un build de production, `capture` n'est accepté que si `APP_URL` désigne la machine locale (`localhost`, hors de tout hébergeur) : c'est le cas des tests de bout en bout.

## Parcours

1. **Demande** (`POST /api/auth/request`, `{ email }`) :
   - une adresse du foyer reçoit un e-mail qui porte un code à six chiffres et un lien ; la route répond `{ challengeId, expiresAt, resendAfter }` ;
   - une autre adresse reçoit `403 not_allowed` (« Cette adresse n'est pas autorisée »), sans e-mail et sans rien créer.
2. **Code** (`POST /api/auth/verify`, `{ challengeId, code }`) : un code juste ouvre une session. Un code faux répond `400 invalid_code` avec les essais restants. Un code expiré, déjà utilisé ou à court d'essais répond `410 expired`.
3. **Lien** (`/connexion#jeton=…`) : la page lit le jeton dans le fragment, l'efface de l'adresse et l'envoie à `verify` (`{ token }`). Le fragment n'atteint jamais un serveur : le jeton n'apparaît dans aucun journal d'accès ni dans un `Referer`. Ouvrir le lien n'a d'effet qu'après exécution de la page, ce qui évite qu'un logiciel qui suit les liens d'un e-mail le consomme.
4. **Session** : cookie `courses_session`, valable 90 jours. Chaque synchro réussie repousse l'échéance à 90 jours, en base et dans le navigateur (au plus une écriture par heure en base).
5. **Déconnexion** (`POST /api/auth/logout`) : la session est révoquée sur le serveur, et le cookie effacé.

Sur iPhone, le lien s'ouvre dans Safari et non dans l'application installée, qui a ses propres cookies : le code est le chemin normal. Son champ déclare `autocomplete="one-time-code"`, et iOS propose le code reçu.

## Règles de sécurité

| Règle | Valeur | Où |
|---|---|---|
| Validité du code et du lien | 10 minutes. Un nouvel e-mail n'annule pas le précédent : sans quoi quiconque connaît l'adresse pourrait annuler, chaque minute, le code que son titulaire est en train de saisir | `CODE_VALIDITY_MINUTES`, `createChallenge` |
| Essais d'un code | 3, le bon compris ; l'essai est décompté avant la comparaison, en une seule requête | `CODE_ATTEMPTS`, `spendCodeAttempt` |
| Usage unique | Le code et le lien d'un même e-mail se consomment ensemble, en une seule requête : deux vérifications simultanées n'ouvrent qu'une session | `consumeChallenge` |
| Rythme des demandes, par adresse | 1 par minute, 5 par heure, 10 par jour | `DEFAULT_LIMITS` |
| Rythme des demandes, par origine | 20 par heure, toutes adresses confondues | `DEFAULT_LIMITS` |
| Stockage | Jeton du lien et jeton de session : SHA-256 (256 bits aléatoires). Code, adresse et adresse réseau : HMAC-SHA-256 avec `AUTH_SECRET`. Rien en clair. | `tokens.ts` |
| Cookie | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` de 90 jours. `Secure` partout sauf en HTTP sur la machine locale, et toujours chez l'hébergeur (`VERCEL_ENV`) | `cookies.ts` |
| Origine | Les trois routes refusent une requête venue d'un autre site (`Origin` contre l'hôte) | `isSameOrigin` |
| Lien de l'e-mail | Construit sur `APP_URL`, obligatoire en production : jamais sur l'en-tête `Host` de la requête, sauf avec `capture` en développement | `readAppUrl` |
| Journaux | Ni adresse, ni code, ni jeton : les erreurs nomment des variables ou des statuts HTTP | `routes.ts`, `mail.ts` |

Le refus d'une adresse est dit clairement, « Cette adresse n'est pas autorisée. », et rien de plus : le foyer l'a préféré à un message neutre (`design/README.md`, point 10). La page de connexion est publique : ni ce message, ni la note sous le formulaire (« Application privée. Pas de mot de passe, pas d'inscription. »), ni aucun texte visible sans connexion (e-mail du code, description de l'application dans les balises `<meta>` et le manifest) ne dit qui utilise l'application ni combien d'adresses y ont accès (#114). Le refus permet tout de même de tester si une adresse est autorisée. En compensation, **rien d'autre ne distingue une adresse refusée** : le rythme est compté de la même façon, avant de regarder l'adresse, et une adresse refusée attend comme une autre. L'origine d'une requête est l'adresse réseau que donne l'hébergeur dans `x-real-ip` (Vercel le pose lui-même, quoi qu'envoie le client). `x-forwarded-for` n'est pas lu : sa première entrée est au choix du client. Sans `x-real-ip`, toutes les requêtes comptent comme une seule origine. Derrière un autre hébergeur, il faudra vérifier qu'il pose cet en-tête et écrase celui du client.

Un code a six chiffres. Avec 3 essais par e-mail et 10 e-mails par jour et par adresse, quelqu'un qui connaît une adresse du foyer a 30 essais par jour sur un million de codes : environ 1 chance sur 400 en trois mois d'attaque continue. Chaque essai envoie un e-mail à la personne visée, qui voit l'attaque.

Limite connue : en épuisant le rythme d'une adresse (10 demandes), quelqu'un qui la connaît peut empêcher son titulaire de recevoir un code pendant un jour, sans pouvoir se connecter à sa place. Les sessions ouvertes, de 90 jours, ne sont pas touchées.

## Le garde

`requireSession(request)` lit le cookie, cherche le hachage du jeton parmi les sessions ni expirées ni révoquées, vérifie que le membre est toujours dans l'environnement, et renvoie `{ userId, displayName }`. Sinon il lève `UnauthenticatedError` (la route répond `401`). Une base injoignable n'est pas un refus : la route répond `503`.

L'identité `DEV_SESSION` ne subsiste que pour les tests automatisés : elle n'est acceptée que dans Vitest (`NODE_ENV=test` et `VITEST` ; un build Next.js force `production`, `next dev` force `development`), jamais chez l'hébergeur (`VERCEL_ENV`), **et** si le test la demande (`AUTH_TEST_IDENTITY=dev`). En développement, on se connecte comme en production, avec le transport `capture`. Les tests des routes de synchro passent l'identité voulue au garde (`createSyncRoutes(connect, guard)`).

## Sur l'appareil

- La page ne peut pas lire le cookie (`HttpOnly`). Ce qu'elle sait de la connexion est dans la table locale `meta` (`account` : adresse, prénom), écrite après une vérification réussie. C'est ce que lisent l'avatar, le bandeau et l'écran de connexion, hors ligne compris.
- Jamais connecté, ou session expirée ou refusée par le serveur : l'application reste ouverte et modifiable. La synchro passe à l'état « reconnexion requise », **la base locale et la file sont conservées**, pour que rien ne soit perdu après 90 jours sans synchro. Un bandeau dit ce qu'il advient des modifications et mène à `/connexion` ; l'indicateur y mène aussi. Ce n'est pas une déconnexion.
- Connecté : l'application synchronise aussitôt, ce qui envoie la file en attente.
- `/connexion` est un document statique, mis en cache par le service worker comme les écrans.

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

## En développement et en test

- `pnpm dev` : remplir `.env.local` d'après `.env.example`. Les e-mails sont écrits dans `.mail-outbox/`, un fichier JSON par e-mail ; le code est dans `subject`, le lien dans `text`. Rien n'est envoyé.
- `pnpm test` et `pnpm test:db` n'envoient rien non plus : les routes reçoivent un transport en mémoire. `src/server/auth/routes.pgtest.ts` couvre chaque règle du tableau ci-dessus.
- `pnpm test:e2e` démarre le build avec deux membres factices, le transport `capture` dans `.mail-outbox/e2e` (`e2e/auth-env.ts`), `APP_URL` sur la machine locale et un `AUTH_SECRET` tiré pour l'occasion. Les tests de `e2e/auth.spec.ts` lisent le code dans ce dossier, et ont besoin de `DATABASE_URL` (base migrée). Chaque navigateur se connecte avec son propre membre.
- L'API de Resend n'est appelée par aucun test : son transport est testé avec un `fetch` simulé.
