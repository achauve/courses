# Modèle de données

Tickets #9 et #37. Ce document décrit le modèle partagé entre l'appareil (base locale Dexie) et le serveur (Postgres), tel qu'il découle de l'[ADR 0001](adr/0001-offline-sync.md), puis la façon dont un écran lit et écrit ces données : c'est le **contrat des tickets de fonctionnalités** (voir [Lire et écrire depuis un écran](#lire-et-écrire-depuis-un-écran)). La synchronisation est décrite dans [sync.md](sync.md), la connexion dans [auth.md](auth.md).

## Où se trouve quoi

| Emplacement | Rôle |
|---|---|
| `src/lib/model/tables.ts` | Catalogue des tables synchronisées : colonnes, types, références, règle de conflit par champ. Source unique dont dérivent ou contre laquelle sont vérifiés les trois autres. |
| `src/lib/model/schema.ts` | Schémas de validation (Zod) et types TypeScript des lignes, communs au client et au serveur. |
| `src/lib/model/ids.ts` | Identifiants aléatoires et identifiants déterministes. |
| `src/lib/model/shopping-list.ts` | Calcul de la liste de courses à partir des repas. |
| `src/lib/model/demo-data.ts` | Données de démonstration. |
| `src/lib/model/positions.ts` | Ordre d'affichage par positions fractionnaires. |
| `src/lib/model/categories.ts` | Teinte d'une nouvelle catégorie. |
| `src/lib/local-db/hooks.tsx` | **Seul fichier qu'un écran importe** : lectures réactives et accès aux écritures. |
| `src/lib/local-db/shared-reads.ts` | Ce que les écrans ont lu, partagé et gardé en mémoire ; vidé au verrouillage. |
| `src/lib/local-db/store.ts` | Écritures : une fonction par geste du foyer. |
| `src/lib/local-db/meals.ts` | Déplacer ou échanger un repas, et « Annuler ». |
| `src/lib/local-db/queries.ts` | Lectures : fonctions pures sur une photographie de la base, et types des vues. |
| `src/lib/local-db/write.ts`, `mutations.ts` | Transaction d'écriture et file de mutations. |
| `src/lib/local-db/db.ts`, `init.ts`, `instance.ts` | Schéma Dexie (généré à partir du catalogue), contenu de départ, instance de l'application. |
| `src/db/migrations/` | Migrations SQL de Postgres. |
| `src/db/` | Exécution des migrations, insertion des données de démonstration. |

Les lignes portent les mêmes noms de propriétés en camelCase dans la base locale, dans le code et dans les échanges de synchro ; seul Postgres utilise le snake_case, par conversion mécanique (`defaultStoreId` ↔ `default_store_id`).

## Tables

