# Modèle de données

Ticket #9. Ce document décrit le modèle partagé entre l'appareil (base locale Dexie) et le serveur (Postgres), tel qu'il découle de l'[ADR 0001](adr/0001-offline-sync.md). La synchronisation elle-même (#18) et l'authentification (#10) ne sont pas encore écrites.

## Où se trouve quoi

| Emplacement | Rôle |
|---|---|
| `src/lib/model/tables.ts` | Catalogue des tables synchronisées : colonnes, types, références, règle de conflit par champ. Source unique dont dérivent ou contre laquelle sont vérifiés les trois autres. |
| `src/lib/model/schema.ts` | Schémas de validation (Zod) et types TypeScript des lignes, communs au client et au serveur. |
| `src/lib/model/ids.ts` | Identifiants aléatoires et identifiants déterministes. |
| `src/lib/model/shopping-list.ts` | Calcul de la liste de courses à partir des repas. |
| `src/lib/model/demo-data.ts` | Données de démonstration. |
| `src/lib/local-db/` | Base locale Dexie, générée à partir du catalogue. |
| `src/db/migrations/` | Migrations SQL de Postgres. |
| `src/db/` | Exécution des migrations, insertion des données de démonstration. |

Les lignes portent les mêmes noms de propriétés en camelCase dans la base locale, dans le code et dans les échanges de synchro ; seul Postgres utilise le snake_case, par conversion mécanique (`defaultStoreId` ↔ `default_store_id`).

## Tables

