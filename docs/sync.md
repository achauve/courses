# Synchronisation

Ce que fait le code du ticket #18, d'après l'[ADR 0001](adr/0001-offline-sync.md) (§ 6.1 à § 6.3). Le modèle de données et la base locale sont décrits dans [data-model.md](data-model.md).

## Où se trouve quoi

| Chemin | Rôle |
|---|---|
| `src/lib/sync/protocol.ts` | Ce que portent `push` et `pull` : schémas Zod, version de schéma, chemins. Partagé client/serveur. |
| `src/lib/sync/engine.ts` | Moteur de synchro de l'appareil : envoi de la file, lecture des changements, déclencheurs, état. |
| `src/lib/sync/apply.ts` | Entrée des réponses du serveur dans la base locale, et rejeu des mutations en attente. |
| `src/lib/sync/hooks.tsx`, `instance.ts` | Moteur de l'application, démarré par la coque (`SyncStarter`). |
| `src/lib/sync-status.ts` | `useSyncState()` : ce que la coque affiche. |
| `src/lib/local-db/meta.ts` | Identifiant de l'appareil, curseur de lecture et position d'une relecture depuis le début (table locale `meta`). |
| `src/lib/local-db/conflicts.ts` | Conflits à trier : compteur et liste. |
| `src/lib/local-db/resolve.ts` | Trier un conflit : les choix possibles et l'écriture de chacun. |
| `src/app/api/sync/push`, `pull` | Les deux routes. Elles ne font qu'appeler `src/server/sync/http.ts`. |
| `src/server/auth/session.ts` | `requireSession` : le garde unique des routes (voir [auth.md](auth.md)). |
| `src/server/sync/push.ts` | Application d'un push et **règle de conflit**. |
| `src/server/sync/moves.ts` | Un plat déplacé dans un autre repas : ce que l'autre appareil fait pendant ce temps sur ses articles le suit. |
| `src/server/sync/journal.ts` | Journal des écritures (`sync_journal`). |
| `src/server/sync/pull.ts` | Lecture des changements au-dessus d'un curseur. |
| `src/db/migrations/0003_sync_journal.sql` | Table du journal. |

## Accès : `requireSession`

Toute requête passe par `requireSession(request)` **avant** que le corps soit lu ou qu'une connexion à la base soit ouverte. Le garde demande une session ouverte par la connexion (#10, décrite dans [auth.md](auth.md)) : sans elle, les deux routes répondent `401`, en développement comme en production. L'identité de développement `DEV_SESSION` n'est plus acceptée que par les tests automatisés qui la demandent.

L'auteur d'une écriture est toujours celui de la session, jamais une valeur envoyée par le client. Chaque synchro réussie renouvelle la session pour 90 jours (en-tête `Set-Cookie` de la réponse), dans la limite de 6 mois après la connexion ([auth.md](auth.md)).

Quand le serveur refuse la session (`401` et `{ "error": "unauthenticated" }`), l'appareil se verrouille : seule la page de connexion s'affiche, la base locale et la file restent, et la file part après la reconnexion. Un `401` au corps inattendu, un `503` ou une panne réseau ne verrouillent jamais : l'application reste utilisable et les modifications attendent sur l'appareil. Voir [auth.md](auth.md), « L'application est verrouillée tant qu'on n'est pas connecté ».

Les routes vérifient ensuite que la requête vient de l'application : `Origin` égal à l'hôte (sinon `403`) et body annoncé en `application/json` (sinon `415`), voir [auth.md](auth.md). Pour l'appareil, un tel refus est une erreur du serveur : il ne se verrouille pas et garde sa file. Leurs réponses portent `Cache-Control: no-store`. Le service worker ne les intercepte pas.

## Protocole

Deux routes `POST`, en JSON. Chaque requête porte `schemaVersion` (`SYNC_SCHEMA_VERSION`).

**`POST /api/sync/push`**

```jsonc
// requête
{ "schemaVersion": 3, "deviceId": "…", "mutations": [ /* dans l'ordre de la file, 200 au plus */ ] }
// réponse
{
  "results": [{ "id": "…", "status": "applied" | "conflict" | "rejected", "conflict": { "kind": "edit" | "delete", "table": "…", "rowId": "…" }, "reason": "…" }],
  "rows": { "dishes": [ /* état actuel des lignes visées ou écrites */ ] },
  "missing": [{ "table": "…", "id": "…" }]
}
```