| Table (Postgres) | Champs métier | Identifiant |
|---|---|---|
| `categories` | `label`, `color` (une des six teintes : `sage`, `sand`, `clay`, `sky`, `plum`, `honey`), `icon` (pictogramme facultatif : `zap`, `clock`, `hourglass`, `snowflake`, `leaf`, `flame`, `star`, `users`, `soup`, `carrot` ; voir « Pictogrammes » plus bas) | Aléatoire ; déterministe pour le jeu initial (Rapide, Froid ; Normal et Long jusqu'au ticket #81). |
| `dishes` | `name`, `recipe_url` (lien facultatif vers la recette, voir plus bas), `course` (`starter`, `main` ou `dessert` : entrée, plat ou dessert ; `main` par défaut), `default_store_id` (facultatif : magasin du plat tant qu'il n'a pas d'ingrédient, #124) ; `merged_into` (facultatif : le plat qui le remplace une fois fusionné, #275) | Aléatoire. |
| `stores` | `label`, `position` (ordre d'affichage) | Aléatoire. |
| `regular_items` | `label`, `store_id` (facultatif), `position` et `position_chosen_at` (ordre du foyer, jamais vides) : ce que le foyer rachète souvent (#164, voir « Articles réguliers ») | Déterministe **à la création seulement** : libellé normalisé (`regularItemId`). |
| `dish_categories` | `dish_id`, `category_id` | Déterministe : plat + catégorie. |
| `dish_ingredients` | `dish_id`, `label` (texte libre), `position`, `default_store_id` (facultatif) | Aléatoire. |
| `meal_dishes` | `date` (date civile), `slot` (`lunch` ou `dinner`), `dish_id` ; `created_version`, écrit par le serveur seul (ordre de création, #158) | Déterministe : date + créneau + plat. |
| `meal_notes` | `date`, `slot`, `label` (texte libre : « Restaurant », « Restes ») | Aléatoire. |
| `meal_remarks` | `date`, `slot`, `label` : la note d'un repas (« 6 personnes, invités »), une par repas (#179, voir « La note d'un repas ») | Déterministe **à la création seulement** : date + créneau (`mealRemarkId`). |
| `shopping_items` | `kind` (`planned` ou `manual`), `label`, `meal_dish_id`, `dish_ingredient_id`, `store_id`, `store_overridden`, `checked`, `checked_at`, `not_urgent` et `not_urgent_at` (« pas urgent », #138), `removed` et `removed_at` (retiré de la liste, #159) ; `created_version`, écrit par le serveur seul (ordre de création, #158) | Déterministe pour `planned` (plat du repas + ingrédient) ; aléatoire pour `manual`. |
| `shopping_dishes` | `meal_dish_id`, `store_id` (facultatif), `store_overridden` (rangée à la main, « Sans magasin » compris, #101), `checked`, `checked_at`, `not_urgent`, `not_urgent_at`, `removed`, `removed_at` : l'état, dans la liste, d'un plat planifié sans ingrédient (#91) | Déterministe : plat du repas. |
| `shopping_places` | `store_id` (vide : « Sans magasin »), `label_key` (`normalizeLabel` du libellé), `position` (vide : aucune place), `position_chosen_at` : la place d'un libellé dans un magasin, rangée à la main (#138, voir « Ordre des articles ») | Déterministe : magasin + libellé normalisé (`shoppingPlaceId`). |
| `shopping_orders` | `store_id` (vide : « Sans magasin »), `reset_at`, `reset_chosen_at` : le dernier retour du magasin à l'ordre d'ajout (#138 ; à l'ordre alphabétique avant #158) | Déterministe : magasin (`shoppingOrderId`). |
| `household_settings` | `default_store_id` (facultatif), `default_store_chosen_at`, `plan_length` (facultatif, de 1 à 31), `plan_length_chosen_at` : les réglages du foyer, une seule ligne (#101, voir « Magasin par défaut » ; #127, voir « Durée de la période prévue ») | Déterministe et fixe (`householdSettingsId`). |

Chaque table porte en plus les colonnes de synchro de l'ADR (§ 6.1) :

| Colonne | Rôle |
|---|---|
| `id` | UUID généré sur l'appareil. |
| `created_at`, `updated_at`, `server_version` | Posés par le serveur ; vides sur l'appareil tant que la ligne n'a jamais été synchronisée. `updated_at` et `server_version` sont renouvelés par un déclencheur à chaque écriture. |
| `deleted_at` | Suppression logique : aucune ligne n'est supprimée physiquement. |
| `created_version` | `meal_dishes` et `shopping_items` seulement (#158, voir « Ordre d'ajout de la liste »). Posé par le serveur à l'insertion, jamais changé ensuite ; vide pour une ligne d'avant la migration `0017` et sur l'appareil tant que la ligne n'a jamais été synchronisée. |
| `conflict_of`, `conflict_kind`, `conflict_by`, `conflict_at` | Marqueur de conflit. Copie d'une modification en conflit : `conflict_kind = 'edit'` et `conflict_of` désigne l'original. Élément conservé malgré une suppression concurrente : `conflict_kind = 'delete'`, sans `conflict_of`. |

Règle de conflit par champ, portée par le catalogue : duplication partout, sauf `checked` et `checked_at`, `not_urgent` et `not_urgent_at`, `removed` et `removed_at` de `shopping_items` et de `shopping_dishes`, `position` et `position_chosen_at` de `shopping_places` et de `regular_items`, `reset_at` et `reset_chosen_at` de `shopping_orders`, et les deux choix de `household_settings` (`default_store_id` et `default_store_chosen_at`, `plan_length` et `plan_length_chosen_at`), où le dernier geste gagne (ADR § 9, point 1). Chacune de ces colonnes nomme dans le catalogue l'horodatage de son geste (`gestureTime`) : les colonnes d'un même horodatage forment un groupe, réglé seul contre sa propre heure. Choisir la durée ne compte donc pas comme un geste plus récent sur le magasin par défaut, ni l'inverse.

### Le lien d'un plat vers sa recette

`dishes.recipe_url` (#92), facultatif : une adresse `http://` ou `https://` de 2 048 caractères au plus, rien d'autre (`isRecipeUrl`, `src/lib/model/recipe-url.ts`). Le schéma Zod la vérifie sur l'appareil et dans le push ; une contrainte de la migration `0010` la vérifie encore dans Postgres. Le formulaire passe ce que la personne tape par `parseRecipeUrlInput` : champ vide, pas de lien ; une adresse sans schéma (`www.example.test/tajine`) est complétée en `https://` ; tout autre schéma (`javascript:`, `data:`, `file:`…) est refusé avec un message ; l'hôte doit contenir un point. Laissé tel quel, le lien enregistré n'est pas réécrit. Rien n'est jamais téléchargé depuis l'adresse, ni par l'appareil ni par le serveur : elle n'est qu'un `href`, posé seulement si `isRecipeUrl` l'accepte (`RecipeLink`).

### Le type d'un plat

`dishes.course` (#93) : `starter`, `main` ou `dessert` (`src/lib/model/courses.ts`), obligatoire. Un plat neuf est un plat (`main`), et la migration `0011_dish_course.sql` fait des plats tous les plats d'avant ; son `default 'main'` reste, pour qu'un serveur de la version précédente puisse encore créer des plats après un retour arrière. Le type filtre l'écran Plats et l'ajout à un repas (`useDishes({ course })`), ordonne un repas (`selectMeals` : entrée, plat, dessert, à type égal dans l'ordre d'ajout ; un texte libre garde sa place parmi les entrées du repas et les plats se rangent autour de lui), et se lit en étiquette à côté des catégories pour une entrée ou un dessert seulement (`showsCourse`) : la plupart des plats sont des plats. Il ne change rien à la liste de courses. Conflit : duplication, comme le nom.

`dishes.default_store_id` (#124), facultatif : le magasin où ranger le plat lui-même dans la liste de courses, tant qu'il n'a aucun ingrédient (voir « Un plat sans ingrédient figure dans la liste sous son nom »). Le formulaire ne le montre que pour un plat sans ligne d'ingrédient ni texte en cours d'ajout ; quand le plat reçoit un ingrédient, la valeur est gardée sans être montrée, et revient si le dernier ingrédient est retiré. La migration `0014_dish_default_store.sql` ajoute la colonne, vide, sans valeur par défaut à retirer plus tard : un serveur de la version précédente crée encore ses plats sans elle. Le formulaire ne l'envoie que si elle a changé, pour qu'annuler la suppression du magasin la rende. Conflit : duplication, comme le nom et le type ; pas de dernier geste gagnant.

### Colonnes ajoutées après la mise en production

Une colonne ajoutée après la mise en production porte `addedLater` dans le catalogue, avec la valeur qu'elle prend quand une création envoyée par un appareil plus ancien l'omet : `null` pour le lien de la recette, le magasin et la fusion d'un plat, `main` pour le type, `false` pour `store_overridden`, `null` pour la durée prévue et son heure, `null` pour « pas urgent » et son heure, `null` pour le retrait de la liste et son heure. Un tel appareil retire la colonne de ce qu'il reçoit (Zod ignore une clé inconnue) et ne l'envoie jamais dans une modification : il ne peut donc ni l'effacer, ni créer de conflit sur elle (le conflit ne porte que sur un champ écrit des deux côtés). Les versions 7, 8, 10, 11, 12, 14 et 17 de sa base locale, une fois l'application à jour, relisent tout le serveur pour retrouver les liens, les types, les magasins de plat, la durée prévue et les fusions qu'il a manqués (voir [sync.md](sync.md)).

## Choix de modélisation

### Un repas n'a pas de ligne propre

Un repas est le couple date + créneau. Il existe dès qu'un plat y est planifié : chaque plat d'un repas est une ligne de `meal_dishes`. Un créneau sans ligne est un créneau sans repas, ce qui rend chaque créneau facultatif sans rien stocker.

Une table `meals` n'aurait eu aucun champ au-delà de sa clé, et aurait créé de faux conflits : une personne retire le dernier plat d'un repas (ce qui supprimerait la ligne du repas) pendant que l'autre, hors ligne, y ajoute un plat. Sans ligne parente, les deux gestes se combinent sans conflit, et « le même créneau rempli des deux côtés » réunit simplement les plats (ADR § 9, point 3). Les entrées en texte libre ont pris ce chemin (#53) : `meal_notes`, à côté de `meal_dishes`.

### Une entrée en texte libre a sa propre table

Un repas peut contenir, à côté de ses plats, des lignes de texte libre (« Restaurant », « Restes », « Chez les parents ») : plusieurs par repas, mêlées aux plats, sans ingrédients ni catégories. Elles sont dans `meal_notes` (date, créneau, libellé), et non dans `meal_dishes` avec un `dish_id` facultatif.

- **Identifiant aléatoire.** Celui d'un plat dans un repas est déterministe (date + créneau + plat) : le même plat ajouté des deux côtés est une seule ligne, et le rajouter restaure la ligne retirée. Pour un texte, c'est le mauvais choix. Deux « Restes » notés hors ligne au même créneau sont deux gestes, gardés tous les deux. Un texte se corrige, ce qui changerait un identifiant tiré du libellé. Une même table aurait porté les deux règles selon que `dish_id` est vide ou non.
- **Règle de conflit ordinaire**, sans exception (voir [sync.md](sync.md#règle-de-conflit)). Ajouts concurrents au même créneau : deux lignes, sans mention. Texte corrigé des deux côtés : une copie en conflit, dans le même repas. Entrée retirée d'un côté et corrigée de l'autre : elle reste, avec la correction, marquée « supprimée par » l'auteur du retrait.
- **Rien à exclure ailleurs.** `meal_dishes` garde sa clé étrangère obligatoire vers `dishes`. La liste de courses (`buildShoppingList`), les repas à venir d'un plat et sa suppression lisent `meal_dishes` seulement, et ignorent donc les entrées libres sans condition nouvelle. La bibliothèque de plats ne les voit pas.
- **Coût** : la lecture d'un repas réunit deux tables. L'ordre d'ajout est celui des plats : heure de création sur le serveur, puis rang dans la file pour ce qui n'est pas encore envoyé.

### Déplacer un repas, ou en échanger deux

`store.meals.move(from, to)` (#180, `src/lib/local-db/meals.ts`), appelé par « Déplacer le repas » dans le menu « … » d'un repas de Menus (`src/features/week/move-sheet.tsx`), porte tout ce que contient un repas dans un autre créneau ; si celui-ci est pris, son contenu fait le chemin inverse. Une seule transaction, qui relit les deux créneaux : ce qui est fait dépend de ce qu'ils contiennent à ce moment, pas de ce que l'écran montrait.

- **Un plat ne change pas de repas** : son identifiant en dérive. Sa ligne est créée dans l'autre créneau (ou rétablie, s'il y a déjà été), puis supprimée du premier. Un déplacement n'est jamais coupé entre deux envois (`nextBatch`, dans `src/lib/sync/engine.ts`) : l'autre téléphone ne voit pas le plat dans les deux repas entre-temps. Seul un déplacement de plus de 200 mutations à lui seul le serait ; la création passe alors d'abord, et l'autre voit un instant le plat deux fois. S'il le retire à ce moment du repas d'arrivée, le plat peut n'être plus dans aucun.
- **L'état des courses suit le plat** : chaque ligne d'état est recopiée pour l'arrivée, **avec l'heure de ses gestes**, dont l'ordre dit si « pas urgent » et le retrait comptent encore. Celles du départ ne sont pas touchées. Un article sans état n'écrit rien.
- **Si l'arrivée garde un état plus récent** d'un passage précédent du plat, le serveur ignorerait la copie (le dernier geste gagne). Si ce qui s'affiche en change, les gestes prennent des heures nouvelles, juste après celles de cet état et dans le même ordre ; pas l'heure du déplacement, qui battrait un achat fait par l'autre entre-temps. Si l'arrivée affiche déjà la même chose avec des gestes plus anciens, la copie est écrite quand même : sinon, un geste de l'autre fait entre les deux l'emporterait sur le dernier.
- **Le même plat dans les deux repas échangés** : rien n'est écrit pour lui, et la liste reste la même. Son état reste attaché à la date.
- **Un texte libre et la note du repas** (`mealRemarks`) gardent leur ligne ; seuls leur date et leur créneau changent. Un créneau qui n'a qu'une note se déplace aussi, et compte comme pris à l'arrivée. La date et le créneau forment **une seule valeur** en deux colonnes (`together` au catalogue) : envoyés ensemble, contestés ensemble (voir [sync.md](sync.md), « Une valeur en plusieurs colonnes »). Une version mise de côté dans le même repas suit son original.
- **« Annuler »** (`undoMove`, avec ce qu'a rendu `move`) refait le chemin inverse pour ces lignes seulement. Les plats retrouvent leurs lignes d'origine, donc leur état et leur ordre d'ajout ; seuls les gestes faits depuis y sont reportés. Un plat ajouté entre-temps reste ; un plat ou un texte retiré ou déplacé de nouveau par l'autre n'est pas touché. Si le même plat a été remis entre-temps dans le premier créneau, il n'y est qu'une fois, avec **le geste le plus récent de chaque article**, qu'il ait été fait pour l'un ou pour l'autre (`mergeState`) ; le magasin reste celui du plat remis.
- **Un plat remis dans un repas qu'il a quitté** (`addDishes`) retrouve sa ligne. S'il en avait été **retiré**, ses articles gardent leur état. S'il était **parti par un déplacement** (#198), ses achats sont partis avec lui : ses articles repartent « à acheter » (ni pris, ni « pas urgent », ni retirés de la liste) et le magasin choisi reste. C'est le serveur qui le fait, à la synchronisation (voir [sync.md](sync.md), « Un plat remis à la place d'un repas déplacé ») : le téléphone n'en sait rien et n'a pas besoin d'être à jour. « Annuler » le déplacement rend les achats d'avant.

Limites connues :

- Le même repas déplacé hors ligne vers deux créneaux est dans les deux, sans mention pour les plats ; un texte libre donne une copie à trier.
- Un plat retiré par l'un pendant que l'autre déplace le repas reste, dans son nouveau créneau, sans mention.
- Quand l'arrivée gardait un état plus récent, un geste de l'autre téléphone plus ancien que cet état perd. Si l'horloge du téléphone avance, le serveur ramène ces heures à la sienne : un article retiré de la liste peut alors y revenir, ou une mention « pas urgent » tomber.
- **Avant la synchronisation, un plat remis à la place d'un repas déplacé montre encore ses anciens achats** (#198) : le téléphone qui vient de le remettre, hors ligne, affiche ses articles « pris » ; ils passent « à acheter » à la synchronisation. Entre les deux, sur ce téléphone :
  - vider les articles pris retire aussi un article de ce plat, s'il paraît pris pour tous ses repas : il ne reviendra pas dans la liste, d'où un risque d'oubli (« Annuler » le rend) ;
  - cocher d'un coup un article prévu dans plusieurs repas n'écrit rien pour ce plat, qui paraît déjà coché : l'article reviendra « à acheter » pour lui ;
  - redéplacer ce plat emporte ses anciens achats.
- **Un plat remis par un téléphone qui n'avait pas reçu le déplacement garde son état** (#198) : pour lui, le plat avait seulement été retiré. Un article déjà pris compte alors pour les deux repas.
- **Un plat remis par un téléphone qui l'avait lui-même retiré pendant que l'autre déplaçait le repas garde aussi son état** (#198), même une fois tout synchronisé : sa dernière suppression à lui est un simple retrait. Un article déjà pris y reste pris, d'où un risque d'oubli.
- **Un article retiré de la liste par l'autre téléphone (« Vider » compris), sans avoir reçu le déplacement, l'est aussi pour le plat remis** (#198) : le geste vaut pour les deux repas, comme un achat. L'article n'apparaît pas pour le plat remis, d'où un risque d'oubli.
- **Changer d'avis sans « Annuler »** (#198) : le repas déplacé, le plat retiré de l'arrivée puis remis à la main au départ. Ses articles repartent « à acheter », alors qu'ils étaient achetés : on peut acheter en double. « Annuler », ou déplacer le repas dans l'autre sens, garde les achats.
- **Un achat compte pour deux repas** quand le plat est dans les deux sans que l'acheteur l'ait su : le repas déplacé puis le même plat remis dans le premier créneau, ou le repas déplacé par chacun vers un créneau différent. Un article de trop marqué pris, sans mention. Selon l'ordre d'arrivée, l'achat peut aussi n'être qu'à un seul des deux : quand l'acheteur a fait lui-même le premier déplacement, et que l'autre a fait le même avant d'en faire un second.
- Un plat retiré puis remis par l'acheteur (« Annuler » ou sélecteur), pendant que l'autre déplace le repas : le plat est dans les deux repas, avec une suppression à trier, et l'achat n'est sûr qu'au premier (il est aussi au second si l'acheteur a envoyé en premier). Trier en supprimant ce plat, ou le retirer de nouveau hors ligne, perd l'achat.
- Un plat retiré par l'un, puis le même plat de nouveau dans ce créneau (remis, ou venu d'un autre jour) : ce que l'autre a fait hors ligne pour le premier compte pour le second. C'est la même ligne.
- **Plusieurs changements pendant la même absence de réseau de l'autre téléphone**, avec le même plat plus d'une fois dans la semaine (#180) :
  - le plat déplacé vers un créneau où il avait déjà été acheté puis retiré, redéplacé, remis dans ce créneau, puis le dernier déplacement annulé : une coche faite en magasin peut être perdue ;
  - le même plat plusieurs jours de suite, tous décalés d'un jour : décocher en magasin l'article d'un jour peut le décocher aussi pour un autre ;
  - le plat remis au départ puis déplacé de nouveau par l'autre, pendant que le premier téléphone, qui n'a pas reçu la réponse du serveur, annule son déplacement : les achats d'avant ne suivent pas l'autre déplacement (#198) ;
  - un article retiré de la liste, une synchronisation, puis « Annuler » dans la liste : si l'autre a déplacé le repas et remis le même plat au départ, ou annulé le déplacement et ajouté le même plat à l'arrivée, l'article ne revient pas pour l'un des deux repas. Le message « Annuler » ne reste que 5 secondes.
- **Téléphone resté sur la première version de l'écran de déplacement** (#208, sans la correction qui l'a suivie) : s'il déplace un repas, remet le même plat au départ, puis touche « Annuler », ce que l'autre a fait pour le repas déplacé est perdu. Le serveur corrige les autres cas pour lui ; celui-ci disparaît à la mise à jour de l'application.
- Un plat qui portait une suppression à trier la perd quand son repas est déplacé : il reste, dans son nouveau créneau.
- Un plat supprimé de Plats par l'autre disparaît aussi du créneau d'arrivée.
- Un même créneau vide rempli hors ligne des deux côtés, chacun avec sa note, puis déplacé par l'un : les deux versions de la note sont au repas d'arrivée, à trier, même celle qui parlait de l'autre repas. Le serveur ne sait pas pour quel plat une note a été écrite. Si les deux notes ont le même texte, il n'y en a qu'une, au repas d'arrivée, sans mention.
- Une carte de trop peut apparaître, sans rien perdre, quand l'un déplace, annule ou redéplace hors ligne pendant que l'autre fait le même déplacement ou choisit un autre magasin : une suppression déjà reprise, ou deux fois le même magasin à trier.
- Un article coché, puis le repas déplacé et ramené par « Annuler » hors ligne, pendant que l'autre déplace ce repas ailleurs : le plat est dans les deux repas, et la coche n'est au second que si l'autre a envoyé en premier.
- **Un geste suit le repas que l'autre téléphone a déplacé. Il peut rester en arrière, sans mention, si son propre téléphone redéplace ce repas avant d'avoir synchronisé le geste** : un article coché pendant que le déplacement de l'autre arrive, ou un « Annuler » dans la liste après un déplacement, puis un nouveau déplacement avant l'envoi. L'article est alors, au dernier repas, comme avant ce geste. Un geste déjà synchronisé suit.
- Un plat qui est dans deux repas après un déplacement croisé, et que l'autre téléphone déplace de nouveau pendant qu'on achète pour les deux : l'achat peut manquer à l'un des deux.
- Un texte ou une note déplacé par chacun vers un repas différent, puis redéplacé deux fois par un téléphone qui n'a rien reçu, en passant par le repas choisi par l'autre : les deux versions finissent au même repas. La carte reste, le repas choisi par l'autre est perdu, pas le texte.
- Après un déplacement, un texte libre, qui garde l'heure de sa création, passe avant les plats ; et les plats, créés dans un même envoi, sont rangés par nom, comme tous ceux qu'on ajoute dans un même envoi.
- Un texte à trier, déplacé par un téléphone qui reçoit la version mise de côté pendant que son déplacement attend encore d'être envoyé : trier avant cet envoi en gardant l'autre version ramène le texte à son ancien créneau.

### Un plat fusionné dans un autre

`dishes.merged_into` (#275, migration `0025_dish_merged_into.sql`), facultatif : le plat qui remplace celui-ci. Une fusion est **deux écritures sur une seule ligne**, quel que soit le nombre de repas : le plat abandonné nomme le plat gardé, puis il est supprimé. Aucun repas n'est réécrit.

**Où on fusionne** (`src/features/dishes/merge-dishes.tsx`) : « Fusionner avec un autre plat » dans le formulaire d'un plat ouvert depuis Plats, ou « Fusionner » dans la barre du tableau avec un ou deux plats cochés. On choisit l'autre plat, puis celui qu'on garde. La confirmation dit ce qui est abandonné et combien de repas changent. Le plat gardé n'est jamais modifié : rien de l'autre n'y est repris.

**« Annuler » est complet** : il retire `merged_into` et la suppression, en une écriture. Le plat revient avec ses repas, ses ingrédients et l'état de ses articles, qui n'avaient pas bougé. Le message reste 5 secondes ; après, plus aucun écran ne défait une fusion.

**Un plat en conflit ne se fusionne pas** : il faut d'abord trier son conflit. Une fusion confirmée alors qu'un des deux plats vient d'être supprimé n'écrit rien, et l'écran le dit.

- **Une seule fonction dit quel plat un repas montre** : `shownDishOf` (`src/lib/model/merged-dishes.ts`), et `shownMealDishes`, qui l'applique aux lignes des repas. Menus, Historique, liste de courses, nombre de repas, « Dernière fois », conflits et import de menus passent par elle. Le test `src/lib/model/meal-reads.test.ts` liste toutes les fonctions qui nomment `mealDishes` : une nouvelle lecture le fait échouer tant qu'elle n'y est pas déclarée, et une lecture déclarée « montre un plat » échoue si elle ne passe plus par cette fonction. Il ne voit pas le code qui parcourt toutes les tables sans les nommer (synchro) : celui-là transporte les lignes sans rien montrer.
- **`mergedInto` ne compte que sur un plat supprimé.** Un plat revenu montre de nouveau ses repas.
- **Fusions à la suite** : A fusionné dans B, puis B dans C : les repas de A et de B montrent C.
- **Les deux plats dans un même repas** : le plat gardé y est une fois, avec sa propre ligne. Le retirer du repas retire toutes les lignes qui le montrent.
- **Le plat fusionné n'est plus nulle part comme plat** : il est supprimé, donc absent de la liste, des filtres et du choix d'un plat. Ses ingrédients et ses catégories restent en base sans être lus.
- **Courses** : les repas à venir demandent les ingrédients du plat gardé. Un article du même nom (`normalizeLabel`) garde ce qui a été fait pour l'autre plat : pris, « pas urgent », retiré, magasin choisi à la main (`joinStates`) ; le geste le plus récent gagne. Les autres articles du plat gardé sont à acheter. Si le plat gardé était déjà dans le repas, seul son propre état compte. Deux plats sans ingrédient partagent l'état du repas : « Pizza » prise, la ligne « Pizza surgelée » qui la remplace est prise.
- **Plat gardé supprimé ensuite** : ses repas à venir le perdent, ceux du plat fusionné aussi ; « Annuler » rend les deux. Les repas passés gardent son nom, « (plat supprimé) ». Supprimé par l'autre appareil pendant la fusion, il reste affiché dans les repas à venir qu'il n'a pas pu retirer, et rien n'est à acheter pour lui, comme tout plat supprimé d'un côté et ajouté à un repas de l'autre.
- **Plat fusionné modifié par l'autre appareil** : il revient avec ses repas, à trier. « Supprimer » refait la fusion et laisse les repas en place ; « Garder » l'oublie. Supprimer ce plat depuis Plats l'oublie aussi : ses repas à venir le perdent, ses repas passés gardent son nom.

Limites connues :

- **Deux fusions croisées** (A dans B sur un téléphone, B dans A sur l'autre, avant de se synchroniser) : les deux plats disparaissent de Plats. Leurs repas montrent chacun le plat pour lequel ils ont été écrits, supprimé, et ses ingrédients ne sont plus à acheter. Rien n'est perdu en base, mais l'application n'a pas d'écran pour rétablir un plat supprimé : il faut recréer le plat et l'ajouter aux repas à venir.
- **Le plat gardé ajouté par l'autre téléphone au même repas pendant la fusion** : sa ligne passe devant, et ce qui avait été pris pour le plat fusionné est à racheter.
- **Téléphone resté sur une version qui ne connaît pas la fusion** : il ne synchronise plus tant qu'il n'est pas à jour (voir [sync.md](sync.md), « Protocole »).

### La note d'un repas

Une phrase sur le repas lui-même (« 6 personnes, invités »), une seule par repas (#179), sous les plats et distincte des textes libres. À l'écran c'est « la note » ; dans le code c'est `mealRemarks`, parce que `mealNotes` désigne déjà les textes libres.

- **Une table à part, pas une colonne.** Un repas n'a pas de ligne propre (voir plus haut), et un texte libre est une ligne du menu : il fait un repas prévu, se propose dans « Déjà noté » et se reprend depuis l'historique. La note, non : un créneau qui n'a qu'une note reste « Rien de prévu », ne compte pas comme un repas et n'entre ni dans la liste de courses, ni dans « Déjà noté ».
- **120 caractères au plus, sur une ligne**, toujours affichés en entier. Vider la note la retire.
- **L'identifiant n'est déterministe qu'à la création** (`mealRemarkId`, tiré de la date et du créneau) : deux téléphones qui écrivent hors ligne la note du même repas créent la même ligne, donc un conflit à trier et non deux notes. Aucun contrôle ne compare l'identifiant à la date et au créneau, ni dans Zod ni dans Postgres, et il n'y a pas d'index unique : déplacer un repas (#180) change la date et le créneau de la ligne, qui garde son identifiant. Ne pas ajouter ce contrôle.
- **Un identifiant tenu par la note d'un autre repas** (déplacée, même retirée depuis) n'est jamais réutilisé : la nouvelle note prend le rang suivant, `mealRemarkId(date, créneau, 1)`, puis 2, etc., le premier dont la ligne n'existe pas ou est déjà à ce repas (`remarkRowOf`, `src/lib/local-db/store.ts`). Le calcul ne dépend que des lignes reçues : deux téléphones qui ont reçu les mêmes tombent sur la même ligne.
- **Une note retirée puis réécrite** au même repas est la même ligne, remise en vie, sans son ancienne mention de conflit.
- **Cas rare : deux notes dans un repas**, quand une note y est déplacée pendant que l'autre téléphone en écrit une. Les deux s'affichent, la plus ancienne d'abord, et chacune s'ouvre, se modifie et se retire.
- **Dans l'historique**, la note est sous les plats, en lecture seule. Un repas ou une semaine qui n'a que des notes apparaît, avec « Aucun repas » pour la semaine. « Reprendre ce repas » ne reprend pas la note.
- **Migration.** `0020_meal_remarks.sql` ajoute la table ; la version 16 de la base locale aussi, et relit le serveur depuis le début pour recevoir les lignes que la version précédente écartait.

### Pictogrammes : une liste fermée côté serveur, tolérée côté appareil

La liste des pictogrammes (`CATEGORY_ICONS`) est fermée sur le serveur : la contrainte `categories_icon_check` (dernière définition : migration `0009`, qui ajoute `carrot`, #95) et le contrôle du push (`invalid_row:icon`), puisque le serveur est toujours la version la plus récente. Sur l'appareil, une ligne de catégorie accepte un pictogramme qu'il ne connaît pas (`storedCategoryIconSchema`) : il le garde tel quel, l'affiche sans pictogramme, et ne l'écrase que si quelqu'un en choisit un autre (renommer la catégorie n'envoie que son nom). Ajouter un pictogramme ne demande donc plus de bloquer les appareils de la version 4 ou suivante. La version 3, qui refusait un pull entier pour un pictogramme inconnu, n'est plus acceptée (`docs/sync.md`, « Protocole »).

### Les menus ne sont pas une entité

C'est la fenêtre de la période prévue à partir d'aujourd'hui sur `meal_dishes` (`windowDates`, `isInWindow`) : 7 jours, ou la durée choisie par le foyer (voir « Durée de la période prévue ») ; l'historique est l'ensemble des lignes plus anciennes, conservées sans limite.

### Liste de courses : calculée, avec un état stocké

**Recommandation : la liste est calculée à la volée ; seuls sont stockés les gestes du foyer.**

La liste est le résultat de `buildShoppingList` : les ingrédients des plats planifiés dans la période prévue, les plats planifiés qui n'ont aucun ingrédient (sous leur propre nom, voir plus bas), plus les articles ajoutés à la main. La table `shopping_items` ne contient que :

- les **articles manuels** (`kind = 'manual'`) : libellé, magasin, état coché ;
- l'**état d'un ingrédient planifié** (`kind = 'planned'`) : une ligne par couple « plat d'un repas + ingrédient », créée la première fois que quelqu'un le coche ou le déplace. Son identifiant est déterministe, donc deux appareils hors ligne qui cochent le même article écrivent la même ligne.

Pourquoi ne pas stocker les articles générés :

- **Période glissante.** La fenêtre avance chaque jour. Des articles stockés devraient être régénérés à minuit et à chaque changement de menu, par un appareil qui peut être hors ligne ; une liste calculée est juste par construction.
- **Pas de données dérivées à tenir à jour.** Ajouter un ingrédient à un plat déjà planifié, renommer un ingrédient, retirer un plat d'un repas : la liste suit sans rien réécrire, donc sans conflit de synchro sur des lignes que personne n'a saisies.
- **Fusion des doublons.** Une ligne de la liste regroupe les ingrédients de même libellé (casse et espaces ignorés, accents significatifs) dans le même magasin, et indique les plats concernés. C'est un regroupement à l'affichage : rien n'est fusionné en base, donc rien n'est à défaire quand un des plats disparaît.
- **État coché correct dans le temps.** L'état est attaché à l'occurrence (ce plat, ce repas), pas au libellé. Des œufs cochés pour la carbonara de mardi restent cochés ; quand une quiche est planifiée jeudi, la ligne « Œufs » redevient à acheter pour cette nouvelle occurrence. Un état attaché au seul libellé resterait coché à tort.

Magasin d'un article : celui de l'ingrédient par défaut ; un article déplacé dans la liste porte `store_overridden = true` et son propre `store_id` (qui peut être vide : « sans magasin »), sans modifier l'ingrédient. Le déplacement vaut pour cette occurrence seulement.

Un article ajouté à la main et coché quitte la liste à la fin du jour où il a été coché (date locale de `checked_at`) : la ligne reste en base, `useShoppingList` ne la montre plus. Un article planifié, lui, quitte la liste avec son repas, quand la fenêtre avance.

Ces lignes restées en base sont la mémoire des articles ajoutés à la main (#139) : rien n'est stocké en plus, et rien n'élague `shopping_items`, ni sur l'appareil ni sur le serveur. Après une déconnexion, ou sur un appareil neuf, la synchro repart du curseur 0 et rend tout l'historique. `selectRememberedItems` (`useRememberedItems`) les lit dans l'instantané : les articles manuels, hors copies de conflit et hors articles supprimés alors qu'ils étaient encore à acheter (une faute de frappe, le plus souvent ; un article supprimé une fois pris a été acheté, puis vidé, #162), réunis par `normalizeLabel`, chacun avec son écriture et son magasin les plus récents (`created_at` ; une ligne pas encore envoyée est la plus récente), les plus souvent ajoutés d'abord. `suggestItems` en tire au plus six pour la saisie, sans casse ni accents (`searchKey`) : début d'un mot d'abord, puis ailleurs, sauf les libellés encore à acheter dans la liste.

### Un plat sans ingrédient figure dans la liste sous son nom

Un plat planifié qui n'a aucun ingrédient vivant (#91) donne une ligne à son nom : il reste à prévoir, même sans liste d'ingrédients (un plat acheté tout prêt, ou pas encore détaillé). Rien n'est écrit quand on l'ajoute à un repas : la ligne est calculée comme les autres.

- **État.** Les mêmes règles qu'un ingrédient planifié : attaché à l'occurrence (ce plat, ce repas), dans `shopping_dishes`, créé au premier geste ; le dernier geste gagne pour l'état coché ; la ligne quitte la liste avec son repas.
- **Magasin.** Son magasin habituel : celui du plat (`dishes.default_store_id`, #124), sinon celui que le foyer a choisi comme magasin par défaut (#101, voir plus bas), sinon « Sans magasin ». Un magasin supprimé ne compte plus, qu'il soit celui du plat ou le magasin par défaut. Un déplacement vaut pour cette occurrence : vers un magasin, `store_id` le désigne et `store_overridden` est vrai ; vers « Sans magasin », `store_id` est vide et `store_overridden` vrai ; vers le magasin habituel, les deux reviennent à vide et faux, et la ligne suit de nouveau le magasin habituel. Le magasin se lit avec `dishLineStore`, dans cet ordre : le rangement à la main de l'occurrence (`store_id`, puis `store_overridden`), le magasin du plat, le magasin par défaut, « Sans magasin ». Changer le magasin du plat n'écrit aucune ligne de liste : les occurrences non rangées à la main le suivent, cochées ou non.
- **Regroupement.** Celui de toute la liste : même libellé (casse et espaces ignorés) dans le même magasin, une seule ligne. Un plat « Lasagnes » sans ingrédient, un article « lasagnes » ajouté à la main et un ingrédient « Lasagnes » d'un autre plat, tous sans magasin, font une ligne, cochée ensemble ; dans des magasins différents, des lignes différentes.
- **Le plat reçoit un ingrédient.** Sa ligne disparaît, ses ingrédients la remplacent, à acheter : l'état coché du plat n'est pas transmis à ses ingrédients (rien ne dit que cocher « Lasagnes » valait pour les feuilles de lasagne). La ligne d'état reste en base : si le dernier ingrédient est retiré, la ligne du plat revient avec son état.
- **Textes libres.** Les entrées en texte libre d'un repas (`meal_notes`) n'entrent jamais dans la liste.

### Magasin par défaut des plats sans ingrédient

Le foyer choisit, dans l'écran Magasins, un magasin par défaut, ou aucun (#101). Il ne vaut que pour les plats planifiés sans ingrédient et sans magasin à eux (#124) : un article ajouté à la main sans magasin et un ingrédient sans magasin habituel restent dans « Sans magasin ».

- **Une ligne de réglages, d'identifiant fixe.** Le choix est la colonne `default_store_id` de l'unique ligne de `household_settings`. Deux appareils qui choisissent en même temps écrivent la même ligne (la création d'une ligne existante est une modification), et le dernier geste gagne, d'après `default_store_chosen_at`, comme pour une case cochée : jamais deux magasins par défaut, jamais de copie de conflit. Une colonne `is_default` sur `stores` aurait permis deux magasins par défaut écrits sur deux lignes différentes, sans conflit à détecter. Un index unique empêche une seconde ligne.
- **La liste reste calculée.** Choisir, changer ou retirer le magasin par défaut n'écrit aucune ligne de liste. Les lignes qui n'ont pas été rangées à la main le suivent, cochées ou non ; une ligne rangée à la main reste où elle a été mise.
- **Magasin par défaut supprimé.** Un magasin supprimé ne compte plus comme magasin par défaut (`selectDefaultStoreId`) : les lignes reviennent dans « Sans magasin », et rien n'est perdu. Le réglage n'est pas effacé : annuler la suppression rend le magasin par défaut. De même pour le magasin d'un plat : supprimé, ses lignes vont dans le magasin par défaut, ou « Sans magasin » ; annuler la suppression les y remet. La confirmation de suppression d'un magasin dit combien de plats sans ingrédient il porte et où ils iront.
- **Regroupement.** Inchangé : un plat rangé dans le magasin par défaut se regroupe avec un article du même nom de ce magasin, plus avec celui de « Sans magasin ». Le texte copié ou partagé suit les mêmes sections.
- **« Sans magasin » à la main.** Avant #101, `store_id` vide voulait dire à la fois « pas déplacée » et « sans magasin ». La colonne `store_overridden` distingue les deux, sans réécrire les lignes d'avant : elles gardent `false`, et celles qui avaient un magasin y restent par leur `store_id`.
- **Appareil resté sur la version précédente.** Il ignore la table `household_settings` qu'il reçoit et retire `store_overridden` des lignes (Zod ignore une table et une clé inconnues) : sa synchro continue, et il range ces plats dans « Sans magasin ». Il n'écrit jamais le réglage ; renommer ou réordonner un magasin n'envoie que le nom ou la position. Ses créations de `shopping_dishes` omettent `store_overridden`, que le serveur remplit (`addedLater`). Un déplacement qu'il fait vers un magasin écrit `store_id`, qui suffit à garder la ligne dans ce magasin.

### « Pas urgent », pour cette liste

Le foyer peut passer un article de la liste en « pas urgent » (#138) : il attend en bas de son magasin, sans compter dans les articles à acheter. Tout article le peut : ajouté à la main, ingrédient d'un plat prévu, plat sans ingrédient.

- **Sur l'occurrence, comme la case cochée.** `not_urgent` et `not_urgent_at` sur chaque ligne d'état (`shopping_items`, `shopping_dishes`), pas sur le libellé : la prochaine liste arrive à acheter. « Passer en pas urgent » écrit `true` sur chaque source de la ligne encore à acheter, en créant au besoin l'état d'un article prévu, comme cocher le fait ; « Remettre à acheter » écrit `false` sur chaque source qui l'a. Les deux colonnes acceptent `null`, sans valeur par défaut dans Postgres (migration `0016`) : `null` veut dire jamais posé, ce que garde une création faite pour un autre geste (elle ne les envoie pas). Une mention n'existe jamais sans son heure : les schémas refusent `not_urgent` sans `not_urgent_at`.
- **Il tombe à l'achat, à la lecture.** `isNotUrgent` (`src/lib/model/shopping-list.ts`) : une source est pas urgente si `not_urgent` est vrai et posé après son dernier geste de coche (`not_urgent_at` postérieur à `checked_at`, ou jamais cochée). Cocher la fait tomber sans autre écriture, même depuis un appareil de la version précédente ; cocher puis décocher aussi : l'article décoché revient à acheter, puisque décocher écrit l'heure du geste dans `checked_at`.
- **Une ligne est pas urgente** si elle n'est pas cochée et si toutes ses sources encore à acheter le sont (`isLineNotUrgent`, décision 9 du client). Une source qui rejoint une ligne pas urgente la fait donc revenir à acheter : un repas ajouté qui redemande l'article, ou un article pas urgent déplacé vers un magasin où le même libellé est déjà à acheter. Déplacé vers un magasin où il n'est pas encore, il reste pas urgent.
- **Déplacement.** La mention est sur les mêmes lignes d'état que le magasin : un article pas urgent déplacé reste pas urgent, sauf s'il rejoint une ligne à acheter (règle précédente).
- **Doublon né d'un conflit.** La copie qu'un conflit met de côté naît sans la mention (`leftOutOfCopy` dans le catalogue, `push.ts`) : c'est une marque de la ligne en place, pas de la version mise de côté. Un geste suivant du même envoi peut la poser sur la copie.

### Retirer de la liste un article du menu

« Supprimer l'article » vaut pour toute ligne de la liste (#159), pas seulement pour un article ajouté à la main : un ingrédient d'un plat prévu, un plat sans ingrédient, une ligne regroupée. Même commande dans la fiche, sans confirmation, avec « Annuler » ; pour un article du menu, la fiche dit « Le plat reste prévu dans le menu. ».

- **Le menu n'est pas touché.** Ni `meal_dishes`, ni `dishes`, ni `dish_ingredients` ne sont écrits : la marque est sur la ligne d'état de l'occurrence, `removed` et `removed_at` (`shopping_items`, `shopping_dishes`), créée au besoin comme pour une coche. Une ligne d'état supprimée (`deleted_at`) veut toujours dire « jamais touché » : c'est pourquoi la marque est une colonne à part. Les deux colonnes acceptent `null`, sans valeur par défaut (migration `0018`) : `null`, jamais posé ; `false`, remis par « Annuler ». Les schémas refusent `removed` sans `removed_at`.
- **Une ligne regroupée** est retirée pour toutes ses sources du moment, prises comprises, en une transaction (`removeLine`, `src/lib/local-db/store.ts`) : une source du menu reçoit la marque, un article ajouté à la main est supprimé comme avant (`deleted_at`, #122). « Annuler » (`restoreLine`) défait exactement cela : `removed = false` à son heure sur chaque source marquée, `deleted_at` vide sur chaque article à la main. C'est une écriture ordinaire, plus récente : l'article reprend sa place (son moment d'ajout n'a pas changé, #158).
- **À la lecture**, `isRemoved` (`src/lib/model/shopping-list.ts`) : une source est retirée si `removed` est vrai et `removed_at` strictement postérieur à `checked_at` et à `not_urgent_at`, s'ils existent. `buildShoppingList` la laisse de côté : elle n'est ni à acheter, ni pas urgente, ni prise, ne compte ni dans la pastille ni dans « N à acheter », et ne compte pas pour le moment d'ajout de sa ligne. Un geste plus récent sur la même source la fait revenir, dans l'état qu'il donne (cocher, décocher, passer en pas urgent ou en sortir), même depuis un appareil de la version précédente ; à la même milliseconde, l'achat et « pas urgent » l'emportent. Un article ajouté à la main n'est jamais marqué : la marque se lit sur les sources du menu seulement.
- **Ce qui le fait revenir à acheter** : une nouvelle occurrence, c'est-à-dire le même plat prévu dans un autre repas (un autre `meal_dish`), ou le même libellé ajouté à la main. Le plat retiré puis remis dans le même repas est la même ligne rétablie (identifiant déterministe) : l'article reste retiré, comme une coche reste. Un déplacement ne le fait pas revenir : le magasin n'a pas d'heure de geste ; le magasin choisi est gardé pour le jour où il revient.
- **Limite connue.** Retiré après un déplacement que le serveur a mis de côté dans une copie (deux magasins choisis hors ligne), le retrait suit la copie : l'article reste affiché, avec un conflit à trier (voir [sync.md](sync.md), « Article du menu retiré de la liste »).
- **Pas de corbeille.** Passé « Annuler », on retrouve l'article en l'ajoutant à la main, en prévoyant le plat dans un autre repas, ou par un geste de l'autre téléphone.
- **Historique et suggestions** : l'historique lit les repas, pas la liste ; la mémoire des articles (#139) ne lit que les articles ajoutés à la main ; une suppression en retire ceux qui étaient encore à acheter.
- **Appareil resté sur la version précédente.** Il retire les deux colonnes de ce qu'il reçoit et montre encore l'article ; il ne les envoie jamais, et ses créations de lignes d'état sans elles ne disent rien de la marque (`addedLater`, `null`). S'il coche l'article après le retrait, la coche est plus récente : l'article revient aussi sur le téléphone à jour.

### Vider les articles pris d'un magasin

« Vider », à droite de « Pris · N », retire de la liste tous les articles pris de ce magasin, ou de « Sans magasin » (#162). Rien ne part tout seul : c'est toujours un geste, sans confirmation, avec un seul « Annuler ».

- **Le même geste que « Supprimer l'article »**, pour plusieurs lignes, en une transaction (`clearTaken`, `src/lib/local-db/store.ts`) : une source du menu reçoit la marque `removed`, un article ajouté à la main est supprimé. Aucune colonne ni règle de plus ; le menu n'est pas touché. « Annuler » est `restoreLine`, une écriture ordinaire, plus récente : les articles reviennent pris, à leur place.
- **Seules les lignes prises en entier** partent, celles que l'écran montre sous « Pris ». Une ligne « Reste pour… » reste. L'état est relu dans la transaction : une ligne décochée entre-temps par l'autre téléphone reste, une source déjà retirée ou supprimée n'est pas réécrite, et « Annuler » ne la ramène donc pas. Comme pour « Supprimer l'article », le retrait d'un article du menu ne compte que s'il est plus récent que la coche : tapé sur un téléphone dont l'horloge retarde, juste après une coche reçue de l'autre, il peut laisser l'article affiché.
- **Où est la commande** : avec les articles pris, donc absente quand ils sont masqués, dans le magasin qu'on ordonne, et dans un magasin « Tout est pris » encore replié.

### Ordre des articles, retenu par magasin

Le foyer range les articles d'un magasin à la main (#138) ; l'ordre est celui du foyer, synchronisé, et retrouvé à la liste suivante.

- **Une place par magasin et par libellé.** `shopping_places` : une ligne par magasin (« Sans magasin » compris) et par libellé normalisé (`normalizeLabel`, la clé qui regroupe déjà les lignes), d'identifiant déterministe : deux appareils qui rangent le même libellé écrivent la même ligne, où le dernier geste gagne. Elle reste après la liste : vider puis remplir la liste retrouve l'ordre. Jamais supprimée ; une place vide n'est aucune place.
- **Lecture.** `placeOf` puis `compareLines` : dans un magasin, les lignes placées par leur place, puis les autres dans l'ordre d'ajout (#158, voir plus bas). Un magasin jamais rangé est dans l'ordre d'ajout. Une copie mise de côté par un conflit prend la place de son libellé.
- **Positions fractionnaires** (`assignPositions`). Un déplacement écrit une place, donc une mutation. Mais chaque geste sur l'ordre (`placeLines`) donne d'abord, dans la même transaction, une place à chaque ligne présente qui n'en a pas, dans l'ordre affiché, articles pris compris : après un geste, l'ordre affiché est l'ordre écrit. Le premier rangement d'un magasin écrit donc une place par ligne présente.
- **Revenir à l'ordre d'ajout** (« Revenir à l'ordre alphabétique » avant #158). Une écriture, quel que soit le nombre de places : `reset_at` sur la ligne du magasin dans `shopping_orders`. Une place choisie avant ne compte plus ; aucune n'est réécrite. Son « Annuler » remet l'heure d'avant (`restoreOrder`) : l'ordre d'avant revient, avec ce qu'un autre appareil a rangé depuis.
- **« Annuler » de « Terminé ».** L'écran garde, pour le rangement de cette fois, la place d'avant de chaque libellé qu'il a écrit (vide pour ceux qui n'en avaient pas), et `restorePlaces` les réécrit, à l'heure du geste. Une place qu'un autre appareil a changée et que ce rangement n'a pas touchée reste.
- **Arrivées.** Rien n'est écrit (#158) : un article ajouté à la main, importé, déplacé vers un magasin ou arrivé par un repas prévu se met après les lignes placées, à son rang dans l'ordre d'ajout ; un libellé qui a déjà une place la reprend. Avant #158, dans un magasin rangé, un article ajouté, importé ou déplacé recevait une place après la dernière (`placeArrivals`), pour ne pas se ranger de A à Z. Ces places écrites en production restent des places, comme si elles avaient été rangées à la main, sans réécriture.
- **Magasin renommé, supprimé.** Renommé : l'identifiant ne change pas, l'ordre reste. Supprimé : ses articles passent dans « Sans magasin » et y prennent les places de « Sans magasin » ; ses places restent en base, sans effet, et reviennent si la suppression est annulée. Un ingrédient renommé est un nouveau libellé, sans place.
- **Appareil resté sur la version précédente.** Il ignore les deux tables et les deux colonnes, et ne les envoie jamais : il montre les articles pas urgents parmi ceux à acheter, de A à Z, et ne peut rien effacer.

### Ordre d'ajout de la liste

Dans chaque magasin et dans « Sans magasin », et dans chaque partie (à acheter, « Pas urgent », pris), les lignes sans place viennent après les lignes placées, dans l'ordre où elles ont été ajoutées à la liste, les plus récentes à la fin (#158).

- **Le moment d'une source.** Un article ajouté à la main : la création de sa ligne. Un ingrédient d'un plat prévu, et un plat sans ingrédient : la création du plat dans ce repas (`meal_dishes`) ; les ingrédients d'un plat se suivent dans l'ordre de sa fiche (`position`), un ingrédient ajouté à la fiche plus tard compris.
- **Pourquoi une colonne.** `created_at` vaut l'heure du début de la transaction, et un push tient dans une seule transaction : tout ce qu'un appareil envoie d'un coup (un import, des articles ajoutés hors ligne, plusieurs plats prévus) a le même `created_at`, lu à la milliseconde. Rien d'autre de synchronisé ne les départage : les identifiants sont aléatoires et `server_version` change à chaque coche. `created_version`, tiré de la séquence des versions à l'insertion (le défaut de la colonne, migration `0017`), suit l'ordre de la file d'un appareil dans un push, et l'ordre des pushes entre deux appareils, que le verrou consultatif sérialise. Rien ne suppose des versions contiguës : le curseur du pull et le journal ne comparent que par « au-dessus de ».
- **Écrite par le serveur seul**, comme `created_at` (`serverColumns` du catalogue, `serverOnlyColumns`) : jamais envoyée par un appareil, refusée dans une mutation (`invalid_fields`), absente des insertions et modifications du serveur, lue par le pull. Une copie de conflit reçoit la sienne à sa création. Une modification, une suppression et un rétablissement (`deletedAt: null`, « Annuler ») ne la changent pas.
- **Tri** (`compareAdded`, `rowMoment`). D'abord les lignes d'avant la colonne, par `created_at` ; puis les lignes synchronisées depuis, par `created_version` ; puis les lignes pas encore envoyées, dans l'ordre de leur création sur l'appareil (le `seq` de leur première mutation en attente, `pendingOrder`). Ensuite la place dans la fiche, le libellé, l'identifiant : le même ordre sur tous les appareils. `buildShoppingList` donne à chaque ligne le rang de sa source la plus ancienne parmi celles qui comptent (`addedRank`) : ses sources non cochées pour une ligne à acheter ou « Pas urgent », toutes pour une ligne prise ; une source retirée de la liste (#159) ne compte pas. Un repas ajouté plus tard ne déplace donc pas une ligne ; un article pris puis ajouté de nouveau va à la fin.
- **Pas encore envoyé.** Une ligne créée hors ligne est à la fin, dans l'ordre de sa création. Une fois envoyée, elle prend son `created_version`, que porte déjà la réponse du push (ses `rows`, enregistrées dans la même transaction qui retire la mutation de la file) : l'ordre tient même si le pull qui suit échoue. Elle ne bouge que si l'autre appareil a envoyé des articles entre-temps.
- **Cas limites.** Un plat retiré d'un repas puis remis dans le même repas est la même ligne rétablie (identifiant déterministe) : ses articles reprennent leur place. Un repas déplacé à un autre jour (#180) est supprimé puis créé ailleurs : de nouvelles lignes, ses articles vont à la fin ; « Annuler » leur rend leur place. Un article supprimé puis rétabli par « Annuler » reprend sa place. Un article déplacé, décoché ou remis à acheter garde son moment. Une copie de conflit d'un article à la main, insérée par le serveur, va à la fin, sur sa ligne à part.
- **Appareil resté sur la version précédente.** Il retire `created_version` des lignes qu'il reçoit (Zod ignore une clé inconnue) et garde l'ordre alphabétique ; il n'envoie jamais la colonne, et ses créations la reçoivent du défaut. La version 13 de sa base locale, une fois l'application à jour, relit tout le serveur.
- **Retour arrière.** La colonne et son défaut restent : le serveur précédent ne la nomme pas, et elle continue d'être remplie à chaque insertion. Ses appareils reviennent à l'ordre alphabétique.

### Articles réguliers

Ce que le foyer rachète souvent (#164) : une liste à part, synchronisée, gérée dans `/courses/reguliers`. Ajouter, modifier ou supprimer un article régulier ne change rien à la liste de courses ; seul « Ajouter » dans le panneau « Articles réguliers » de l'écran Courses y écrit (voir « Faire le point » ci-dessous).

- **Un libellé, un magasin ou aucun, une place.** Ni quantité ni unité. Un magasin supprimé se lit « Sans magasin », sans rien écrire dans l'article : si le magasin revient (« Annuler », conflit trié), l'article le retrouve.
- **Un nom une seule fois**, à la casse et aux espaces près ; **les accents comptent** (`normalizeLabel`, comme la liste de courses) : « Pâte » et « Pâté » sont deux articles. Le store refuse un nom déjà pris.
- **L'identifiant n'est déterministe qu'à la création** (`regularItemId`, tiré du libellé normalisé) : deux téléphones qui ajoutent « Lait » hors ligne créent la même ligne. Un renommage garde l'identifiant, qui ne correspond alors plus au nom. Aucun contrôle ne compare les deux, ni dans Zod ni dans Postgres : ne pas en ajouter, il refuserait tout article renommé. Rajouter un nom dont l'identifiant est tenu par un article vivant renommé depuis donne un identifiant aléatoire.
- **Rajouter un nom supprimé rétablit sa ligne**, avec le magasin choisi cette fois et une place en fin de liste. Ce qui se passe quand l'autre téléphone la supprime au même moment est dans [sync.md](sync.md), « Articles réguliers ».
- **La place est dans la ligne**, avec l'heure de son geste : position fractionnaire, le dernier geste gagne. À égalité (deux ajouts hors ligne), l'identifiant départage, donc les deux téléphones voient le même ordre.
- **Cas rare : deux articles du même nom.** L'un renomme un article en « Yaourts » pendant que l'autre crée « Yaourts » : deux lignes différentes, aucun conflit, les deux restent visibles. L'écran ne se bloque pas : chacun se supprime, se renomme ou change de magasin. Il n'y a pas d'index unique, qui ferait échouer un push.
- **Faire le point.** Le panneau montre chaque article dans l'ordre du foyer, avec son état dans la liste du moment, reconnu au nom (`normalizeLabel`) dans tous les magasins (`checkRegularItems`, `src/features/shopping/regular-check.ts`). De plusieurs lignes du même nom, la première règle qui s'applique compte : à acheter ou pris en partie, « Déjà à acheter », sans case ; « pas urgent » ; pris ; sinon absent, y compris retiré de la liste (#159).
- **« Ajouter » crée des articles ajoutés à la main, et rien d'autre** (`store.shopping.addRegularItems`) : un par nom, chacun dans son magasin, ou dans celui de sa ligne « pas urgent ». Aucune ligne existante n'est écrite : une ligne prise ou « pas urgent » du même nom et du même magasin revient à acheter parce qu'un article à acheter la rejoint (voir « Pas urgent »). « Annuler » supprime ces articles, et la liste se relit comme avant.
- **Les coches ne sont pas des données du foyer.** Elles restent sur l'appareil (`regularChecks` dans la table locale `meta`, avec leur jour), ne sont jamais synchronisées, ne valent que le jour même, et partent dans la transaction qui ajoute les articles. Se déconnecter les efface.
- **Migration.** `0019_regular_items.sql` ajoute la table ; la version 15 de la base locale aussi, et relit le serveur depuis le début pour recevoir les lignes que la version précédente écartait.

### Durée de la période prévue

Le foyer choisit, depuis la vue Menus, sur combien de jours il prévoit : 7, 10 ou 14 jours à partir d'aujourd'hui (#127). Sans choix, 7 jours. Le choix de 15 jours a été retiré (#152).

- **Un réglage du foyer.** `plan_length` sur l'unique ligne de `household_settings`, à côté du magasin par défaut, avec son propre horodatage `plan_length_chosen_at` : la même durée sur tous les appareils du foyer, le dernier geste gagne, sans copie ni mention, indépendamment du magasin par défaut. `planLengthOf` (`src/lib/model/plan-length.ts`) est la seule lecture : 14 pour 15, la durée proposée jusqu'à #152, pour qu'un foyer qui l'avait choisie garde une longue période ; 7 sans ligne, sans choix, ou pour une autre durée que l'écran ne propose pas. « 15 se lit 14 » est une règle de lecture : aucun appareil ne réécrit la ligne de lui-même, elle garde 15 jusqu'au prochain choix. La base et Zod acceptent de 1 à 31 jours, pour qu'une durée ajoutée plus tard ne fasse pas refuser la ligne par cette version.
- **Ce qui suit la durée.** La vue Menus (liste des jours, bande des jours, en-tête), la liste de courses et son en-tête, la pastille de l'onglet Courses, et « Réutiliser » depuis l'historique (les jours où reprendre un repas) : ils lisent `useMeals(today)` ou `useShoppingList(today)` sans durée.
- **Ce qui reste à 7 jours ou à 1 jour.** Le découpage de l'historique en semaines du lundi au dimanche (`useHistory`), et le choix des plats d'un repas, qui lit un seul jour (`useMeals(date, 1)`).
- **Raccourcir ne supprime rien.** Les repas prévus au-delà de la nouvelle durée restent en base, hors de la vue et de la liste ; ils reviennent si la durée s'allonge, et passent dans l'historique une fois leur jour passé. Le panneau le dit sous chaque durée plus courte (« 3 repas prévus après le … restent enregistrés. »), puis le message temporaire le redit, sans confirmation.
- **Appareil resté sur la version précédente.** Il retire `plan_length` et `plan_length_chosen_at` de ce qu'il reçoit et ne les envoie jamais : il montre 7 jours et une liste de courses sans les jours 8 à 14, sans avertissement. Ses créations de la ligne et ses choix du magasin par défaut ne touchent pas la durée (`addedLater`, et une création qui laisse un choix vide n'en dit rien, voir [sync.md](sync.md)).

Une table à part plutôt qu'un article `planned` sans ingrédient : la version précédente de l'application valide chaque ligne reçue, et refuserait un article planifié sans `dish_ingredient_id`, ce qui arrêterait toute sa synchro ; une table qu'elle ne connaît pas, elle l'ignore. Voir `docs/sync.md` (« Protocole »).

Contrepartie : le calcul se fait à chaque affichage, sur quelques dizaines de lignes, et une liste passée n'est pas conservée telle quelle (elle reste recalculable, puisque repas et états sont conservés).

## Lire et écrire depuis un écran

Un écran est un composant client qui importe `@/lib/local-db/hooks` et rien d'autre de la base : ni Dexie, ni `src/db/`, ni appel réseau. Ce fichier réexporte aussi les types des vues et des saisies (`DishView`, `DayMeals`, `MealEntry`, `UpcomingMeal`, `DishInput`, `MealRef`, `Category`, `Store`…), `countPlannedMeals` et les listes `CATEGORY_COLORS`, `CATEGORY_ICONS`. Il lit avec les hooks, écrit avec le store, et se met à jour tout seul.

```tsx
"use client";

import { useDishes, useLocalStore } from "@/lib/local-db/hooks";

export function DishesScreen() {
  const [search, setSearch] = useState("");
  const list = useDishes({ search });
  const store = useLocalStore();

  if (list === undefined) return null; // première lecture en cours
  // list.dishes, list.total ; store.dishes.save({ name, categoryIds, ingredients })
}
```

### Lectures

Chaque hook renvoie `undefined` tant que la première lecture n'a pas répondu, puis une valeur qui suit la base : une écriture de cet écran, d'un autre onglet ou, plus tard, de la synchro redessine les composants concernés.

**Une seule lecture, partagée et gardée en mémoire** (#238, `src/lib/local-db/shared-reads.ts`). La base est lue une fois pour tous les hooks, et la valeur reste en mémoire : un écran ouvert après un autre a ses données dès son premier rendu, sans vide, quelle que soit la taille de la base. La mémoire suit la base, elle ne la remplace pas :

- chaque valeur vient d'un `liveQuery` de Dexie, relancé après toute écriture dans ce qu'il a lu, de cet onglet, d'un autre ou de la synchro ; rien n'écrit dans la mémoire autrement ;
- une valeur n'est gardée que tant que son `liveQuery` tourne : les deux s'arrêtent ensemble. `SharedReadsKeeper`, dans le layout racine, les garde aussi pendant la page de connexion ;
- un appareil verrouillé n'y garde aucune donnée du foyer (`docs/auth.md`). Une nouvelle lecture partagée passe par `householdQuery`, sauf si la page de connexion en a besoin.

`useDish` lit la base à chaque ouverture : un formulaire garde le plat avec lequel il s'ouvre, et la mémoire peut avoir un instant de retard sur la modification qui vient d'être enregistrée.

| Hook | Renvoie | Besoin couvert |
|---|---|---|
| `useDishes({ search?, categoryIds?, course? })` | `{ dishes, total }` : plats triés par nom, chacun avec `course`, `defaultStore` (son magasin s'il est vivant, #124), `categories`, `ingredients` (dans l'ordre, avec `defaultStore`) et `pending` | Liste des plats, choix d'un plat pour un repas. Recherche par nom sans accents ni casse, filtres par catégories (un plat doit les avoir toutes, #154) et par type, combinables ; `total` donne « 3 plats sur 15 ». Changer le filtre ne relit pas la base : pas d'état de chargement entre deux frappes. |
| `useDish(id)` | Le plat, ou `null` s'il n'existe pas ou a été supprimé | Fiche et formulaire d'un plat. |
| `useCategories()` | Catégories dans l'ordre d'affichage des maquettes : celles du jeu initial dans leur ordre (Rapide, Froid, et entre elles Normal et Long pour un foyer qui les a gardées), même renommées, puis les autres par libellé ; avec `color`, `icon` et `dishCount` | Puces de filtre, écran Catégories (« portée par 4 plats »). Les catégories d'un plat (`useDishes`, `useDish`) portent aussi `color` et `icon`, dans le même ordre. |
| `useStores()` | Magasins dans l'ordre d'affichage | Choix du magasin d'un ingrédient, gestion des magasins. |
| `useRegularItems()` | Les articles réguliers dans l'ordre du foyer, chacun avec `store` (`null` sans magasin ou si le magasin est supprimé) et `copies`, les versions mises de côté par un conflit à trier (#164) | Gestion des articles réguliers, panneau « Articles réguliers » et fiche d'article de Courses. |
| `useRegularChecks(day)` | Les articles réguliers cochés ce jour-là sur cet appareil, et de quoi en cocher un (#164) | Panneau « Articles réguliers ». |
| `useStoreUses()` | `{ byStore, none, dishesByStore, regularItemsByStore }` : le nombre d'ingrédients des plats par magasin, ceux sans magasin ou dont le magasin est supprimé, le nombre de plats rangés eux-mêmes dans chaque magasin (#124) et le nombre d'articles réguliers par magasin (#164) | Gestion des magasins, confirmation de suppression. |
| `useMeals(from, length = durée du foyer)` | Un élément par jour de la fenêtre, avec ou sans repas : `{ date, lunch, dinner, items, remarks }`. `lunch` et `dinner` sont les plats de chaque créneau dans l'ordre d'ajout. `items.lunch` et `items.dinner` sont tout le repas, plats et entrées libres mêlés, dans l'ordre d'ajout : `{ kind: "dish", dish, mealDish, pending }` ou `{ kind: "note", note, pending }`. `remarks.lunch` et `remarks.dinner` donnent la note de chaque créneau (#179), `{ remark, pending }` : une au plus, sauf le cas rare de « La note d'un repas ». | Vue Menus ; historique avec une fenêtre passée. `countPlannedMeals(days)` donne le nombre de repas prévus ; un repas qui n'a qu'une entrée libre compte, un créneau qui n'a qu'une note non. |
| `useLastMealDates(today)` | Par plat, le dernier jour avant aujourd'hui où il était dans un repas, quel que soit son éloignement ; un plat jamais mangé est absent | « Dernière fois » dans le choix des plats d'un repas. |
| `useNoteUses(today)` | Les textes libres déjà écrits dans un repas, un par texte (casse et espaces mis à part), le plus récent d'abord : `{ label, lastDate, nextDate }`, avec le dernier jour passé et le prochain jour prévu (`null` sinon). Un texte qui n'est plus dans aucun repas n'est pas donné. | « Déjà noté » dans le choix d'un repas. |
| `useHistory(today, weekCount)` | `{ weeks, hasMore }` : les `weekCount` semaines (du lundi au dimanche) les plus récentes qui ont un repas ou une note avant aujourd'hui, la plus récente d'abord, quelle que soit leur ancienneté. Chaque semaine : `{ monday, until, current, days, mealCount }`, `days` ne gardant que les jours qui ont un repas ou une note (au format de `useMeals`), `mealCount` ne comptant que les repas ; la semaine en cours s'arrête à hier. `hasMore` dit s'il reste des semaines plus anciennes. | Historique : augmenter `weekCount` affiche les semaines précédentes. Un plat supprimé depuis reste dans les repas passés, avec son `deletedAt`. |
| `useUpcomingMeals(dishId, today)` | Les repas `{ date, slot }` où le plat est prévu à partir d'aujourd'hui inclus, dans l'ordre, quel que soit leur éloignement | Confirmation de suppression d'un plat : ce sont exactement les repas dont `store.dishes.remove(id, { today })` le retire (même règle, `isUpcoming`). |
| `usePlanLength()` | La durée de la période prévue, en jours (`planLengthOf`) : 7 sans choix | Vue Menus, en-tête de la liste de courses. |
| `useShoppingList(from, length = durée du foyer)` | `{ lines, sections, remainingCount }` : les lignes de `buildShoppingList`, les mêmes rangées par magasin (dans l'ordre des magasins, « sans magasin » en dernier), et le nombre de lignes restant à acheter. Chaque ligne dit en plus si un de ses articles attend d'être envoyé (`pending`), le magasin habituel de l'ingrédient (`usualStoreId`, absent pour un article manuel), le magasin d'origine d'une ligne déplacée (`movedFrom`) et l'article manuel qu'elle porte (`manualItem`). Les articles manuels cochés avant `from` n'y sont plus | Liste de courses, pastille de l'onglet Courses. |
| `useMemberNames()` | Prénoms des personnes qui synchronisent, par compte : `{ [conflictBy]: "Camille" }`. Vide avant la première synchro | Mention d'un conflit, « Conflit · Camille, 18/12 à 19:42 ». |
| `usePendingChangeCount()` | Nombre de modifications faites sur cet appareil et pas encore envoyées | Indicateur de synchro (déjà branché dans la coque), bandeaux « Vos 2 modifications… ». |

Règles communes aux lectures :

- **Les lignes supprimées n'apparaissent pas**, ni les enfants d'une ligne supprimée : une catégorie supprimée disparaît des plats, un magasin supprimé vaut « sans magasin » (ingrédients et liste de courses). Seule exception : un repas passé garde un plat supprimé (`entry.dish.deletedAt` est alors renseigné), pour que l'historique reste lisible. Un plat fusionné n'y est jamais : le repas montre le plat gardé (#275).
- **Les copies en conflit apparaissent**, juste après leur original (`conflictOf`, `conflictKind`, `conflictBy`, `conflictAt` sont sur chaque ligne) : l'écran compose la mention, comme le prévoit l'ADR § 6.2.
- **`pending`** (plats, plats d'un repas) est vrai tant qu'une modification du plat, de ses catégories ou de ses ingrédients attend d'être envoyée : c'est la petite flèche « en attente d'envoi » des maquettes.
- Les dates sont des dates civiles `"AAAA-MM-JJ"` ; `toCivilDate(new Date())` donne aujourd'hui.

### Écritures

`useLocalStore()` renvoie le store. Chaque fonction est **un geste** : elle valide, écrit toutes les lignes concernées et met leurs mutations en file dans une seule transaction, puis rend la main. Si une valeur est refusée (libellé vide ou de plus de 120 caractères, identifiant inconnu), la fonction rejette (`ZodError`, `RowNotFoundError`) et **rien** n'est écrit : valider le formulaire avant avec les schémas `…FieldsSchema` de `src/lib/model/schema.ts`.

| Fonction | Effet |
|---|---|
| `store.dishes.save({ id?, name, course?, recipeUrl?, defaultStoreId?, categoryIds, ingredients }, opened?)` | Crée le plat (sans `id`) ou l'enregistre tel que le formulaire le présente : nom, type (absent : un plat neuf est un plat, une modification garde le sien), lien de la recette (`null` le retire ; absent, une modification garde celui du plat), magasin du plat sans ingrédient (même règle que le lien), catégories, lignes d'ingrédients `{ id?, label, defaultStoreId }` dans l'ordre voulu. Une ligne absente de la liste est supprimée. Seul ce qui a changé est écrit. Avec `opened`, le plat tel que la fiche le montrait, « changé » veut dire différent de cela : ce qui est arrivé de l'autre appareil entre-temps n'est ni écrasé ni supprimé ([sync.md](sync.md), « Un formulaire resté ouvert »). Renvoie l'identifiant du plat. |
| `store.dishes.remove(id, { today?, opened? })` | Supprime le plat et le retire des repas à partir d'aujourd'hui ; les repas passés le gardent. Avec `opened`, comme pour `save` : un plat changé entre-temps sur l'autre appareil est gardé, marqué. |
| `store.dishes.addCategory(dishIds, categoryId)`, `.removeCategory(dishIds, categoryId)`, `.setCourse(dishIds, course)`, `.removeMany(dishIds, { today })` | Actions en lot du mode Tableau (voir plus bas). Un seul geste pour tous les plats ; un plat qui ne changerait pas n'est pas écrit, un plat supprimé entre-temps est laissé de côté. Renvoient `{ count, changes }` : le nombre de plats vraiment changés et de quoi annuler. `removeMany` suit la règle de `remove`, plat par plat. |
| `store.dishes.undo(changes)` | « Annuler » d'une action en lot, en un geste (voir plus bas). |
| `store.dishes.merge(dishId, keptId, opened?)`, `.undoMerge(merge)` | Fusionne le premier plat dans le second (#275, « Un plat fusionné dans un autre »), et l'annule. Renvoie ce que « Annuler » reprend, ou `null` si l'un des deux n'est plus là ou attend d'être trié : rien n'est alors écrit. Avec `opened`, comme pour `remove` : un plat changé entre-temps sur l'autre appareil revient, marqué. |
| `store.categories.create({ label, color?, icon? })`, `.rename(id, label)`, `.update(id, { label?, color?, icon? }, opened?)`, `.remove(id, opened?)` | Sans `color`, une nouvelle catégorie reçoit la teinte la moins utilisée par les catégories vivantes (la première de la palette à égalité) ; sans `icon`, aucun pictogramme. Supprimer une catégorie ne supprime aucun plat. |
| `store.stores.create({ label })`, `.rename(id, label, opened?)`, `.move(id, index)`, `.remove(id, opened?)` | Un magasin créé se place en dernier ; `move` le met à l'indice voulu de la liste de `useStores()` en n'écrivant que lui. |
| `store.regularItems.create({ label, storeId })`, `.update(id, { label?, storeId? }, opened?)`, `.move(id, index)`, `.remove(id)`, `.restore(id)` | Articles réguliers (#164). `create` place l'article en dernier et rétablit un nom supprimé ; il renvoie l'identifiant, ou `null` si le nom est pris. `update` renvoie `false` si le nouveau nom est pris ; garder son propre nom n'est jamais refusé, même si un autre article le porte. `move` met l'article à l'indice voulu de `useRegularItems()`. `restore` est le « Annuler » d'une suppression : même place, même magasin ; il renvoie `false`, sans rien écrire, si un autre article a pris le nom entre-temps. |
| `store.settings.setPlanLength(length)` | Choisit la durée de la période prévue (7, 10 ou 14 jours), avec l'heure du geste. Une durée déjà enregistrée n'écrit rien, et 7 sans choix non plus ; la comparaison se fait avec la valeur stockée, pas avec la durée lue : choisir 14 sur un 15 enregistré écrit 14 (#152) ; sans ligne de réglages, la crée avec un magasin par défaut vide, que le serveur ne prend pas pour un choix. |
| `store.meals.addDishes({ date, slot }, dishIds)` | Ajoute des plats à un repas. Un plat déjà présent est ignoré, un plat fusionné dans celui-ci compris (#275) ; un plat retiré auparavant revient (c'est aussi le « Annuler » d'un retrait). |
| `store.meals.removeDish({ date, slot }, dishId)` | Retire un plat d'un repas. |
| `store.meals.move(from, to)`, `.undoMove(move)` | Déplace un repas, ou échange les deux. Renvoie ce que « Annuler » reprend (`swapped` dit si c'était un échange), ou `null` s'il n'y avait rien à déplacer. |
| `store.meals.addNote({ date, slot }, label)`, `.renameNote(id, label, opened?)`, `.removeNote(id)`, `.restoreNote(id)` | Entrée en texte libre d'un repas. `addNote` renvoie son identifiant ; `restoreNote` est le « Annuler » d'un retrait. Deux entrées de même texte restent deux lignes. |
| `store.meals.addRemark({ date, slot }, label)`, `.changeRemark(id, label)`, `.removeRemark(id)`, `.restoreRemark(id)` | La note d'un repas (#179). `addRemark` renvoie son identifiant ; si le repas a reçu une note entre-temps, il la remplace plutôt que d'en faire une seconde, et une note retirée de ce repas revient avec le nouveau texte. `restoreRemark` est le « Annuler » d'un retrait. |
| `store.shopping.addItem({ label, storeId })`, `.updateItem(id, { label?, storeId? }, opened?)`, `.removeItem(id)`, `.restoreItem(id)` | Articles ajoutés à la main. `restoreItem` est le « Annuler » d'une suppression : l'article revient tel qu'il était (libellé, magasin, pris ou non). |
| `store.shopping.addItems(labels, storeId)`, `.removeItems(ids)` | Import d'une liste collée (#136) : des articles manuels, tous dans le même magasin, créés en une transaction, tout ou rien ; renvoie leurs identifiants. `removeItems` est son « Annuler » : une suppression logique ordinaire de ces articles, et d'eux seuls. Le texte collé n'est gardé nulle part. |
| `store.shopping.addRegularItems([{ label, storeId }])` | « Ajouter » du panneau « Articles réguliers » (#164) : un article manuel par nom, chacun dans son magasin, dans l'ordre donné, en une transaction qui oublie aussi les coches du jour ; renvoie leurs identifiants, pour « Annuler » (`removeItems`). |
| `store.shopping.removeLine(line)`, `.clearTaken(lines)`, `.restoreLine(removed)` | Retire une ligne de la liste (#159), ou d'un coup les lignes prises d'un magasin (#162), sans toucher au menu ; `restoreLine` est leur « Annuler », à partir de ce que l'une ou l'autre a renvoyé. |
| `store.shopping.setChecked(line, checked)` | Coche ou décoche une ligne de `useShoppingList()`, c'est-à-dire tous les articles qu'elle regroupe. |
| `store.shopping.moveToStore(line, storeId)` | Déplace une ligne vers un autre magasin (`null` : sans magasin) pour cette liste, sans toucher au magasin par défaut des ingrédients. |

Règles communes aux écritures :

- **Pas d'écriture sans mutation, pas de mutation sans écriture** : les deux sont dans la même transaction Dexie (`write` dans `src/lib/local-db/write.ts`). C'est le seul chemin d'écriture ; ne pas écrire dans les tables Dexie directement.
- **Une écriture sans effet n'écrit rien** : renommer avec le même libellé, cocher une ligne déjà cochée, enregistrer un formulaire inchangé ne produisent aucune mutation.
- **Changer depuis un formulaire** (`opened`, #190) : la ligne telle que le formulaire l'affichait. La mutation part de cette version, pas de la dernière reçue, et une ligne supprimée entre-temps revient avec le changement ([sync.md](sync.md), « Un formulaire resté ouvert »). `store.dishes.change(id, changes, opened?)`, pour une cellule du tableau, suit la même règle ; sans `opened`, un plat supprimé est refusé.
- **Suppressions logiques, sans cascade** : `deletedAt` est renseigné sur la ligne visée et sur elle seule. Les enfants restent en base et les lectures les écartent, ce qui évite d'envoyer des suppressions en rafale et permet à un élément conservé après un conflit de suppression de revenir entier.
- **Identifiants** : générés par le store (`newId`), déterministes pour un plat dans un repas, un lien plat–catégorie, l'état d'un ingrédient planifié, un article régulier et la note d'un repas à leur création. Recréer un de ces éléments après l'avoir supprimé le **restaure** au lieu de le dupliquer.
- **Ordre** (magasins, ingrédients, articles réguliers) : positions fractionnaires. Déplacer ou insérer une ligne n'écrit que cette ligne (`assignPositions`).
- Les libellés sont enregistrés sans espaces en début et en fin. L'unicité (« Cette catégorie existe déjà ») est à vérifier par l'écran avec `normalizeLabel` : le store ne la garantit pas, puisque deux appareils hors ligne peuvent créer le même libellé. Les articles réguliers font exception : le store refuse un nom pris sur cet appareil.

### Actions en lot du mode Tableau

Cocher des plats dans le tableau ouvre une barre d'actions : ajouter ou retirer une catégorie, définir le type, fusionner (deux plats au plus, voir « Un plat fusionné dans un autre »), supprimer (`src/features/dishes/dish-bulk-actions.tsx`, écritures dans `src/lib/local-db/bulk.ts`).

- **Une action, une transaction** : les écritures ordinaires du formulaire (lien plat–catégorie créé, restauré ou supprimé ; champ `course` ; suppression du plat et retrait des repas à venir), toutes dans la même transaction et le même `batchId`. Tout ou rien : un plat ou une catégorie inconnus, ou une catégorie supprimée entre-temps, et rien n'est écrit. Un plat qui ne changerait pas n'est pas écrit.
- **Ce qui est coché** : seuls les plats affichés restent cochés. Un plat supprimé (ici ou par l'autre appareil), ou masqué par la recherche ou un filtre, sort de la sélection et n'y revient pas quand le filtre est retiré : une action n'atteint jamais un plat hors de vue, et le nombre affiché (« 3 plats sélectionnés ») est celui des plats atteints. Changer le tri garde la sélection ; une fenêtre qui passe sous 1024 px, où la liste remplace le tableau, la vide. La case d'en-tête coche ou décoche tout le résultat filtré.
- **« Annuler »** : l'action rend la liste de ce qu'elle a changé (valeur avant, valeur après). Annuler est un nouveau geste, d'écritures ordinaires : il remet la valeur d'avant là où la valeur est encore celle que l'action a laissée, et ne touche pas ce qui a changé depuis, ici ou par l'autre appareil. Il n'écrit rien sur un plat, ou un lien vers une catégorie, supprimés depuis par quelqu'un d'autre : ce serait les faire revenir en conflit. Les repas qu'une suppression a vidés reviennent avec le plat, seulement si cet « Annuler » fait revenir le plat. Limite : une valeur changée puis remise comme l'action l'avait laissée (un lien retiré puis remis dans le formulaire) est annulée aussi.
- **Si la synchro est passée entre l'action et « Annuler »** : rien de particulier. L'action est partie comme des mutations ordinaires ; « Annuler » en met de nouvelles en file, qui partent à la synchro suivante. L'autre appareil voit l'action, puis son annulation.
- **Volume** : une action sur 200 plats met environ 200 mutations en file (plus les repas à venir d'une suppression). Le push en envoie 200 au plus par requête (`PUSH_BATCH_SIZE`, `.max(200)` côté serveur) et le moteur enchaîne les requêtes jusqu'à vider la file : une action n'est jamais refusée pour sa taille. Le serveur applique chaque requête à part : une coupure entre deux requêtes laisse le reste en file, envoyé à la synchro suivante (testé dans `two-devices.pgtest.ts`).
- **Conflits** : la règle de `push.ts` est inchangée. Une action en lot envoie seulement les champs qu'elle change ; une action périmée ne fait une copie de conflit que là où l'autre appareil a changé le même champ autrement (le type d'un plat), et une suppression périmée ne remet en conflit que les plats complétés de l'autre côté.

### Contenu de départ

- **Catégories initiales** (Rapide, Froid ; `INITIAL_CATEGORIES`, `src/lib/model/initial-data.ts`) : ajoutées à l'ouverture de la base si l'appareil ne les a jamais eues, avant toute lecture, et de nouveau après une déconnexion (`purgeDevice`). Elles ne passent pas par la file : le serveur a les mêmes, sous les mêmes identifiants (migration `0002`). Renommées ou supprimées, elles ne reviennent pas.
- **Normal et Long, retirées du jeu initial** (ticket #81, `RETIRED_INITIAL_CATEGORIES`) : la migration `0007` les supprime logiquement des bases qui les avaient, comme une suppression faite dans l'application. Le déclencheur leur donne une nouvelle version, donc chaque appareil les perd au pull suivant. Le journal enregistre la suppression, au nom de l'identifiant nul (aucun membre, aucun appareil) : un appareil qui modifie l'une d'elles sans avoir vu la suppression la garde vivante, avec une mention de conflit, comme après toute suppression concurrente. La migration laisse intacte, sans rien écrire, une catégorie que le foyer a faite sienne : déjà supprimée, autre libellé, teinte ou pictogramme qu'au départ, mention de conflit ou copie en conflit vivante, ou portée par un plat vivant. L'appareil ne les retire jamais de lui-même : seul le serveur sait si le foyer les a gardées. Recréer plus tard une catégorie « Normal » donne une catégorie ordinaire, avec un nouvel identifiant.
- **Données de démonstration** : `buildDemoData`, avec des repas à partir du jour même. Elles ajoutent aux deux catégories de départ deux catégories créées par le foyer de démonstration, « Au four » et « Mijoté ». Elles n'entrent dans la base locale que par la synchro, après `pnpm db:seed` et une connexion : un appareil non connecté ne fabrique pas de données (#116). Les tests les écrivent eux-mêmes (`seedLocalDb`, `fillLocalDb`).

### Dans les tests

`fake-indexeddb` est chargé pour tous les tests unitaires (`src/test/setup.ts`). Pour tester un écran, lui donner une base à lui :

```tsx
const db = createTestDb(); // src/lib/local-db/testing.ts
render(<LocalDbProvider db={db}><DishesScreen /></LocalDbProvider>);
```

## File de mutations

Table locale `mutations` (version 2 du schéma Dexie ; `knownVersion` depuis la version 3). Une ligne par ligne écrite :

| Champ | Rôle |
|---|---|
| `seq` | Clé auto-incrémentée par IndexedDB : **ordre d'envoi**. |
| `id` | UUID de la mutation : clé d'idempotence côté serveur, et origine de l'identifiant d'une copie en conflit (`conflictCopyId`). |
| `batchId` | Le geste d'origine. Enregistrer un plat écrit plusieurs lignes : leurs mutations partagent un `batchId` et comptent pour **une** modification en attente. |
| `table`, `rowId` | Ligne visée (nom de table du catalogue). |
| `type` | `create`, `update` ou `delete`. |
| `fields` | `create` : tous les champs métier. `update` : les **seuls champs modifiés**. `delete` : vide. Restaurer une ligne supprimée est un `update` qui porte `deletedAt: null`. |
| `baseVersion` | `serverVersion` de la ligne au moment du geste, 0 pour une ligne que le serveur n'a jamais envoyée. Figée dans la mutation. |
| `knownVersion` | Curseur de l'appareil au moment du geste : la plus haute `serverVersion` reçue, toutes lignes confondues. Dit au serveur ce que l'appareil pouvait savoir des **autres** lignes (les ingrédients d'un plat qu'il supprime). |
| `actedAt` | Heure du geste sur l'appareil. |
| `movedTo` | Facultatif, avec la suppression d'un plat d'un repas : la ligne du même plat dans le repas où il est déplacé (#180). |

Ce que la file offre à la synchro (#18), dans `src/lib/local-db/mutations.ts` : `listPendingMutations(db, limit?)` (dans l'ordre), `countPendingMutations`, `countPendingChanges` (par geste), `listPendingRowIds`, `acknowledgeMutations(db, ids)`.

`serverVersion`, `createdAt` et `updatedAt` ne sont jamais écrits par le store : une ligne créée sur l'appareil les a vides jusqu'à sa première synchro. La version 3 du schéma Dexie ajoute la table `meta` (identifiant de l'appareil, curseur de lecture, prénoms des personnes) et un index sur `conflictKind`. La version 5 ajoute la table `mealNotes`. La version 6 ajoute la table `shoppingDishes` et demande une relecture depuis le début (`rereadFrom` dans `meta`) : la version précédente de l'application ignorait les lignes de cette table tout en avançant son curseur. Les pulls suivants repartent donc de 0, page par page, sans rien perdre (chaque ligne arrive à sa version, la file est rejouée) ; le curseur, lui, ne recule pas, puisque c'est ce que les gestes disent connaître (`knownVersion`). La version 4 donne une teinte et un pictogramme aux catégories d'une base existante : ceux des maquettes pour le jeu initial, une teinte encore libre pour les autres, et la même teinte aux créations de catégorie encore en file (le serveur refuse une catégorie sans teinte). La version 7 donne un lien de recette vide aux plats d'une base existante et aux créations de plat encore en file, et, si l'appareil a déjà synchronisé, demande la même relecture depuis le début (`rereadFrom`), pour retrouver les liens que la version précédente ignorait. La version 8 fait de même pour le type : les plats d'une base existante et les créations de plat encore en file deviennent des plats, puis la relecture leur rend le type qu'ils ont sur le serveur. La version 9 ajoute la table `householdSettings` ; les lignes de `shoppingDishes` et leurs créations encore en file reçoivent `storeOverridden = false`, puis la relecture depuis le début rend le magasin par défaut et les rangements que la version précédente ignorait. La version 10 donne un magasin vide aux plats d'une base existante et aux créations de plat encore en file, puis la relecture leur rend le magasin qu'ils ont sur le serveur (#124). La version 11 donne une durée vide à la ligne de réglages et à sa création encore en file, puis la relecture rend la durée choisie sur le serveur (#127). La version 12 ajoute les tables `shoppingPlaces` et `shoppingOrders`, donne une mention « pas urgent » vide aux lignes d'état et à leurs créations encore en file, puis la relecture rend les places et les mentions du serveur (#138). La version 13 ne réécrit aucune ligne : une ligne sans `createdVersion` se lit comme d'avant la colonne ; la relecture depuis le début rend l'ordre de création que la version précédente ignorait (#158). La version 14 donne une marque de retrait vide aux lignes d'état et à leurs créations encore en file, puis la relecture rend les marques du serveur (#159). La version 15 ajoute la table `regularItems` (#164) et la version 16 la table `mealRemarks` (#179), chacune avec la même relecture.

L'envoi de la file, l'application des lignes reçues et le rejeu des mutations en attente sont décrits dans [sync.md](sync.md).

## Ce qui n'est pas encore fait

- **Écran « Conflits à trier »** : les données sont prêtes (`useConflicts`, voir [sync.md](sync.md)), l'écran reste à faire.
- **Entrées libres dans l'historique** (#16) : la vue Menus lit `items` depuis #54 ; l'historique, pas encore écrit, devra faire de même.
- **Comptes** : `conflict_by` est un identifiant de compte sans clé étrangère. Les comptes sont les membres déclarés dans `AUTH_MEMBERS`, un par adresse (voir [auth.md](auth.md)), sans table à eux.
- **Comptes** : le prénom d'un auteur de conflit vient de la session qui synchronise (table `members`, voir [sync.md](sync.md)).
- **Liste de courses** : aucune écriture ne rend son magasin habituel à un article déplacé (`store_overridden` reste vrai, même quand on le remet dans son magasin d'origine).
- **Base Neon** : le déploiement est remis à plus tard ; les migrations tournent sur un Postgres local et en CI.

## Commandes

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

Pour l'import de menus, `historique-menus.json` est un **nom d'exemple** : le remplacer par le chemin du fichier, sans chevrons (les terminaux les lisent comme des redirections).

```bash
pnpm db:import-menus historique-menus.json --dry-run
```

```bash
pnpm test:db
```

Toutes lisent `DATABASE_URL` (voir le README). `pnpm test:db` travaille dans un schéma temporaire qu'il supprime ensuite : il ne touche pas aux données de développement.

### Import de menus

`pnpm db:import-menus <fichier.json>` (`src/db/import-menus.ts`) écrit dans Postgres des repas tenus hors de l'application, comme historique. Les appareils les reçoivent par un pull ordinaire : rien ne passe par la file d'un appareil. Le fichier donne une liste `meals` de repas : `date`, `slot` (`lunch` ou `dinner`) et `entries` dans l'ordre, chacune `{ "kind": "dish", "name": … }` ou `{ "kind": "note", "label": … }` ; les autres clés sont ignorées. Une liste `dishes`, facultative (ticket #77), donne des plats à avoir dans le catalogue, avec les catégories de départ qu'ils portent : `{ "name": …, "categories": ["rapide", "froid"] }`, la clé `categories` étant obligatoire et pouvant être vide. Un fichier sans `dishes` s'importe comme avant. L'import ne lit ni n'écrit le lien de la recette ni le type : un plat qu'il crée n'a pas de lien et est un plat, un plat existant garde les siens.

- **Repas passés seulement** : un repas daté d'aujourd'hui ou après est refusé (il nourrirait la liste de courses).
- **Plats** : le plat que l'import a déjà créé (même identifiant, même renommé) tant qu'il vit ; sinon un plat vivant de même nom (`normalizeLabel`, le plus ancien, jamais une copie en conflit), sinon le plat importé supprimé depuis, s'il existe (rien ne le ramène), sinon un nouveau plat sans ingrédient ni catégorie, d'identifiant `deterministicId("import-menus", "dish", normalizeLabel(nom))`. Un plat n'est créé que si un repas importé s'en sert ou si `dishes` le nomme ; son nom est celui du premier repas qui s'en sert, sinon celui de la liste. Un plat de `dishes` importé puis supprimé dans l'application n'est ni recréé ni classé, et il est signalé.
- **Plat fusionné** (#275) : le plat importé puis fusionné dans un autre est cet autre ; les repas du plat fusionné comptent comme déjà là.
- **Entrées** : un plat de repas a l'identifiant habituel `mealDishId(date, slot, plat)`, un texte libre `deterministicId("import-menus", "meal-note", date, slot, rang)`, le rang comptant toutes les entrées du repas à partir de 0. Leur heure de création est celle de l'import plus le rang en millisecondes : l'ordre du fichier est celui de l'écran. Deux noms qui mènent au même plat (un plat importé renommé avec l'autre nom) ne font qu'une entrée, à la place du premier ; dans `dishes`, le plat reçoit les catégories des deux.
- **Repas écrit dans l'application** : un repas qui a, dans la base, une entrée que l'import n'écrirait pas, même retirée depuis, est laissé tel quel et signalé. Ainsi un repas vidé par la famille n'est jamais rempli de nouveau, même si le plat qu'il portait a été renommé.
- **Catégories des plats de `dishes`** : les clés sont celles de `INITIAL_CATEGORIES` (`rapide`, `froid`), lues dans le code ; la catégorie est celle de départ, d'identifiant `initialCategoryId(clé)`, même renommée. Le lien a l'identifiant habituel `dishCategoryId(plat, catégorie)` : un lien créé entre-temps par un appareil est le même, donc « déjà là ». L'import ne crée ni ne modifie aucune catégorie. Une catégorie de départ supprimée dans l'application ne reçoit aucun lien, et c'est signalé.
- **Plat classé dans l'application** : un plat qui a, dans la base, un lien vers une catégorie que l'import n'écrirait pas pour lui, même retiré depuis (copies en conflit comprises), est laissé tel quel et signalé, comme un repas écrit dans l'application.
- **Relancer** n'écrit rien de plus : une ligne que l'import écrirait et qui existe déjà, même supprimée ou modifiée depuis, n'est ni recréée ni écrasée : une catégorie retirée d'un plat par la famille ne revient pas. Sur une base qui a déjà reçu les repas, relancer avec une liste `dishes` n'ajoute que les plats qui manquent et les liens.
- **Tout ou rien** : le fichier (libellés de 1 à 120 caractères sans caractère de contrôle, pas de repas ni de plat en double dans un repas ; dans `dishes`, pas de plat deux fois ni de catégorie deux fois pour un plat, aucune clé hors du jeu de départ, donc ni `normal` ni `long`) et chaque ligne (`ROW_SCHEMAS`) sont vérifiés avant la première écriture, dans une seule transaction, qui prend le verrou consultatif des pushes (voir [sync.md](sync.md)) : les versions restent dans l'ordre des validations, et aucun appareil ne saute une ligne.
- **Journal** : l'import n'écrit rien dans `sync_journal`, qui ne garde que les mutations des appareils. Un appareil qui modifie ou supprime ensuite une ligne importée le fait sans conflit : il la connaît à la version reçue.
- **À blanc** (`--dry-run`) : même compte rendu (plats créés pour un repas, créés par `dishes` et réutilisés, plats de repas et textes libres insérés, entrées déjà présentes, repas laissés de côté, liens insérés et déjà présents, plats laissés de côté car classés dans l'application, plats de `dishes` supprimés, catégories supprimées), dans une transaction en lecture seule : aucune écriture, aucune version consommée.
- **Messages d'erreur** : un fichier illisible donne le nom de l'erreur et sa place (ligne et colonne), jamais un morceau du fichier. Les messages d'un fichier **invalide** (`chemin : message`) peuvent citer un nom de plat : on ne les colle ni dans un ticket ni dans une PR, ni dans une conversation visible d'autres personnes.

Mieux vaut lancer l'import quand les appareils sont synchronisés : un repas rempli hors ligne sur un appareil, et pas encore envoyé, n'est pas vu par l'import et recevra les deux.

Une migration fusionnée n'est jamais modifiée : on en ajoute une nouvelle. Ajouter une table synchronisée demande trois gestes, vérifiés par les tests : la déclarer dans le catalogue, écrire son schéma de validation, écrire la migration (`select add_sync_columns('…')` ajoute les colonnes de synchro) et, si la base locale change, une nouvelle version Dexie (`db.version(n)` dans `src/lib/local-db/db.ts`, sans modifier les versions déjà publiées).