| Table (Postgres) | Champs métier | Identifiant |
|---|---|---|
| `categories` | `label` | Aléatoire ; déterministe pour le jeu initial (Rapide, Normal, Long, Froid). |
| `dishes` | `name` | Aléatoire. |
| `stores` | `label`, `position` (ordre d'affichage) | Aléatoire. |
| `dish_categories` | `dish_id`, `category_id` | Déterministe : plat + catégorie. |
| `dish_ingredients` | `dish_id`, `label` (texte libre), `position`, `default_store_id` (facultatif) | Aléatoire. |
| `meal_dishes` | `date` (date civile), `slot` (`lunch` ou `dinner`), `dish_id` | Déterministe : date + créneau + plat. |
| `shopping_items` | `kind` (`planned` ou `manual`), `label`, `meal_dish_id`, `dish_ingredient_id`, `store_id`, `store_overridden`, `checked`, `checked_at` | Déterministe pour `planned` (plat du repas + ingrédient) ; aléatoire pour `manual`. |

Chaque table porte en plus les colonnes de synchro de l'ADR (§ 6.1) :

| Colonne | Rôle |
|---|---|
| `id` | UUID généré sur l'appareil. |
| `created_at`, `updated_at`, `server_version` | Posés par le serveur ; vides sur l'appareil tant que la ligne n'a jamais été synchronisée. `updated_at` et `server_version` sont renouvelés par un déclencheur à chaque écriture. |
| `deleted_at` | Suppression logique : aucune ligne n'est supprimée physiquement. |
| `conflict_of`, `conflict_kind`, `conflict_by`, `conflict_at` | Marqueur de conflit. Copie d'une modification en conflit : `conflict_kind = 'edit'` et `conflict_of` désigne l'original. Élément conservé malgré une suppression concurrente : `conflict_kind = 'delete'`, sans `conflict_of`. |

Règle de conflit par champ, portée par le catalogue : duplication partout, sauf `shopping_items.checked` et `checked_at`, où le dernier geste gagne (ADR § 9, point 1).

## Choix de modélisation

### Un repas n'a pas de ligne propre

Un repas est le couple date + créneau. Il existe dès qu'un plat y est planifié : chaque plat d'un repas est une ligne de `meal_dishes`. Un créneau sans ligne est un créneau sans repas, ce qui rend chaque créneau facultatif sans rien stocker.

Une table `meals` n'aurait eu aucun champ au-delà de sa clé, et aurait créé de faux conflits : une personne retire le dernier plat d'un repas (ce qui supprimerait la ligne du repas) pendant que l'autre, hors ligne, y ajoute un plat. Sans ligne parente, les deux gestes se combinent sans conflit, et « le même créneau rempli des deux côtés » réunit simplement les plats (ADR § 9, point 3). Si un repas doit un jour porter une note, une table pourra être ajoutée sans toucher à `meal_dishes`.

### Le menu de la semaine n'est pas une entité

C'est la fenêtre de 7 jours à partir d'aujourd'hui sur `meal_dishes` (`windowDates`, `isInWindow`) ; l'historique est l'ensemble des lignes plus anciennes, conservées sans limite.

### Liste de courses : calculée, avec un état stocké

**Recommandation : la liste est calculée à la volée ; seuls sont stockés les gestes du foyer.**

La liste est le résultat de `buildShoppingList` : les ingrédients des plats planifiés dans la fenêtre de 7 jours, plus les articles ajoutés à la main. La table `shopping_items` ne contient que :

- les **articles manuels** (`kind = 'manual'`) : libellé, magasin, état coché ;
- l'**état d'un ingrédient planifié** (`kind = 'planned'`) : une ligne par couple « plat d'un repas + ingrédient », créée la première fois que quelqu'un le coche ou le déplace. Son identifiant est déterministe, donc deux appareils hors ligne qui cochent le même article écrivent la même ligne.

Pourquoi ne pas stocker les articles générés :

- **Période glissante.** La fenêtre avance chaque jour. Des articles stockés devraient être régénérés à minuit et à chaque changement de menu, par un appareil qui peut être hors ligne ; une liste calculée est juste par construction.
- **Pas de données dérivées à tenir à jour.** Ajouter un ingrédient à un plat déjà planifié, renommer un ingrédient, retirer un plat d'un repas : la liste suit sans rien réécrire, donc sans conflit de synchro sur des lignes que personne n'a saisies.
- **Fusion des doublons.** Une ligne de la liste regroupe les ingrédients de même libellé (casse et espaces ignorés, accents significatifs) dans le même magasin, et indique les plats concernés. C'est un regroupement à l'affichage : rien n'est fusionné en base, donc rien n'est à défaire quand un des plats disparaît.
- **État coché correct dans le temps.** L'état est attaché à l'occurrence (ce plat, ce repas), pas au libellé. Des œufs cochés pour la carbonara de mardi restent cochés ; quand une quiche est planifiée jeudi, la ligne « Œufs » redevient à acheter pour cette nouvelle occurrence. Un état attaché au seul libellé resterait coché à tort.

Magasin d'un article : celui de l'ingrédient par défaut ; un article déplacé dans la liste porte `store_overridden = true` et son propre `store_id` (qui peut être vide : « sans magasin »), sans modifier l'ingrédient. Le déplacement vaut pour cette occurrence seulement.

Contrepartie : le calcul se fait à chaque affichage, sur quelques dizaines de lignes, et une liste passée n'est pas conservée telle quelle (elle reste recalculable, puisque repas et états sont conservés).

## Ce que ce ticket ne fait pas

- **Journal des écritures et file de mutations** (ADR § 6.1) : leur forme dépend du protocole de synchro, ils viendront avec #18.
- **Comptes** : `conflict_by` est un identifiant de compte sans clé étrangère, la table des comptes venant avec #10.
- **Base Neon** : le déploiement est remis à plus tard ; les migrations tournent sur un Postgres local et en CI.

## Commandes

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

```bash
pnpm test:db
```

Les trois lisent `DATABASE_URL` (voir le README). `pnpm test:db` travaille dans un schéma temporaire qu'il supprime ensuite : il ne touche pas aux données de développement.

Une migration fusionnée n'est jamais modifiée : on en ajoute une nouvelle. Ajouter une table synchronisée demande trois gestes, vérifiés par les tests : la déclarer dans le catalogue, écrire son schéma de validation, écrire la migration (`select add_sync_columns('…')` ajoute les colonnes de synchro) et, si la base locale change, une nouvelle version Dexie.