Une mutation envoyée est une entrée de la file sans `seq` ni `batchId` : `id`, `table`, `rowId`, `type`, `fields`, `baseVersion`, `knownVersion`, `actedAt`, et `movedTo` pour un plat déplacé (#180, voir « Un plat déplacé pendant qu'on coche ses articles »).

Les trois statuts veulent dire « traitée » : l'appareil retire la mutation de sa file dans tous les cas. `rows` donne l'état du serveur pour les lignes concernées (y compris la copie créée par un conflit), `missing` les lignes visées que le serveur n'a pas (création rejetée) : l'appareil les retire.

**`POST /api/sync/pull`**

```jsonc
// requête
{ "schemaVersion": 3, "cursor": 344 }
// réponse
{
  "rows": { "dishes": [ … ] }, "cursor": 352, "hasMore": false,
  "members": [{ "id": "…", "displayName": "Camille" }]
}
```

Les lignes dont `serverVersion` dépasse le curseur, suppressions comprises, par pages de 500 dans l'ordre des versions, toutes tables confondues. L'appareil redemande tant que `hasMore` est vrai.

`members` donne le prénom de chaque personne que le serveur a vue synchroniser. Chaque pull enregistre celui de la session qui le fait (table `members`, migration `0004`). L'appareil les garde dans sa table `meta` et ne les oublie jamais : c'est ce qui remplace l'identifiant `conflictBy` par un prénom dans une mention de conflit.

**Réponses d'erreur** (`{ "error": "…" }`) :

| Code HTTP | `error` | Effet sur l'appareil |
|---|---|---|
| 401 | `unauthenticated` | L'appareil se verrouille (`sessionRefused`). File conservée. Avec `"wipe": true` en plus, il se vide : son membre l'a déconnecté depuis un autre appareil ([auth.md](auth.md)). Un `401` sans ce code est traité comme une panne. |
| 426 | `client_too_old` | État « erreur », motif `outdated` (« Mise à jour requise »). File conservée, renvoyée telle quelle après la mise à jour. L'application cherche aussitôt une nouvelle version, et un encart avec « Mettre à jour » reste affiché jusqu'à une synchro réussie. |
| 400 | `invalid_request` | État « erreur ». |
| 403 | `forbidden_origin` | État « erreur ». |
| 429 | `too_many_requests` | État « erreur ». File conservée, même lot. L'appareil réessaie seul après `retryAfter` secondes (aussi dans `Retry-After`), une minute au plus, seulement si la page est visible ; cachée, elle attend le retour au premier plan. Un `429` sans ce code est traité comme une panne. |
| 413 | `too_large` | État « erreur ». File conservée ; le lot suivant est deux fois plus petit (voir « Un cycle »). |
| 500 | `unavailable` | Comme `413`, et de même pour un `504` de l'hébergeur (fonction arrêtée au bout de son temps). |
| 503 | `unavailable` | État « erreur ». Nouvel essai au déclencheur suivant, avec le même lot. |

La version est lue avant le reste de la requête : un client trop ancien peut envoyer une forme que le serveur ne comprend plus, il reçoit quand même `426`. Pour refuser les anciens clients, augmenter `SYNC_SCHEMA_VERSION` et `MIN_CLIENT_SCHEMA_VERSION`. Version 2 (#48) : une catégorie a une teinte obligatoire, qu'un client de la version 1 n'envoie pas ; il reçoit `426` et garde sa file, que la version 4 de sa base locale complète après la mise à jour. Version 3 (#53) : la table `mealNotes`. Un client de la version 2 retirerait ses lignes d'un pull tout en avançant son curseur, et ne les recevrait plus jamais ; il reçoit `426`. La table `shoppingDishes` (#91) ne change pas la version : un client qui ne la connaît pas retire ses lignes d'un pull et avance son curseur, mais n'en perd rien, car sa base locale passe en version 6 avec le nouveau code et relit alors tout depuis le début (`readPullFrom`), sans faire reculer le curseur que portent ses gestes ; en attendant, il synchronise tout le reste et montre la liste sans les plats sans ingrédient. Il n'envoie jamais rien de cette table. Version 4 (#95) : le pictogramme `carrot`. Un client de la version 3 valide les pictogrammes contre sa liste fermée et refuse en entier la page de pull qui contient une catégorie « carrot » : il ne recevrait plus rien, avec une simple erreur de synchro. Il reçoit `426` (« Mise à jour requise ») et garde sa file. Un client de la version 4 garde tel quel un pictogramme qu'il ne connaît pas : le prochain pictogramme ne changera pas la version.

Le lien de la recette d'un plat (#92) et son type (#93) ne changent pas la version. Un client de la version 4 qui ne le connaît pas encore continue de synchroniser sans rien abîmer : il ignore le champ à la réception, ne l'envoie jamais dans une modification, et sa création sans le champ est acceptée (colonne `addedLater`, voir [data-model.md](data-model.md)). Il perd seulement les liens et les types de son affichage (ses plats y sont tous des plats), et les retrouve après sa mise à jour : les versions 7 et 8 de sa base locale demandent la même relecture depuis le début que la version 6 (`rereadFrom`). Un client de la version 3 reçoit `426` avant tout pull : il n'a lu aucun lien, mais la relecture ne lui coûte qu'une lecture du serveur. Les tests : `src/server/sync/recipe-url.pgtest.ts`, `src/server/sync/dish-course.pgtest.ts` et `src/lib/sync/two-devices.pgtest.ts`.

Le magasin par défaut (#101) ne change pas la version non plus. Un client qui ne le connaît pas retire de ses pulls la table `householdSettings` et la colonne `storeOverridden` de `shoppingDishes`, et continue de synchroniser ; il n'écrit jamais le réglage, et ses créations de `shoppingDishes` sans la colonne sont acceptées (`addedLater`, valeur `false`). Il range les plats sans ingrédient dans « Sans magasin » jusqu'à sa mise à jour ; la version 9 de sa base locale demande alors la relecture depuis le début (`rereadFrom`). Les tests : `src/server/sync/default-store.pgtest.ts` et `src/lib/sync/two-devices.pgtest.ts`.

Le magasin d'un plat sans ingrédient (#124) ne change pas la version, pour les raisons du lien et du type : un client qui ne le connaît pas retire `defaultStoreId` des plats qu'il reçoit, ne l'envoie jamais dans une modification (renommer le plat garde son magasin), et sa création sans le champ est acceptée (`addedLater`, valeur `null`). Il range ces plats dans le magasin par défaut jusqu'à sa mise à jour ; la version 10 de sa base locale demande alors la relecture depuis le début. Les tests : `src/server/sync/dish-store.pgtest.ts` et `src/lib/sync/two-devices.pgtest.ts`.

La durée de la période prévue (#127) ne change pas la version. Un client qui ne la connaît pas retire `planLength` et `planLengthChosenAt` de la ligne de réglages qu'il reçoit, ne les envoie jamais, et sa création de la ligne sans eux est acceptée (`addedLater`, valeur `null`) ; choisir le magasin par défaut n'envoie que les deux colonnes du magasin. Il ne peut donc ni effacer ni changer la durée. La conséquence, acceptée telle quelle : un téléphone pas encore mis à jour montre 7 jours et une liste de courses sans les jours 8 à 14, sans avertissement, alors que l'autre appareil prévoit sur 14 jours. La version 11 de sa base locale demande la relecture depuis le début à la mise à jour. Une hausse de version a été écartée : un `426` ne rendrait pas les jours 8 à 14 à ce téléphone et l'empêcherait en plus d'envoyer ses cases cochées, ce qui est pire au magasin. La consigne est de mettre à jour les deux téléphones avant de choisir plus de 7 jours. Les tests : `src/server/sync/plan-length.pgtest.ts`.

Le retrait du choix de 15 jours (#152) ne change pas la version non plus. La colonne et Zod acceptent toujours de 1 à 31 : un téléphone pas encore à jour peut encore choisir et envoyer 15, que le serveur accepte. La version à jour lit 15 comme 14 (`planLengthOf`) sans réécrire la ligne : pendant le décalage, l'ancien téléphone montre 15 jours, l'autre 14, et le quinzième jour n'est visible que sur le premier.

« Pas urgent » et l'ordre des articles (#138) ne changent pas la version. Un client qui ne les connaît pas retire de ses pulls les tables `shoppingPlaces` et `shoppingOrders` et les colonnes `notUrgent` et `notUrgentAt` des lignes d'état, ne les envoie jamais, et ses créations de lignes d'état sans elles sont acceptées (`addedLater`, valeur `null`, qui ne dit rien d'une mention posée ailleurs). Il montre les articles pas urgents parmi ceux à acheter, de A à Z, et ne peut rien effacer : quand il coche, la mention tombe comme il faut, puisqu'elle se lit contre `checkedAt`. La version 12 de sa base locale demande la relecture depuis le début à la mise à jour. Les tests : `src/server/sync/conflicts.pgtest.ts` (« the order and « pas urgent » of the list »).

L'ordre d'ajout de la liste (#158) ne change pas la version. Il repose sur `createdVersion` de `mealDishes` et `shoppingItems`, une colonne que le serveur seul écrit, comme `createdAt` (voir [data-model.md](data-model.md), « Ordre d'ajout de la liste »). Un client qui ne la connaît pas la retire de ses pulls (Zod ignore une clé inconnue, `schema.test.ts` : « is dropped by a device of the previous version ») et n'a rien à envoyer : il garde l'ordre alphabétique jusqu'à sa mise à jour. La version 13 de sa base locale demande alors la relecture depuis le début. Une mutation qui porte la colonne est refusée (`invalid_fields`), comme une mutation qui porterait `createdAt`. Le serveur précédent, après un retour arrière, ne la nomme pas : elle reste remplie par son défaut. Les tests : `src/db/created-version.pgtest.ts`, `src/server/sync/push.pgtest.ts` (« the order of creation »), `src/lib/sync/two-devices.pgtest.ts` (« the order of addition of the shopping list »).

Retirer de la liste un article du menu (#159) ne change pas la version. Un client qui ne connaît pas `removed` et `removedAt` les retire des lignes d'état qu'il reçoit, ne les envoie jamais, et ses créations de lignes d'état sans elles sont acceptées (`addedLater`, valeur `null`, qui ne dit rien d'une marque posée ailleurs). Il montre encore l'article retiré, et ne peut rien effacer : quand il le coche, le décoche ou le passe en pas urgent, son geste est plus récent et l'article revient aussi sur le téléphone à jour. La version 14 de sa base locale demande la relecture depuis le début à la mise à jour. Les tests : `src/server/sync/conflicts.pgtest.ts` (« an article of the menu taken out of the list »), `src/lib/sync/two-devices.pgtest.ts` (même titre).

Les articles réguliers (#164) ne changent pas la version. Un client qui ne connaît pas la table `regularItems` l'écarte de ses pulls et n'en envoie rien : il n'a pas l'écran, ne peut rien effacer, et sa liste de courses est la même. S'il supprime un magasin, sa confirmation ne parle pas des articles réguliers, qui passent « Sans magasin » sur le téléphone à jour. Un conflit sur un article régulier ne se voit et ne se trie que sur un téléphone à jour. La version 15 de sa base locale demande la relecture depuis le début à la mise à jour.

La note d'un repas (#179) ne change pas la version. Un client qui ne connaît pas la table `mealRemarks` l'écarte de ses pulls et n'en envoie rien : il ne montre pas les notes, ne peut ni les changer ni les effacer, et ce qu'il fait aux plats d'un repas n'y touche pas. Une note en conflit ne se voit et ne se trie que sur un téléphone à jour. La version 16 de sa base locale demande la relecture depuis le début à la mise à jour. Le test : `src/lib/sync/two-devices.pgtest.ts` (« the note of a meal, on two devices »).

Déplacer un repas (#180) ne change pas la version. Un client de la version précédente reçoit des créations, des modifications et des suppressions ordinaires : il voit le repas à sa nouvelle place, articles cochés compris, sans pouvoir en déplacer un. Ce qu'il coche sans avoir reçu le déplacement suit le repas comme pour un client à jour, puisque c'est le serveur qui le fait suivre. `movedTo` est à côté des champs de la ligne : le serveur précédent, après un retour arrière, l'ignore, parce que son schéma de mutation (`pushedMutationSchema`, un `z.object` ordinaire) retire une clé inconnue au lieu de la refuser. Les déplacements passent encore ; les coches tardives ne suivent plus, et la date et le créneau d'un texte sont de nouveau comparés séparément. La version de la base locale ne change pas.

Version 5 (#275) : un plat fusionné dans un autre. Un client de la version 4 retirerait `mergedInto` des plats qu'il reçoit et ne verrait qu'un plat supprimé : ses repas garderaient l'ancien nom, et **sa liste de courses perdrait sans rien dire les ingrédients de ces repas**. Depuis que l'écran de fusion existe, il reçoit donc `426` (« Mise à jour requise ») et garde sa file, plutôt que de montrer des courses fausses. La version 5 est arrivée une version de l'application plus tôt que l'écran : un appareil qui l'a déjà n'est pas interrompu. Ce qu'un appareil a fait avant d'avoir reçu la fusion (un article coché, ce plat ajouté à un repas) compte sur les deux téléphones. La version 17 de la base locale demande la relecture depuis le début. La règle de conflit est inchangée. Les tests : `src/server/sync/merged-dishes.pgtest.ts` et `src/lib/sync/two-devices.pgtest.ts` (« a dish merged into another »).

Pendant le décalage (durée de 14 jours, un téléphone à jour, l'autre non), chaque téléphone voit ceci :

- **Le téléphone à jour** montre les 14 jours, et une liste qui couvre les 14 jours.
- **L'autre téléphone** montre 7 jours dans Menus et une liste limitée aux 7 premiers jours. Les repas des jours 8 à 14 lui restent invisibles, sans être perdus. La pastille de l'onglet Courses compte moins de lignes, et rien ne lui signale l'écart.
- **Article manuel.** Il apparaît sur les deux téléphones, puisqu'il ne dépend d'aucun jour.
- **Ligne regroupée** (« Oignons » pour un plat du jour 3 et un plat du jour 10). Le téléphone à jour en montre une seule ligne pour les deux plats. L'autre la montre pour le plat du jour 3 seul.
  - **Cochée sur le téléphone pas à jour**, elle ne coche que l'article du jour 3. Sur le téléphone à jour, la ligne devient « cochée en partie » : « Reste pour … (jour 10) · déjà pris pour … (jour 3) ». Toucher la ligne coche alors le reste.
  - **Cochée sur le téléphone à jour**, elle coche les deux articles. L'autre téléphone la voit prise, sans savoir qu'elle valait aussi pour le jour 10.
  - **Décochée sur le téléphone pas à jour**, elle ne décoche que l'article du jour 3. L'article du jour 10 reste pris.
  - Rien ne se perd : chaque article a son propre état, et le dernier geste gagne pour chacun.

**Après un retour arrière** vers la version précédente du serveur (la migration `0015` reste) : ce serveur ne connaît pas les deux colonnes. Il refuse (`invalid_fields`) toute mutation qui les porte, création ou modification, et écrit les lignes de réglages sans elles : la base garde la durée déjà choisie. Un appareil de cette version, lui, ne sait pas lire une ligne de réglages sans `planLength` : la réponse qui en contient une est refusée en entier (« erreur serveur »), rien n'est écrit dans la base locale et la file reste telle quelle, jusqu'au retour d'une version au moins aussi récente. Si le serveur n'a pas encore de ligne de réglages, le refus arrive sans ligne à lire : l'appareil abandonne la mutation et revient à 7 jours, le choix fait pendant le retour arrière est perdu. C'est le comportement de toutes les colonnes ajoutées après la mise en production.

**Après un retour arrière** de #159 (la migration `0018` reste) : le serveur précédent ne connaît pas `removed` ni `removedAt`. Il refuse (`invalid_fields`) toute mutation qui les porte, création ou modification ; les coches, les déplacements et « pas urgent » n'en portent pas (`withoutUnsetLateColumns`) : ce serveur les accepte. Il écrit et lit les lignes d'état sans elles : une marque posée avant le retour arrière reste en base, sans être lue. Ses appareils montrent l'article de nouveau. Un appareil à jour, lui, ne sait pas lire une ligne d'état sans les deux colonnes : la réponse qui en contient une est refusée en entier (« erreur serveur »), rien n'est écrit et la file reste telle quelle, jusqu'au retour d'une version au moins aussi récente. Si le refus arrive sans ligne à lire, l'appareil abandonne la mutation : un retrait fait pendant le retour arrière est perdu, et l'article revient.

**Après un retour arrière** de #164 (la migration `0019` reste) : le serveur précédent ne connaît pas la table `regularItems`. Il refuse les mutations qui la visent et ne la rend dans aucun pull : les articles déjà enregistrés restent en base, sans être lus. Un appareil encore à jour garde sa liste, mais abandonne les changements refusés : ce qu'il fait sur les articles réguliers pendant le retour arrière n'arrive pas au serveur, et un article ajouté à ce moment n'existe que chez lui, où son nom est refusé comme déjà présent. Une fois la fonction revenue, la première modification de cet article est refusée (`unknown_row`) et l'appareil le retire : il faut alors l'ajouter de nouveau. Son curseur, lui, continue d'avancer sans ces lignes. **La version qui remet la fonction en ligne doit donc ajouter une version Dexie qui relit depuis le début** (`REREAD_FROM`), comme la version 15 : sans elle, un appareil passé par le retour arrière ne recevrait pas les articles écrits avant.

**Après un retour arrière** de #275 (la migration `0025` reste) : revenir à la version d'avant l'écran de fusion ne change rien, elle sait lire une fusion. **Revenir plus loin, à une version sans `mergedInto`, est à éviter** : ce serveur refuse la première des deux écritures d'une fusion et accepte la seconde. Le plat serait supprimé sans être remplacé, et ses repas à venir n'auraient plus leurs ingrédients dans la liste.

**Après un retour arrière** de #179 (la migration `0020` reste) : la même limite, acceptée, pour la table `mealRemarks`. Les notes déjà enregistrées restent en base sans être lues ; une note écrite, changée ou retirée sur un appareil encore à jour pendant ce temps est refusée par le serveur et n'arrive pas à l'autre téléphone. **La version qui remet la fonction en ligne doit relire depuis le début** (`REREAD_FROM`, dans une nouvelle version Dexie).

## Côté serveur

### Limites (#253)

| Limite | Valeur | Au-delà | Où la changer |
|---|---|---|---|
| Body d'un `push` | 2 Mio | `413`, sans lire la suite | `MAX_BODY_BYTES`, `src/server/sync/http.ts` |
| Body d'un `pull` | 4 096 octets | `413` | idem |
| `fields` d'une mutation | 16 Kio de JSON | La mutation seule est `rejected` (`fields_too_large`), sans entrée au journal | `MAX_FIELDS_BYTES`, `src/server/sync/push.ts` |
| Une requête SQL | 5 s | Transaction annulée, `500` | `STATEMENT_TIMEOUT_MS`, `src/db/bounded.ts` |
| Attente du verrou des pushes | 15 s | idem | `PUSH_LOCK_TIMEOUT_MS`, idem |
| Transaction ouverte sans rien faire | 10 s | Postgres ferme la connexion | `IDLE_TRANSACTION_TIMEOUT_MS`, idem |
| Appels d'une session par minute | Un maximum pour `push`, un autre pour `pull` | `429` jusqu'à la fin de la minute | `CALLS_PER_MINUTE`, `src/server/auth/session.ts` |
| Attente d'une réponse par l'appareil | 30 s | Requête abandonnée, comme sans réseau (#322) | `SYNC_REQUEST_TIMEOUT`, `src/lib/sync/engine.ts` |
| Durée d'une route | 60 s | L'hébergeur arrête la fonction | `maxDuration` de chaque `route.ts` |

**Une file ne doit jamais rester bloquée par une limite.** Trois garanties :

- **Un lot valide passe.** Le plus gros possible (200 mutations avec les textes les plus longs qu'un écran accepte) tient dans le body, et aucune de ses requêtes n'approche 5 s : `http.pgtest.ts` l'envoie. Avant d'allonger un champ ou d'augmenter `PUSH_BATCH_SIZE`, vérifier ce test.
- **Le rythme permis dépasse ce qu'un appareil peut demander** : une longue file hors ligne envoyée d'un coup, puis une synchro après chaque geste, ne reçoit jamais de `429`. `rate.pgtest.ts` le joue avec le vrai moteur.
- **Un lot qui échoue rétrécit** (voir « Un cycle ») : ce qui ne passe pas en une fois passe en plusieurs.

**Compter les appels.** Le compte est dans `auth_sessions` (migration `0024`), écrit par la requête qui lit la session : aucun aller-retour de plus, et deux appels simultanés comptent pour deux. La minute commence au premier appel et a une durée fixe ; un appel refusé ne la prolonge pas. Une session finie ou à vider répond toujours `401`, jamais `429`. La ligne de la session est donc écrite à chaque appel, et plus seulement une fois par heure ; elle est libérée avant le push ou le pull lui-même, donc un `pull` n'attend pas un `push` de la même session.

**`statement_timeout` compte aussi l'attente d'un verrou.** `processPush` ouvre donc sa transaction avec 15 s, prend le verrou, puis passe à 5 s pour le reste. Les réglages sont posés par `set local` et finissent avec la transaction (voir [deployment.md](deployment.md), « Pour l'équipe »).

### Un push

Une seule transaction Postgres, sous un verrou consultatif qui sérialise les pushes : les versions sont alors attribuées dans l'ordre de validation, ce qui les rend utilisables comme curseur. Toute autre écriture en masse dans les tables synchronisées doit prendre le même verrou (c'est le cas de `pnpm db:import-menus` et de la migration `0007`). Un pull lit toutes les tables dans un même instantané.

Pour chaque mutation, dans l'ordre :

1. **Déjà vue ?** Si son identifiant est au journal, rien n'est appliqué et la réponse donnée la première fois est renvoyée.
2. **Ses heures sont ramenées à celle du serveur** quand elles sont dans le futur (`withClampedTimes`), une seule fois, avant tout le reste : aucun chemin d'écriture ne peut l'oublier. Seule `actedAt` reste telle quelle, parce que deux mutations de même `actedAt` sont un seul geste ; elle est ramenée à l'heure du serveur là où elle est écrite dans une ligne.
3. **Appliquée dans un point de sauvegarde.** Une mutation invalide (champs inconnus, ligne refusée par les schémas Zod de `src/lib/model/schema.ts`, contrainte Postgres, référence vers une ligne inconnue) est annulée seule et répond `rejected` ; les suivantes continuent. Une panne du serveur, elle, fait échouer tout le push : rien n'est écrit, l'appareil renvoie la même file.
4. **Relue** (#219). Toute écriture passe par `insertRow` ou `updateRow` (`rows.ts`), qui relit la ligne telle que Postgres la rend et la compare au schéma partagé. Une ligne qu'un appareil refuserait au pull n'est pas gardée : la mutation répond `rejected` (`unreadable_row:<colonne>`). Quand un plat revient dans un repas, chaque état d'article que le serveur recopie est écrit à part : s'il ne peut pas l'être, l'article reste à acheter, le reste du push est appliqué, et le journal de l'API le dit (`leftOut`, `docs/deployment.md`). Tests : `readable.pgtest.ts`.
5. **Inscrite au journal**, quel que soit le résultat, dans le même point de sauvegarde. Une mutation que le journal ne peut pas contenir (caractère que Postgres refuse) est annulée et répond `rejected` elle aussi, sans trace : elle ne doit pas faire échouer le push à chaque nouvel envoi de la file.

Ce qu'un client peut écrire : les champs métier ; `deletedAt: null` (restaurer) ; les quatre colonnes de mention mises à `null` (retirer une mention). Il ne peut ni poser une mention, ni écrire `createdAt`, `updatedAt`, `serverVersion`.

### Journal (`sync_journal`)

Une ligne par mutation traitée : identifiant de mutation (unique), auteur, appareil, table et ligne visées, parent de la ligne (pour les ingrédients et les liens plat–catégorie), type, **champs réellement écrits** (un champ envoyé avec la valeur que le serveur a déjà n'est pas une écriture), version de base, version connue, résultat, ligne en conflit, ligne réellement écrite et version qu'elle a reçue, heure de l'action, date de réception ; avec la suppression d'un plat déplacé, la ligne où il est allé (`moved_to`, migration `0021`). D'une mutation refusée, seule la raison est gardée, pas les champs.

**Purge (#253).** À chaque déploiement, `pnpm db:purge-journal` supprime les mutations **refusées** de plus de 90 jours (`src/db/purge-journal.ts`). Les mutations appliquées et les conflits ne sont jamais purgés : la règle de conflit les lit, aussi vieux soient-ils. Une mutation refusée qui reviendrait après sa purge serait simplement jugée de nouveau.

### Règle de conflit

Une *écriture concurrente* d'une ligne est une entrée du journal qui a écrit cette ligne, avec une version supérieure à la `baseVersion` de la mutation, faite par un **autre appareil**.

| Condition | Détection | Résultat |
|---|---|---|
| 1. Modification contre modification | Un champ que la mutation change a reçu une écriture concurrente, et sa valeur sur le serveur diffère de la valeur voulue (textes comparés sans les espaces de début et de fin). | La ligne du serveur n'est pas touchée. La mutation entière va dans une **copie** : identifiant `conflictCopyId(mutation.id)`, `conflictOf` = l'original, `conflictKind = "edit"`, `conflictBy` = l'auteur, `conflictAt` = l'heure de son geste. La copie est la ligne seule, sans ses enfants. |
| 2. Modification contre suppression | La ligne est supprimée, et la suppression est une écriture concurrente. Vaut aussi pour une écriture dans un **enfant** (ingrédient, lien plat–catégorie) d'un plat supprimé par un autre appareil au-dessus de `knownVersion`. | La ligne redevient vivante, avec la modification, `conflictKind = "delete"`, au nom de **qui a supprimé** et à l'heure de son geste. |
| 3. Suppression contre modification | La ligne a reçu une écriture concurrente autre qu'une suppression, sur elle-même (au-dessus de `baseVersion`) ou sur un enfant (au-dessus de `knownVersion`). | La ligne reste vivante, `conflictKind = "delete"`, au nom de l'auteur de la suppression. Même résultat que la condition 2, quel que soit l'ordre d'arrivée. |

Pas de conflit : champs différents de la même ligne, même valeur des deux côtés, suppression des deux côtés, écritures du même appareil, modification faite en connaissant la dernière version.

**Créer une ligne qui existe déjà** (identifiant déterministe créé des deux côtés) est traité comme une modification faite sans connaître la ligne : mêmes valeurs, rien ne se passe ; valeurs différentes, condition 1. Sauf pour le magasin de départ d'une ligne d'état de la liste (#148), décrit plus bas.

**Le magasin de départ d'une ligne d'état** (`shoppingItems` planifiée, `shoppingDishes`, #148). Le catalogue déclare l'état où ces lignes commencent : `startState`, `{ storeId: null, storeOverridden: false }`, « là où la ligne va d'habitude ». Une création faite pour un autre geste (cocher, passer en pas urgent) le donne ; `storeOverridden` peut manquer dans une création de ligne de plat (`withoutUnsetLateColumns`, ou un appareil d'avant) et vaut alors `false`. L'état se prend en entier : `storeId: null` avec `storeOverridden: true`, c'est « Sans magasin » choisi à la main, un geste. Deux moitiés, une par ordre d'arrivée (`push.ts`) :

- **une création qui atteint une ligne existante avec le magasin de départ n'en dit rien** (`withoutStartState`) : la ligne garde le magasin choisi ailleurs ;
- **une création du journal qui portait le magasin de départ ne compte pas comme écriture du magasin** (`wrote`) : un déplacement qui arrive après elle n'est pas contesté. Une modification du magasin compte toujours, même vers le magasin habituel : déplacer puis ramener un article est un geste. Une création qui change une partie du magasin de départ est journalisée avec tout le magasin de la ligne (`journalledChanges`) : « Sans magasin » choisi à la main, où seul `storeId` change, ne se lit pas comme le magasin de départ.

L'appareil applique la première moitié quand il rejoue sa création sur la ligne reçue (`apply.ts`) : une coche en attente ne ramène pas l'article dans son magasin habituel. Résultat : cocher (ou passer en pas urgent) un article jamais touché pendant qu'un autre appareil le déplace garde les deux gestes, sans copie, dans les deux ordres. Deux déplacements différents, ou « Sans magasin » à la main contre un déplacement, restent un conflit à trier. Les autres tables n'ont pas d'état de départ : leurs colonnes en règle « copie » se déduisent de l'identifiant, ou suivent le dernier geste. Testé dans `conflicts.pgtest.ts` (« a creation in the start state says nothing of the store ») et `two-devices.pgtest.ts`.

**État coché** (`checked`, `checkedAt` des articles) : jamais de conflit ni de copie. Le geste le plus récent d'après `checkedAt` gagne ; une heure dans le futur est ramenée à l'heure du serveur ; à heure égale, le dernier arrivé gagne.

**Une copie par ligne et par session hors ligne.** Quand une mutation part dans une copie, les modifications suivantes de la même ligne la rejoignent : dans le même push, le serveur les y applique ; pour celles encore dans la file, l'appareil les redirige vers la copie en recevant la réponse (`applyPushResponse`). Une suppression, elle, vise toujours l'original.

**Un geste qui suit une version mise de côté, quand la copie a changé entre-temps** (#185). L'auteur ne sait pas encore que sa version a été mise de côté : la réponse s'est perdue, ou elle est en route. Pendant ce temps, l'autre a pu trier la copie, ou la modifier. Le geste est alors jugé **sur la copie, depuis la `baseVersion` de la mutation mise de côté**, avec les conditions 1 à 3 (`followSetAside` dans `push.ts`, et la file redirigée dans `apply.ts`, qui garde cette même version). Une mention de conflit effacée par le geste est celle de la ligne en place, jamais celle de la copie. Une réponse perdue donne donc le même résultat qu'une réponse lente :

| Ce que l'autre a fait | Geste suivant de l'auteur | Résultat |
|---|---|---|
| Trié en gardant l'une des deux versions (la copie est supprimée) | Modification | La copie revient, avec ce geste, à trier. La ligne en place ne change pas. |
| Gardé les deux | Modification | Elle va dans la version de l'auteur, devenue une ligne ordinaire. |
| Renommé la copie, triée ou non | Renommage | Le nom donné par l'autre reste ; celui de l'auteur va dans une nouvelle copie à trier. |
| Supprimé le plat d'un ingrédient mis de côté | Modification de l'ingrédient | L'ingrédient reste à trier, et le plat est conservé, marqué au nom de qui l'a supprimé. |
| Trié ou non | Suppression de la ligne | La ligne est conservée, marquée au nom de l'auteur, même si une lecture lui avait apporté la version de l'autre : il ne l'a vue que sous la sienne. |

- **Contrepartie : trier une seconde fois.** La copie revient entière. Si l'autre avait gardé la version de l'auteur, ou si le geste suivant touche un autre champ (le lien de recette après un renommage), la carte montre de nouveau une version déjà triée.
- **Limite connue : une coche, « pas urgent » ou un retrait après le tri** ramènent la carte, et la marque reste sur la copie, comme pour une copie pas encore triée (plus bas) : la ligne en place n'est pas cochée, et trier ne reporte pas la marque.
- **Limite connue : un appareil de la version précédente** donne à un geste redirigé la version de la copie qu'il vient de recevoir, comme s'il l'avait vue. Ce qu'il fait *pendant* qu'il renvoie une mutation dont la réponse s'était perdue peut donc encore disparaître dans une copie triée, jusqu'à sa mise à jour. Tout le reste est réglé par le serveur.

Testé dans `conflicts.pgtest.ts` (« a gesture that follows a version set aside ») et `two-devices.pgtest.ts` (« a version set aside, sorted before its author knows »).

**Un formulaire resté ouvert** (#190). Le serveur ne peut juger que si l'appareil dit ce que la personne avait **vu**. Une fiche de plat ouverte montre les valeurs du moment où elle s'est ouverte, même si une synchro en apporte d'autres entre-temps. Deux règles, sur l'appareil seulement (`changeDish` dans `dish-save.ts`, `Seen` dans `write.ts`) :

- **enregistrer n'écrit que ce qui diffère de ce que la fiche montrait** : ce que la personne n'a pas touché n'est pas envoyé, donc pas écrasé ;
- **chaque écriture part de la version que la fiche montrait** (`baseVersion` et `knownVersion`, prises dans `DishView.seen`), jamais de la dernière reçue. Un champ en attente d'envoi compte pour la version dont il est parti : il cache ce qui est arrivé depuis.

Le résultat est donc celui de deux gestes faits hors ligne, que le changement de l'autre soit déjà arrivé ou non :

| L'autre, pendant que la fiche est ouverte | Dans la fiche | Résultat |
|---|---|---|
| Change un champ, une catégorie ou un ingrédient, ajoute ou déplace un ingrédient | Autre chose | Les deux sont gardés. Un ingrédient ajouté garde sa place, ceux de la fiche se mettent après. |
| Renomme le plat ou un ingrédient | Le renomme aussi | Une copie à trier (condition 1). |
| Renomme un ingrédient | Le supprime | L'ingrédient reste, marqué (condition 3). |
| Supprime un ingrédient | Autre chose, ou le déplace | L'enregistrement passe, l'ingrédient reste supprimé. |
| Supprime un ingrédient | Le modifie | Il revient, marqué (condition 2). |
| Supprime le plat | Change ou ajoute quelque chose | Le plat reste, marqué (condition 2). Sans changement, ou si on y a seulement retiré un ingrédient ou une catégorie, il reste supprimé. |
| Change le plat, ses catégories ou ses ingrédients | « Supprimer ce plat » | Le plat reste, marqué (condition 3). |

**Les petits formulaires** suivent les deux mêmes règles : catégorie, magasin, texte libre d'un repas, article régulier, article de la liste, cellules du tableau des plats. Chaque ligne lue par un écran porte la version affichée (`seen`), et la fonction d'écriture la reçoit (`opened`).

| L'autre, pendant que le formulaire est ouvert | Dans le formulaire | Résultat |
|---|---|---|
| Change le nom | Rien n'a été tapé, ou autre chose a changé | Le nom de l'autre est gardé. |
| Change le nom | Change aussi le nom | Une copie à trier (condition 1). |
| Supprime la ligne | Tape un nom | Le formulaire reste ouvert (`useKeptRows`) et la ligne revient, marquée (condition 2). |

La version annoncée est celle de la valeur affichée :

- **catégorie, magasin, texte libre** : la valeur de l'ouverture ;
- **article régulier, article de la liste, cellules Nom et Lien** : le champ suit l'autre appareil tant que rien n'est tapé, puis garde la valeur de la première frappe ;
- **cellules Nom et Lien, une fois quelque chose tapé** : la bulle « Modifié sur un autre appareil » montre la nouvelle valeur. Entrée y répond en connaissance de cause et la remplace, sans copie. Tabulation ou un clic ailleurs n'y répondent pas : copie à trier ;
- **cellules Type et Catégories** : seul un vrai choix est écrit. Une catégorie cochée puis décochée n'est pas un changement ;
- **suppression d'une catégorie ou d'un magasin** : la valeur que la question montrait. Renommé entre-temps, il est gardé, marqué (condition 3) ;
- **« Annuler » d'un lien retiré** : la fiche d'avant le retrait. Un autre lien mis entre-temps donne une copie à trier.

Un article régulier supprimé alors que rien n'y est tapé ferme son formulaire, avec un message (#164). Le panneau d'un article de la liste reste ouvert quand l'autre le renomme ou le change de magasin ; supprimé pendant qu'un nom est tapé, l'article revient avec le geste suivant. Le jour d'un texte libre en cours de modification reste affiché si l'autre raccourcit la période. La note d'un repas (`mealRemarks`) n'est pas concernée : son panneau prévient avant de remplacer.

Pour une fiche de plat :

- **La même ligne d'ingrédient déplacée des deux côtés** : la place suit la règle « copie » comme le reste de la ligne. Deux places différentes données à la même ligne font donc une copie à trier, avec deux lignes du même nom ; deux lignes différentes déplacées gardent les deux places.
- **Supprimé sur le même téléphone** (un autre onglet, un conflit trié) puis changé dans la fiche encore ouverte : le plat ou l'ingrédient revient, sans marque, puisqu'une seule personne a fait les deux gestes.
- **Limite connue : une marque de trop.** Une fiche rouverte pendant qu'un changement de ce téléphone attend encore d'être envoyé peut montrer un autre champ de l'autre appareil, arrivé entre-temps. Supprimer le plat depuis cette fiche le garde, marqué : l'appareil ne sait pas si le champ en attente en cachait un autre. Rien n'est perdu.
- **Contrepartie : la fiche ne montre pas ce qui arrive pendant qu'elle est ouverte.** On le voit en la fermant.

Testé dans `two-devices.pgtest.ts` (« the form of a dish left open » et « a small form left open »), chaque cas avec le changement reçu ou non, et avec l'écran affiché dans `dishes-screen.test.tsx` et `open-forms.test.tsx`.

**Plats sans ingrédient dans la liste** (`shoppingDishes`) : la règle des articles planifiés. L'état coché suit le dernier geste ; une ligne d'état créée des deux côtés, l'un cochant et l'autre déplaçant sans se connaître, est cochée dans le nouveau magasin, sans copie (le magasin de départ, #148) ; déplacée de deux côtés vers deux magasins, elle donne une copie à trier, comme un ingrédient (testé dans `conflicts.pgtest.ts` et `two-devices.pgtest.ts`).

**Réglages du foyer** (`householdSettings`, #101, #127) : une seule ligne, d'identifiant fixe, qui porte deux choix indépendants, chacun avec son horodatage : le magasin par défaut (`defaultStoreId`, `defaultStoreChosenAt`) et la durée prévue (`planLength`, `planLengthChosenAt`). Le catalogue dit quel horodatage suit chaque colonne (`gestureTime`) ; `push.ts` n'a aucun cas propre à cette table. Pour chaque groupe de colonnes d'un même horodatage, le serveur compare l'heure envoyée (ramenée à la sienne si elle est dans le futur, celle de la mutation si elle manque) à celle de la ligne : plus ancienne, le groupe entier est ignoré ; sinon il est écrit, horodatage compris. Une colonne n'est jamais écrite sans l'heure de son geste. Une création qui atteint une ligne existante et laisse un groupe entièrement vide (valeurs et heure à `null`) n'en dit rien : c'est ce qu'envoie un appareil qui crée la ligne pour un seul des deux choix, ou un appareil plus ancien (le serveur remplit les colonnes qu'il omet). L'appareil fait de même quand il rejoue une telle création sur la ligne reçue du serveur (`apply.ts`) : l'autre choix du foyer reste affiché pendant que la création attend d'être envoyée. Une création n'en dit rien non plus d'un groupe dont elle donne l'heure à `null` : c'est l'état où la ligne commence, pas un geste. Ainsi une ligne d'état créée pour « pas urgent », qui donne l'article non coché sans heure, ne décoche pas ce qu'un autre appareil a coché (#138) ; l'appareil fait de même en rejouant sa création. Un groupe d'une seule colonne, comme `checked` et `checkedAt` des articles, garde exactement la règle de l'état coché.

**« Pas urgent » et ordre des articles** (#138) : le dernier geste gagne, sans copie ni mention, sur chaque groupe : `notUrgent` avec `notUrgentAt` sur les lignes d'état, `position` avec `positionChosenAt` sur `shoppingPlaces`, `resetAt` avec `resetChosenAt` sur `shoppingOrders`. Aucune de ces lignes n'est supprimée. Ce que chacun voit après synchro :

- **Deux personnes rangent le même magasin hors ligne** : pour chaque libellé, la place du geste le plus récent ; les deux voient le même ordre, qui peut mêler les deux rangements.
- **L'une revient à l'ordre d'ajout pendant que l'autre range** : une place choisie avant le retour ne compte plus, une place choisie après compte. Deux retours, ou un retour et son « Annuler » : le plus récent gagne.
- **L'une range, l'autre passe l'article en pas urgent** : tables différentes, les deux sont gardés.
- **L'une coche, l'autre déplace** : colonnes différentes, l'article est coché dans le nouveau magasin, sans copie. Vaut aussi pour un article jamais touché, dont les deux appareils créent la ligne d'état : le magasin de départ de la création faite pour cocher ne dit rien (#148).
- **L'une passe en pas urgent, l'autre coche puis déplace** : tout est gardé, sans copie, que l'article ait déjà sa ligne d'état ou non (#148) ; déplacé seulement, il reste pas urgent dans l'autre magasin (décision 7).
- **L'une passe en pas urgent, l'autre coche** : les deux colonnes sont gardées, `isNotUrgent` lit le geste le plus récent des deux.
- **Une copie de conflit** (article à la main) naît sans « pas urgent » : `leftOutOfCopy` dans le catalogue, appliqué par `push.ts`. Ni `conflictAt` ni l'horloge d'un appareil ne servent à le décider.

**Article du menu retiré de la liste** (#159) : `removed` avec `removedAt` sur les lignes d'état forment un groupe de plus, réglé comme les autres ; `push.ts` n'a aucun cas propre. Jamais de copie ni de mention ; le geste le plus récent gagne par son heure, pas par l'ordre d'arrivée, et chaque cas est testé dans les deux ordres, sur un article jamais touché (les deux appareils créent la même ligne d'état, et le magasin de départ ne dit rien, #148) et sur un article déjà touché :

- **Retirer contre cocher ou décocher** : les deux colonnes sont gardées ; `isRemoved` lit le plus récent des deux. À la même milliseconde, l'achat l'emporte.
- **Retirer contre « pas urgent »** : même règle, contre `notUrgentAt`.
- **Retirer contre déplacer** : les deux sont gardés ; l'article reste retiré, avec le magasin choisi pour le jour où il revient.
- **Retirer sur les deux** : retiré, à l'heure la plus récente.
- **« Annuler » après une coche de l'autre** : `removed = false`, plus récent ; la coche est gardée, l'article revient coché.
- **Retirer contre retirer le plat du repas, ou supprimer le plat** : rien ne revient. Une ligne d'état n'est pas un enfant du repas (pas d'`ownedBy`) : `reviveParent` n'y fait rien, comme pour une coche, et le repas ou le plat reste supprimé, sans mention.
- **Un appareil de la version précédente coche** : après le retrait, l'article revient ; avant, le retrait gagne.
- **Limite connue : retirer après un déplacement mis de côté dans une copie.** Les deux téléphones déplacent hors ligne le même article vers deux magasins, puis l'un le retire. Son déplacement, arrivé second, part dans une copie à trier, et ses gestes suivants la suivent (`applyToCopy`, et la file redirigée dans `apply.ts`), comme une coche ou « pas urgent » depuis #138. La ligne en place reste donc affichée, avec un conflit à trier sur les deux téléphones ; trier ne reporte pas la marque, qui n'est pas une colonne recopiée. Testé dans `two-devices.pgtest.ts` (« known limit »).

Aucun cas existant ne change d'issue.

**Articles réguliers** (`regularItems`, #164) : les règles existantes, `push.ts` n'a aucun cas propre. Le nom et le magasin suivent la règle « copie », la place (`position` avec `positionChosenAt`) le dernier geste. Chaque cas est testé dans les deux ordres d'arrivée (`conflicts.pgtest.ts`, « the regular items ») :

| Gestes hors ligne | Résultat |
|---|---|
| Deux noms différents, ou deux magasins différents | La seconde version va dans une copie à trier. |
| Un nom d'un côté, un magasin de l'autre | Les deux sont gardés, rien à trier. |
| Le même article déplacé des deux côtés | Le geste le plus récent, sans copie. |
| Déplacé d'un côté, renommé ou changé de magasin de l'autre | Tout est gardé. |
| Supprimé d'un côté ; renommé, changé de magasin ou déplacé de l'autre | L'article reste, avec le changement et la suppression à trier. |
| Supprimé des deux côtés | Supprimé. |
| Le même nom créé des deux côtés, même magasin | Un seul article, à la place la plus récente. |
| Le même nom créé des deux côtés, deux magasins ou une casse différente | Un seul article, et une copie à trier. |
| Son magasin supprimé d'un côté, choisi pour lui de l'autre | L'article garde ce choix et se lit « Sans magasin » ; rien à trier. |

**Une création qui atteint une ligne supprimée**, l'identifiant venant du nom :

- **La suppression est déjà connue de l'appareil** : l'article revient avec le magasin choisi et la place donnée, sans mention.
- **L'autre téléphone la supprime au même moment** : l'article vit, avec le magasin de qui l'a rajouté, à la place du geste le plus récent, et la suppression à trier. Même résultat dans les deux ordres quand l'article a été supprimé puis rajouté sur un appareil qui avait la ligne.
- **L'autre téléphone vient de le créer puis de le supprimer, sans que l'appareil l'ait su** : si la suppression arrive d'abord, comme ci-dessus. Si la création arrive d'abord avec un autre magasin, elle est dans une copie : la suppression emporte l'original, la copie reste à trier.
- **L'article supprimé portait encore une mention de conflit** : le rajouter l'efface, avec la constante de `resolveConflict` (`NO_MENTION`). Ce n'est pas trier un conflit : la mention disait qu'une suppression avait été refusée, et cette suppression a eu lieu depuis. Une copie à trier, elle, reste à trier.
- **Limite connue : le magasin d'avant.** L'appareil n'envoie que ce qui change chez lui. Rajouter l'article dans le magasin qu'il avait déjà n'envoie donc pas de magasin : si l'autre téléphone l'avait déplacé avant de le supprimer, l'article revient dans le magasin choisi par l'autre. De même pour la casse du nom.
- **Limite connue** : dans ce dernier cas, une création de même nom, de même magasin et de place plus ancienne n'écrit rien. La suppression qui suit ne voit donc aucune écriture concurrente, et l'article est supprimé, sans mention. C'est la règle de toute création identique (« mêmes valeurs, rien ne se passe »).

**Limite connue : ranger après un renommage mis de côté.** Les deux téléphones renomment le même article hors ligne, ou lui donnent deux magasins, puis le second à synchroniser le déplace dans la liste. Son changement part dans une copie, et le déplacement la suit (`applyToCopy`), comme pour les autres tables : l'article en place garde son rang, et trier ne reporte pas le rang de la copie. Rangé avant le renommage, il garde sa nouvelle place.

Deux articles du même nom peuvent aussi naître d'un renommage et d'une création croisés : ce sont deux lignes, sans conflit (voir [data-model.md](data-model.md), « Articles réguliers »).

**Ajouter des articles réguliers à la liste** (#164) : des créations d'articles à la main (`shoppingItems`), d'identifiant aléatoire, en un seul geste ; aucune règle propre. Rien n'est modifié dans les lignes déjà là : il n'y a donc rien à fusionner avec ce que l'autre téléphone en fait. Si les deux téléphones ajoutent le même article hors ligne, les deux créations se lisent comme une seule ligne quand le magasin est le même. « Annuler » les supprime, avec les règles de toute suppression : un article que l'autre a coché entre-temps, sans connaître la suppression, reste, avec une mention à trier. Un téléphone resté sur la version précédente voit des articles ajoutés à la main comme les autres.

**Vider les articles pris d'un magasin** (#162) : les mêmes écritures, pour plusieurs articles à la fois ; aucune règle propre, chaque article est réglé seul. Pour un article du menu, vider contre décocher suit le geste le plus récent, dans les deux ordres d'arrivée. Pour un article ajouté à la main, vider est une suppression (conditions 2 et 3) : si l'autre téléphone l'a modifié (coché, décoché, déplacé) sans la connaître, il reste, dans l'état de cette modification, avec une mention à trier, comme pour « Supprimer l'article ». Testé dans `two-devices.pgtest.ts`.

Trois règles valent pour tous les groupes, mises en place avec #138 :

- **Un geste envoie son groupe entier.** Le serveur n'écrit que ce qu'il reçoit : une nouvelle heure seule garderait la valeur d'un geste plus ancien (repasser en pas urgent un article dont la mention est tombée, reprendre une place après le retour à l'ordre d'ajout). Quand l'heure d'un groupe change, l'appareil envoie toutes ses colonnes (`write.ts`).
- **Une heure tenue comme valeur** (`resetAt`) est ramenée à l'heure du serveur comme l'heure du geste. Limite acceptée : deux gestes d'un même envoi, faits sur un appareil en avance, peuvent arriver à la même heure. Une place choisie à l'heure exacte du retour à l'ordre d'ajout compte (le geste naturel est revenir puis ranger) ; une mention « pas urgent » posée à l'heure exacte d'une coche ne compte pas (l'achat l'emporte).
- **Une création n'envoie pas les colonnes ajoutées plus tard qu'elle laisse à leur valeur d'ajout** (`withoutUnsetLateColumns`, appliqué par `toPushed` dans `engine.ts`), quelle que soit cette valeur : le serveur les remplit de même dans une ligne nouvelle ; dans une ligne existante, une colonne absente n'est pas un souhait, et un groupe absent en entier ne dit rien. L'appareil applique la même règle quand il rejoue sa création sur la ligne reçue (`apply.ts`). Sur le fil, cela retire des créations : le lien de recette vide, le type « plat » et le magasin vide d'un plat, « pas urgent » et son heure vides, la marque de retrait et son heure vides (#159), la durée prévue et son heure vides, et `storeOverridden` à `false` d'une ligne de plat sans ingrédient. Une seule issue change : une coche (ou « pas urgent ») créée pour une ligne de plat jamais touchée, contre la même ligne rangée à la main dans « Sans magasin » entre-temps, se fond dans ce rangement au lieu de donner une copie, comme pour un appareil de la version précédente (`default-store.pgtest.ts`). Un serveur de la version précédente, après un retour arrière, ne reçoit donc jamais une colonne qu'il ne connaît pas dans une coche ou un article ajouté ; seuls les gestes de #138 (pas urgent, ordre) lui seraient refusés.
- **Jamais une valeur sans l'heure de son geste** : les schémas refusent « pas urgent », une place ou un retour à l'ordre d'ajout sans son heure ; une création de ligne nouvelle qui en donnerait un est refusée, et sur une ligne existante le groupe ne dit rien.

**Magasin par défaut** : les deux colonnes suivent le dernier geste (`defaultStoreChosenAt`). Deux appareils qui choisissent hors ligne deux magasins différents, en créant chacun la ligne ou en la modifiant, aboutissent au choix le plus récent, sans copie ni mention, quel que soit l'ordre d'arrivée. Choisir un magasin qu'un autre appareil supprime ne le ranime pas : un magasin par défaut supprimé se lit comme aucun (testé dans `conflicts.pgtest.ts` et `two-devices.pgtest.ts`).

**Entrées en texte libre d'un repas** (`mealNotes`) : la règle ordinaire, testée dans `conflicts.pgtest.ts`. Ajoutées hors ligne au même créneau, deux entrées sont deux lignes, sans mention, même de texte identique. Un texte corrigé des deux côtés donne une copie dans le même repas. Une entrée retirée d'un côté et corrigée de l'autre reste, avec la correction, marquée au nom de qui l'a retirée.

**Note d'un repas** (`mealRemarks`, #179) : les règles existantes, `push.ts` n'a aucun cas propre. Les deux téléphones écrivent dans la même ligne, dont l'identifiant vient du repas. En attendant le tri, Menus montre la version en place ; la version mise de côté n'est que dans « Conflits à trier ». Chaque cas où les deux gestes se croisent est testé dans les deux ordres d'arrivée (`conflicts.pgtest.ts`, « the note of a meal », et `two-devices.pgtest.ts`) :

| Gestes hors ligne | Résultat |
|---|---|
| Deux textes différents, écrits ou modifiés | Le premier arrivé reste en place, l'autre est dans une copie à trier : l'un ou l'autre, jamais les deux. |
| Le même texte des deux côtés | Une seule note, rien à trier. |
| Retirée d'un côté, modifiée de l'autre | La note reste, avec la modification et le retrait à trier. |
| Retirée des deux côtés | Retirée. |
| Retirée, l'autre le sait, puis réécrite | La même ligne revient avec le nouveau texte, sans mention. |

Réécrire une note retirée efface la mention de conflit qu'elle portait encore, avec la constante de `resolveConflict` (`NO_MENTION`), comme pour les articles réguliers : la mention disait qu'un retrait avait été refusé, et la note a été retirée depuis. Une copie à trier reste à trier.

**Limites connues : une carte de trop.** Aucun texte n'est perdu, mais une carte à trier peut apparaître sans vrai désaccord, selon l'ordre d'arrivée, quand un téléphone fait deux gestes de suite hors ligne pendant que l'autre écrit dans la même note :

- retirée puis remise par « Annuler », contre une modification : si la modification arrive d'abord, la note porte un retrait à trier, alors qu'il a été annulé ;
- retirée puis réécrite, contre une modification : les deux textes sont gardés ; si la modification arrive d'abord, la note en place porte en plus le retrait à trier ;
- écrite puis retirée, contre une note écrite de l'autre côté : cette dernière reste, avec le retrait à trier ; si elle arrive d'abord, le texte retiré est en plus dans une copie.

**Une valeur en plusieurs colonnes** (`together` au catalogue, #180) : la date et le créneau d'un texte libre, et ceux de la note d'un repas. L'appareil envoie toujours les deux, et une écriture concurrente de l'une conteste l'autre : déplacé des deux côtés vers deux repas, le texte reste où le premier l'a mis et la version du second, avec son repas entier, va dans une copie. Comparés séparément, « jeudi midi » et « vendredi soir » donneraient un vendredi midi que personne n'a choisi. Vers le même repas, rien à trier ; corrigé pendant ce temps, il est déplacé et corrigé.

Une copie naît avec le repas de son original. Quand l'original change de repas, le serveur y déplace aussi ses copies qui étaient dans le même (`moveCopies`) : **une copie n'est donc dans un autre repas que si c'est le déplacement qui est à trier**, et « Garder cette version », qui reporte tout ce qui diffère, ne ramène pas un texte corrigé à son ancien créneau. Un téléphone qui a déjà reçu la copie voit deux textes et dit où va chacun, l'original d'abord (`moveMeal`). Dans l'autre sens, un téléphone dont la correction a été mise de côté sans qu'il le sache et qui déplace ensuite le repas déplace aussi l'original, sauf si l'autre l'a déplacé de son côté (`originalToMove`). Si cette version a été triée avant que le déplacement arrive, elle revient à trier avec lui, à moins que la ligne en place ne soit déjà dans ce repas : le déplacement est un geste, il ne disparaît pas. Et créer une note n'est pas choisir un créneau : écrite des deux côtés puis déplacée par l'un, elle est au repas d'arrivée dans ses deux versions.

**Un plat déplacé pendant qu'on coche ses articles** (#180, `src/server/sync/moves.ts`). Le plat est supprimé d'un repas et créé dans l'autre ; un téléphone qui n'a pas reçu le déplacement coche encore l'article du premier, que plus personne ne voit. La suppression porte donc `movedTo`, la ligne du même plat dans l'autre repas, et le geste suit.

Dans les deux ordres, le geste est d'abord jugé **sur la ligne qu'il vise**, sous les règles de cette page, contre ce qui y a été fait. Ce qu'il y laisse est ensuite reporté sur la ligne du repas d'arrivée, au nom de son auteur, sous les mêmes règles :

- **le geste arrive après** : dès qu'il est appliqué, si le plat est parti par un déplacement au-dessus de sa `knownVersion` (`followMove`). Il va directement au repas où le plat est arrivé en dernier (`journeyOf`), sans rien écrire dans ceux qu'il n'a fait que traverser : un autre jour peut y avoir pris sa place, avec ses propres achats. Un plat revenu dans le premier repas (« Annuler ») y garde ses gestes. C'est le **premier départ non reçu** qui compte, pas ce que le créneau contient à l'arrivée du geste : le même plat peut y être de nouveau, replanifié ou venu d'un autre jour (deux repas décalés d'un jour). Le geste vaut alors pour les deux, mais seul le geste suit, pas l'état du nouveau plat (`leavingGesture`). Si le téléphone a lui-même remis le plat dans ce créneau après ce départ, son geste concerne ce plat-là et ne suit rien ;
- **le geste est arrivé avant** : à la suppression (`carryLateWrites`), pour les écritures d'état des autres appareils au-dessus de la `knownVersion` de celui qui déplace. Si un conflit garde le plat dans le premier repas, ses gestes y restent, comme dans l'autre ordre.

**À l'arrivée, le geste n'est jugé que contre de vrais gestes** (`gesturesAtArrival`) : ceux faits depuis le premier déplacement, dans chaque repas pendant que le plat y était, et ceux d'avant son départ. Deux choses n'en sont pas, et ne peuvent donc pas annuler une coche faite en magasin : l'état laissé là par un passage précédent du plat, et les heures nouvelles que le déplacement a données à sa copie. Le serveur rend alors aux gestes de la ligne leur heure d'origine. Un plat ramené dans le premier repas suit la même règle. Si un déplacement a trouvé le plat déjà là (« Annuler » après l'avoir remis), ou si un autre déplacement a amené le même plat d'un autre jour dans un des repas traversés avant qu'il en reparte, l'état n'est pas celui de ce seul plat, et la règle ordinaire s'applique.

**Ce qui est promis** : un geste suit le repas que *l'autre* téléphone a déplacé. Si son propre téléphone redéplace ce repas avant d'avoir synchronisé le geste, celui-ci peut rester en arrière (limites dans [data-model.md](data-model.md)). Le dernier geste gagne donc quel que soit l'ordre d'arrivée (à l'exception des heures renouvelées, voir les limites dans [data-model.md](data-model.md), « Déplacer un repas, ou en échanger deux »), et un magasin choisi des deux côtés va dans une copie. Une version mise de côté sur un article **suit le plat elle aussi** (`moveStateCopies`) : la trier agit sur l'article du repas d'arrivée. Ce que les déplacements ont eux-mêmes recopié n'est pas un geste, et ne conteste rien ; le choix d'origine, lui, compte dans tous les repas par lesquels le plat est passé (`gesturesOnState`). Déplacer une copie n'est pas un geste non plus : ce n'est pas inscrit au journal, et ne fait pas revenir une copie que l'autre trie pendant ce temps.

**Un plat remis à la place d'un repas déplacé** (#198, `buyAgain` dans `push.ts`). Le premier repas garde les lignes d'état du plat parti. Quand un téléphone y remet le même plat, le serveur efface les marques de ses articles (`marksToTakeOff`) si la dernière suppression de cette ligne **que ce téléphone a faite ou reçue** porte `movedTo`. Il n'invente aucune heure : la marque et son heure redeviennent vides, donc tout vrai geste passe devant.

- **Rien n'est effacé** si le plat avait été simplement retiré, si c'est un déplacement ou son « Annuler » qui le ramène (la suppression de l'autre ligne est dans le même envoi, à la même heure), ou si le téléphone n'avait pas reçu le déplacement.
- **Un geste de l'autre que ce téléphone n'avait pas reçu reste**, comme s'il arrivait après : le résultat est le même dans les deux ordres.
- **Le déplacement annulé sans avoir vu l'effacement** : le téléphone voit encore les articles pris au départ, et n'écrit rien pour eux. Le serveur y remet donc les gestes du plat qui revient, là où il n'y en a aucun ou qu'un plus ancien (`marksToPutBack`) : le dernier geste de chaque article, comme sur le téléphone.
- Ces écritures sont au journal, avec une raison (`to_buy_again`, `still_bought`), et reviennent au téléphone dans la réponse. Pas de colonne, pas de migration, pas de changement de protocole : la règle vaut pour un téléphone pas à jour, et l'ancien serveur, après un rollback, lit ces lignes comme les autres.

`movedTo` est vérifié : un identifiant, une ligne de `meal_dishes` existante, un autre repas, le même plat. Sinon il est ignoré, la suppression reste ordinaire et l'envoi continue. **Sans `movedTo`, aucun cas ne change.** Un geste ordinaire ne coûte rien de plus : la version du dernier déplacement est lue une fois par envoi (`lastMoveVersion`), et rien n'est cherché pour une mutation dont la `knownVersion` la contient. **« Annuler » dans la liste, après un déplacement reçu entre-temps**, écrit encore sur la ligne du premier repas : l'appareil l'envoie avec une `knownVersion` d'avant le départ du plat (`write.ts`), et le serveur la fait suivre comme les autres. Testé dans `conflicts.pgtest.ts` (« a dish moved while its articles are used elsewhere ») et `two-devices.pgtest.ts` (« a meal moved to another slot », dont des suites de gestes au hasard, et le scénario du magasin, dans les deux ordres d'envoi : un téléphone hors ligne qui n'utilise que la liste, l'autre qui change la semaine).

| L'un déplace le repas hors ligne, l'autre… | Résultat | À trier |
|---|---|---|
| le déplace vers un autre créneau | les plats sont dans les deux créneaux | un texte libre ou la note, s'il y en a |
| le déplace vers le même créneau, ou fait le même échange | une seule fois | rien |
| déplace un autre repas vers le même créneau libre | les deux repas y sont | rien |
| ajoute un plat, au départ ou à l'arrivée | il reste où il a été ajouté | rien |
| retire de l'arrivée le même plat, qui y était déjà | le plat y reste (`claimDestination`) | la suppression |
| retire un plat | le plat reste, à l'arrivée | rien |
| coche, passe en pas urgent, retire de la liste ou change de magasin un article | le geste suit le repas | rien |
| corrige un texte libre ou la note | déplacé et corrigé | rien |
| écrit une note dans le créneau d'arrivée | les deux notes y sont | rien |
| retire un texte libre ou la note | il reste, à l'arrivée | la suppression |
| le déplace aussi, puis annule | le repas est au départ et à l'arrivée | la suppression, pour chaque plat des deux côtés |

**Trier un conflit** est une écriture ordinaire : supprimer la ligne, ou retirer sa mention (voir « Trier un conflit » plus bas).

`knownVersion` est le curseur de l'appareil au moment du geste, lu dans la transaction de l'écriture. Sans lui, supprimer un plat après avoir reçu les ingrédients ajoutés par l'autre personne passerait pour un conflit.

## Côté appareil

### Un cycle

1. **Push** : la file part par lots de 200, dans l'ordre de `seq` ; un lot s'arrête avant le déplacement d'un repas qui n'y tiendrait pas entier (`nextBatch`). À chaque réponse, dans une transaction : les mutations traitées quittent la file, les lignes concernées prennent l'état du serveur, puis les mutations encore en attente sur ces lignes sont **rejouées** par-dessus.
2. **Pull** : page par page depuis le curseur. Les lignes reçues remplacent les lignes locales, les mutations en attente sont rejouées, le curseur avance. Une ligne reçue ne remplace jamais une version plus récente.

L'état local est donc toujours « l'état du serveur, plus les mutations en attente », sauf pour une ligne illisible (voir plus bas). Rien de ce que le serveur envoie ne crée de mutation. Les lignes créées par l'appareil sans le serveur (catégories de départ) sont remplacées par celles du serveur au premier pull : c'est ainsi qu'un appareil resté sur une version qui pose encore Normal et Long les perd, puisque le serveur les a supprimées (migration `0007`).

Un cycle à la fois par appareil, tous onglets confondus (Web Locks). Un échec, quel qu'il soit, laisse la file intacte.

**Taille d'un lot (#253).** Après un `413`, un `500` ou un `504`, qui peuvent venir de la taille du lot, le lot suivant est deux fois plus petit, jusqu'à une mutation ; après chaque lot accepté, il double, jusqu'à 200. Il rétrécit aussi après un envoi abandonné faute de réponse : sur un réseau lent, un gros lot peut demander plus que la limite, et repartirait sinon pareil sans jamais arriver. Un `503`, un `429` ou une panne de réseau ne changent rien. La taille n'est gardée qu'en mémoire : au lancement, elle repart de 200. Un déplacement de repas part toujours entier, même quand il dépasse le lot réduit : seul un déplacement de plus de 200 mutations est coupé.

**Requête sans réponse (#322).** Une requête, push ou pull, qui n'a pas reçu toute sa réponse au bout de **30 secondes** est abandonnée (`SYNC_REQUEST_TIMEOUT`, `engine.ts`) : un téléphone peut afficher un réseau où rien ne passe. C'est une panne de réseau comme une autre : état « hors ligne », rien n'est vidé ni verrouillé, et la synchro repart au déclencheur suivant.

- **Le serveur a pu appliquer l'envoi, ou le recevoir plus tard.** Le renvoyer est sans effet : chaque mutation est reconnue à son identifiant dans le journal, sous le verrou des pushes, et un envoi est toujours le début de la file, dans l'ordre. `two-devices.pgtest.ts` le joue pour des coches, un repas déplacé, un plat modifié et un article supprimé.
- **Une réponse tardive n'est jamais lue** : ni ses lignes, ni un refus de session.
- **Au réveil du téléphone.** Une page mise en veille n'exécute rien, et un minuteur peut reprendre là où il s'était arrêté, sans compter la veille. Au retour au premier plan, le moteur compare donc l'heure de départ de la requête à celle de l'appareil : trop vieille, elle est abandonnée et une nouvelle synchro part aussitôt.
- **Dans les traces**, le span de l'appel porte `app.timed_out` quand aucune réponse n'a commencé à arriver. Une réponse interrompue en route est abandonnée aussi, mais son span était déjà fini : elle n'est pas comptée.

### Ligne illisible

Chaque ligne reçue est lue seule (`readRows`, `protocol.ts`), dans la réponse d'un pull comme dans celle d'un push (#219). Une ligne que cette version de l'application ne sait pas lire ne bloque ni les autres, ni le curseur, ni la file de mutations. Si le reste de la réponse est illisible (curseur, résultats), rien n'est pris et la synchro est en erreur.

- **Mise de côté** : elle n'est pas écrite dans la base locale. Sa table, son identifiant, sa version et la colonne refusée sont notés dans `meta` (`unreadableRows`), dans la transaction qui applique la réponse. L'appareil garde la dernière version qu'il a su lire, ou n'a pas la ligne. Une déconnexion efface cette liste avec le reste.
- **Modifiée entre-temps** : l'appareil envoie comme `baseVersion` la version qu'il a lue. Le serveur voit donc que le geste a été fait sans connaître la suite, et la règle de conflit s'applique : rien n'est écrasé.
- **Récupérée** dès que le serveur en envoie une version lisible. En plus, à chaque lancement, une seule fois, le premier pull repart de la plus ancienne ligne mise de côté (`rereadUnreadableRows`) : une mise à jour de l'application suffit alors. Le curseur, lui, ne recule pas.
- **Visible** : l'indicateur dit « À jour, sauf 1 élément », et Sentry reçoit un événement par ligne et par version, avec la table, la colonne et la version. Jamais une valeur, ni l'identifiant de la ligne.

Limites acceptées :

- Si la ligne illisible est un ingrédient que l'autre personne vient d'ajouter, supprimer son plat ne crée pas de mention de conflit : le curseur dit que l'appareil a reçu cet ingrédient.
- Un geste que le serveur a refusé sur une telle ligne reste affiché jusqu'à ce qu'elle soit relue.

### Déclencheurs

Au lancement ; au retour du réseau (`online`) ; au retour au premier plan (`visibilitychange`) ; après chaque écriture (800 ms après la dernière, pour envoyer une rafale en une fois) ; toutes les 30 secondes tant que l'écran est visible. Rien ne tourne en arrière-plan : une application web ne le peut pas sur iPhone. Les vérifications périodiques s'arrêtent quand l'écran n'est pas visible, et quand l'appareil est verrouillé ou l'application à mettre à jour. Le moteur suit le verrou dans `meta` : une reconnexion dans un autre onglet relance la synchro.

### État affiché

`useSyncState()` (`src/lib/sync-status.ts`) donne `{ status, failure, pendingCount, unreadableCount, conflictCount }`.

| `status` | Quand | Indicateur |
|---|---|---|
| `syncing` | Un cycle est en cours ; c'est aussi l'état avant la fin du premier. | « Synchronisation… » |
| `synced` | Le dernier cycle a réussi. | « À jour », « n modifications en attente » si la file n'est pas vide, ou « À jour, sauf n éléments » s'il reste des lignes illisibles |
| `offline` | Pas de réseau, serveur injoignable, ou sans réponse au bout de 30 secondes. | « Hors ligne » |
| `error` | Le serveur a répondu qu'il ne peut pas synchroniser. `failure` vaut `outdated` (application trop ancienne) ou `server`. | « Synchronisation impossible », ou « Mise à jour requise » |
| `locked` | L'appareil est verrouillé (jamais connecté, déconnecté, ou session refusée) : rien n'est demandé au serveur. | Aucun : la coque se ferme aussitôt |

Une vérification périodique qui ne trouve rien à envoyer depuis l'état « à jour » ne change pas l'état : l'indicateur ne clignote pas toutes les 30 secondes.

### Conflits à trier

`src/lib/local-db/conflicts.ts` : un conflit à trier est une ligne **vivante** qui porte une mention.

- `useConflictCount()` : le compteur global, affiché par la coque à côté de l'état de synchro (`ConflictCounter`). Il lit un index, pas les tables.
- `useConflicts()` : la liste, la plus récente d'abord. Chaque entrée donne `table`, `kind` (`edit` ou `delete`), `row` (la ligne qui porte la mention), `original` (pour une copie, la ligne d'origine ; `null` sinon), `by` (compte de l'auteur), `byName` (son prénom, `null` tant qu'aucun pull ne l'a donné) et `at` (heure de son geste).

Le prénom à afficher dans la mention vient de la session qui synchronise (`displayName`, voir `members` plus haut) : `useMemberNames()` le donne pour n'importe quelle ligne (`conflictBy`), `useConflicts()` le joint à chaque conflit. Les comptes sont les membres déclarés dans `AUTH_MEMBERS`, un par adresse (voir [auth.md](auth.md)) : il n'y a pas de table des comptes, et `members` garde le prénom de chacun, écrit à chaque connexion et à chaque pull.

### Trier un conflit

L'écran `/conflits` (`src/features/conflicts/`) liste tous les conflits, toutes tables confondues ; le compteur de la coque y mène. `resolveConflict` (`src/lib/local-db/resolve.ts`) écrit chaque choix en **une seule écriture ordinaire** (`write`), synchronisée comme les autres :

| Conflit | Choix | Écriture |
| --- | --- | --- |
| Modification, l'original vit | Garder la version en place | Supprimer la copie. |
| | Garder l'autre | Reporter sur l'original les champs métier de la copie qui diffèrent (jamais l'état coché), puis supprimer la copie. Ingrédients, catégories et repas restent sur l'original. |
| | Garder les deux | Retirer la mention de la copie, qui devient une ligne ordinaire. |
| Suppression (mention sur la ligne elle-même) | Garder | Retirer la mention. Pour un plat fusionné (#275), oublier aussi la fusion. |
| | Supprimer | Supprimer la ligne comme son écran le ferait (un plat quitte aussi ses repas à venir ; un plat fusionné les laisse au plat gardé, #275). |
| Copie dont l'original a été supprimé depuis | Garder | Retirer la mention ; pour une table à identifiant dérivé, ramener l'original avec les valeurs de la copie. |
| | Ne rien garder | Supprimer la copie. |

« Garder les deux » n'existe pas pour les tables dont l'identifiant est dérivé (`dishCategories`, `mealDishes`, articles `planned`) : la copie ne peut pas devenir une ligne ordinaire, le serveur n'accepte que l'identifiant déterministe. Il n'existe pas non plus pour la note d'un repas, qui n'en a qu'une. Il n'est pas proposé non plus pour un article régulier dont les deux versions ont le même nom (deux magasins) : la liste montrerait deux fois le même article.

Le serveur n'accepte jamais qu'un appareil **pose** une mention : un choix ne se défait donc pas par une écriture inverse. L'écran attend que le message « Annuler » disparaisse (8 s, Échap, choix suivant, écran quitté ou application mise en arrière-plan) pour écrire ; la carte et le compteur ne montrent plus ce conflit dès le choix, et jusqu'à ce que la base locale ne l'ait plus, pas seulement jusqu'au début de l'écriture : sinon il reparaîtrait un instant (`src/lib/pending-resolutions.ts`, mémoire de l'onglet seulement : un choix jamais écrit redevient un conflit à trier ; un choix annulé, impossible à écrire ou qui ne s'applique plus le fait réapparaître). Le compteur se calcule sur les clés des conflits (`useConflictKeys`), tirées de la même lecture que les cartes : lues à part, elles arrivaient avant les lignes, et la carte tout juste triée reparaissait un instant (#249). Si le conflit a été trié entre-temps, sur un autre onglet ou par une synchro, l'écriture n'a pas lieu.

Deux appareils qui trient le même conflit différemment hors ligne ne perdent rien : la règle de conflit s'applique à ces écritures comme aux autres, par exemple une suppression de la copie croisée avec son maintien redevient un conflit de suppression à trier (`src/lib/sync/two-devices.pgtest.ts`).

## Tests

- `pnpm test:db` (Postgres réel) : `src/server/sync/conflicts.pgtest.ts` couvre chaque ligne du tableau de cas de l'ADR § 6.2 ; `push.pgtest.ts` l'ordre, l'idempotence, les rejets et la transaction unique ; `pull.pgtest.ts` le curseur et la pagination ; `http.pgtest.ts` les routes et leurs limites ; `src/db/bounded.pgtest.ts` les délais SQL et leur fin avec la transaction ; `src/lib/sync/two-devices.pgtest.ts` deux appareils de bout en bout (store local, moteur, routes, Postgres).
- `pnpm test` : le moteur avec un serveur simulé (`src/lib/sync/engine.test.ts`), le garde (`src/server/auth/session.test.ts`), les conflits à trier et leur tri (`resolve.test.ts`, `src/features/conflicts/`), l'indicateur.
- `pnpm test:e2e` (build de production) : `e2e/conflicts.spec.ts` suit le compteur jusqu'à l'écran et trie un conflit ; sans session, les routes refusent tout ; le service worker ne met rien de l'API en cache. `e2e/two-devices.spec.ts` suit des coches faites sans réseau sur un téléphone jusqu'à la liste ouverte sur l'autre, puis d'autres faites pendant que le serveur ne répond plus. Ces tests, la connexion, la synchro qui la suit et le verrou (`e2e/auth.spec.ts`, `e2e/lock.spec.ts`) ont besoin de `DATABASE_URL` ; les autres tests partent d'un appareil connecté dont la synchro est coupée (voir [auth.md](auth.md), « En développement et en test »).

## En développement

L'application a besoin de Postgres et d'une connexion, en développement aussi : `DATABASE_URL` dans `.env.local`, `pnpm db:migrate`, `pnpm db:seed`, puis se connecter avec une adresse de `.env.local` (transport `capture`, code dans `.mail-outbox/`). Les données de démonstration arrivent alors par la synchro. Sans base, la connexion répond « Envoi impossible pour le moment » et l'application reste verrouillée.
