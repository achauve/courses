# Design — menus de la semaine et liste de courses

Fondations du design system et maquettes de l'application : vue semaine (ticket #3) ; plats, catégories, ajout d'un plat à un repas et connexion (ticket #13) ; liste de courses, magasins, historique et conflits à trier (ticket #27).
Les maquettes sont du HTML et du CSS statiques : aucun build, aucune dépendance réseau pour les ouvrir.

## Ouvrir les maquettes

| Fichier | Contenu |
| --- | --- |
| [`mockups/index.html`](mockups/index.html) | Planche de revue : tous les écrans et leurs variantes côte à côte, à largeur réelle (375 px et 1280 px). |
| [`mockups/semaine.html`](mockups/semaine.html) | La vue semaine ; note et déplacement d'un repas (ticket #177). |
| [`mockups/plats.html`](mockups/plats.html) | La liste des plats : recherche, filtre, états vides, doublon né d'un conflit. |
| [`mockups/plat.html`](mockups/plat.html) | Le formulaire de plat : création, modification, ingrédients, suppression ; bouton « + » des ingrédients (ticket #177). |
| [`mockups/tableau.html`](mockups/tableau.html) | Le mode Tableau des plats, sur ordinateur : édition dans la cellule, actions en lot, nettoyage (ticket #102). |
| [`mockups/categories.html`](mockups/categories.html) | La gestion des catégories. |
| [`mockups/ajout-plat.html`](mockups/ajout-plat.html) | L'ajout d'un plat à un repas depuis la vue semaine, et le retrait. |
| [`mockups/connexion.html`](mockups/connexion.html) | La connexion par e-mail et code à usage unique ; message sur un appareil déconnecté à distance (ticket #220). |
| [`mockups/compte.html`](mockups/compte.html) | La page Compte, ouverte par l'avatar, avec l'entrée « Appareils connectés » (ticket #220). |
| [`mockups/appareils.html`](mockups/appareils.html) | Les appareils connectés au compte : les voir, les déconnecter (ticket #220). |
| [`mockups/courses.html`](mockups/courses.html) | La liste de courses par magasin : cocher, ajouter à la main, déplacer un article ; « Pas urgent » et ordre des articles (ticket #137) ; articles réguliers à cocher (ticket #163) ; accès rapide à un magasin, trois variantes à choisir (ticket #276). |
| [`mockups/reguliers.html`](mockups/reguliers.html) | La gestion des articles réguliers : ajout, nom, magasin, ordre, suppression (ticket #163). |
| [`mockups/magasins.html`](mockups/magasins.html) | La gestion des magasins et de leur ordre. |
| [`mockups/historique.html`](mockups/historique.html) | L'historique des repas passés, en lecture. |
| [`mockups/conflits.html`](mockups/conflits.html) | Proposition : la liste des conflits de synchronisation à trier. |
| [`mockups/fondations.html`](mockups/fondations.html) | Couleurs des deux thèmes, typographie, espacements, rayons, composants et états. |
| [`mockups/tokens.css`](mockups/tokens.css) | **Source de vérité des tokens**, aux noms shadcn/ui. |
| `mockups/mockup.css`, `mockups/icons.css` | Styles des composants et icônes des maquettes. |
| `mockups/maquette.js` | Outil de revue uniquement (voir ci-dessous). Ne fait pas partie de l'interface. |
| `tools/` | Générateur des pages (voir « Modifier les maquettes »). Inutile pour les ouvrir. |

Double-cliquez sur `index.html` : tout se charge depuis le dossier. Chaque page est responsive : mobile jusqu'à 1023 px, desktop à partir de 1024 px.

Dans une maquette ouverte seule, le bouton « Maquette » en bas à droite change l'écran affiché, le thème et l'état de synchronisation. Les mêmes variantes s'obtiennent par l'URL :

```
plat.html?vue=suppression&theme=dark
semaine.html?etat=hors-ligne
```

- `theme` : `light`, `dark` (par défaut, celui du système)
- `etat` : `a-jour`, `synchro`, `hors-ligne`, `erreur`, `reconnexion` (pages avec la navigation de l'application)
- `vue` : l'écran, propre à chaque page

| Page | Valeurs de `vue` (la première est celle par défaut) |
| --- | --- |
| `semaine.html` | `semaine` ; ticket #177 : `menu`, `note`, `note-modifier`, `note-longue`, `note-retiree`, `deplacer`, `deplace`, `echange`, `glisser` (ordinateur) |
| `plats.html` | `liste`, `filtre`, `aucun`, `vide`, `conflit` |
| `plat.html` | `modifier`, `nouveau`, `categorie`, `reordonner`, `deplacer`, `magasin`, `suppression`, `conflit` ; ticket #177 : `saisie-1` à `saisie-4`, `lignes` (variante écartée) |
| `tableau.html` | `repos`, `tri`, `nom`, `erreur-nom`, `type`, `categories`, `recette`, `erreur-lien`, `panneau`, `selection`, `menu`, `annuler`, `nettoyage`, `suppression`, `proches`, `rien` |
| `categories.html` | `liste`, `edition`, `suppression` |
| `ajout-plat.html` | `choix`, `recherche`, `aucun`, `libre`, `creation`, `detail`, `retire`, `texte`, `texte-retire`, `derniere` |
| `connexion.html` | `email`, `refusee`, `code`, `incorrect`, `expire`, `session` ; ticket #220 : `a-distance`, `a-distance-perdues` |
| `compte.html` | `compte`, `integre` (variante écartée) |
| `appareils.html` | `liste`, `confirmer`, `confirmer-tous`, `en-cours`, `deconnecte`, `tous-deconnectes`, `echec`, `seul`, `chargement`, `hors-ligne`, `indisponible` |
| `courses.html` | `liste`, `masque`, `article`, `deplace`, `ajout`, `conflit`, `vide`, `termine` ; ticket #137 : `article-urgent`, `pasurgent`, `pasurgent-ouvert`, `article-pasurgent`, `remis`, `ordre`, `ordre-glisser`, `ordre-menu`, `ordre-clavier`, `ordre-retenu`, `ajoute` ; ticket #163 : `reguliers-entree`, `reguliers`, `reguliers-coches`, `reguliers-magasins`, `reguliers-ajoutes`, `reguliers-vide`, `article-regulier`, `article-rendu`, `article-deja-regulier` ; ticket #276 : `barre`, `filtre`, `filtre-marche`, `filtre-supermarche`, `filtre-boucherie`, `filtre-bio`, `filtre-sans`, `filtre-fini`, `replie`, `replie-tout`, `cherche`, `seul` |
| `reguliers.html` | `liste`, `ajout`, `ajoute`, `doublon`, `modifier`, `magasin`, `reordonner`, `deplacer`, `supprime`, `sans-magasin`, `vide` |
| `magasins.html` | `liste`, `renommer`, `reordonner`, `deplacer`, `suppression`, `suppression-reguliers`, `vide` |
| `historique.html` | `liste`, `reprise`, `repris`, `vide` |
| `conflits.html` | `liste`, `resolu`, `note` (ticket #177), `vide` |

- `outils=0` masque le bouton « Maquette »

Le panneau d'aperçu de l'application Claude n'affiche pas les cadres de `index.html` (il ne charge pas les iframes) : ouvrez la planche dans un navigateur, ou ouvrez une maquette directement et utilisez le bouton « Maquette ».

### Modifier les maquettes

Les pages HTML et `icons.css` sont générées par `tools/build.mjs` (Node seul, aucune dépendance), pour partager le même jeu de données et la même coque d'une page à l'autre. Les fichiers générés sont versionnés.

```bash
node design/tools/build.mjs
```

`tokens.css`, `mockup.css` et `maquette.js` sont écrits à la main.

## Décisions du client prises en compte

- **Créneaux : déjeuner et/ou dîner.** Deux créneaux fixes par jour, chacun facultatif : un jour peut avoir un déjeuner seul, un dîner seul, les deux, ou aucun repas. Pas de petit-déjeuner, pas de créneaux configurables.
- **Un créneau non planifié est un état normal**, pas un manque à combler.
- **Ingrédients en texte libre**, sans quantité ni unité : une ligne par ingrédient.
- **Chaque ingrédient porte un magasin par défaut**, facultatif, choisi parmi les magasins du foyer ou créé à la volée.
- **La liste de courses couvre la même période que les menus** : sept jours glissants à partir d'aujourd'hui. Elle est **calculée à partir des repas** ; un article coché l'est pour un plat d'un repas précis (`docs/data-model.md`).
- **Une ligne par libellé et par magasin** : deux plats avec le même ingrédient et le même magasin donnent une seule ligne ; avec des magasins différents, deux lignes. Les ingrédients sans magasin vont dans une section « Sans magasin », en fin de liste.
- **Aucun magasin prérempli.** Supprimer un magasin fait passer ses ingrédients « Sans magasin », après une confirmation qui dit combien.
- **Case cochée de la liste de courses** : exception à la règle des conflits, le dernier geste gagne, sans doublon.
- **Catégories modifiables par le foyer**, plusieurs par plat. Jeu de départ : Rapide et Froid (décision du 21 décembre, ticket #86 ; Normal et Long en sont retirés).
- **Connexion par lien magique et code à usage unique**, deux adresses autorisées, pas d'inscription, pas de mot de passe.
- **Le foyer utilise des iPhone**, avec l'application installée sur l'écran d'accueil : zones sûres respectées, champs à 16 px (pas de zoom à la saisie), code de connexion saisissable dans l'application.
- **Conflits de synchronisation : rien n'est écrasé ni supprimé.** L'élément est dupliqué et le doublon porte une mention « conflit » (règle et format : ADR 0001, § 6.2).
- **Session longue (90 jours, glissante).** Quand elle expire, l'application ne se verrouille pas : elle passe à l'état « reconnexion requise » (ADR 0001).
- Identité, table desktop, ruban mobile, mention « Rien de prévu » et nom provisoire « Menus & courses » validés par le client.
- Interface en français.

## Principes

1. **La semaine se lit comme une carte.** Un jour, ses repas, ses plats, et des points de conduite qui mènent du nom du plat à ses catégories, comme sur un menu de restaurant. C'est le motif propre à l'application.
2. **Chaleureux et sobre.** Fond papier, encre brune, une seule couleur de marque (terre cuite). Les titres sont en serif, le reste dans la police du système. Pas de dégradés, pas d'illustrations, des ombres rares et teintées de brun.
3. **Le téléphone d'abord, d'une main.** Navigation en bas de l'écran, cibles d'au moins 44 px, rien d'essentiel au survol. Le desktop réorganise le même contenu, il n'en ajoute pas.
4. **Aujourd'hui saute aux yeux.** Le jour courant est le seul bloc teinté de l'écran.
5. **Un créneau sans repas est un état normal.** Il se dit sobrement (« Rien de prévu »), sans pointillés ni appel à l'action. L'interface ne compte pas les créneaux vides et ne suggère jamais qu'il manque quelque chose ; ajouter un plat reste possible, en retrait.
6. **Le hors-ligne est une situation normale.** En magasin, le réseau manque souvent : l'interface le dit calmement (ambre, jamais rouge) et précise ce que deviennent les modifications. Le rouge est réservé aux vraies erreurs.
7. **La couleur ne porte jamais seule une information.** Catégories et états ont toujours une icône et un libellé.
8. **Rien de ce qui a été saisi ne se perd sans prévenir.** Supprimer un plat ou une catégorie demande confirmation et dit ce que cela entraîne. Retirer un plat d'un repas est immédiat, mais annulable. Un conflit garde les deux versions.

## Fondations

### Couleurs

Thème clair sur `:root`, thème sombre sur `.dark` (convention shadcn/ui et next-themes). Valeurs complètes dans [`mockups/tokens.css`](mockups/tokens.css).

| Token | Clair | Sombre | Usage |
| --- | --- | --- | --- |
| `--background` | `#f8f3ea` | `#1a1612` | Fond de page (papier) |
| `--foreground` | `#2b2119` | `#f3ebdf` | Texte principal (encre brune) |
| `--card` | `#fffcf6` | `#241f19` | Cartes de jour, table, barres de navigation |
| `--primary` | `#a64b25` | `#e5906a` | Terre cuite : action principale, jour courant, élément actif |
| `--primary-foreground` | `#fff9f2` | `#2b1408` | Texte sur `--primary` |
| `--secondary` | `#ede4d5` | `#312a22` | Avatars, boutons secondaires |
| `--muted` | `#efe8db` | `#2d271f` | En-têtes de table, survol discret |
| `--muted-foreground` | `#655748` | `#b7aa99` | Texte secondaire, intitulés de créneau |
| `--accent` | `#f4e4d4` | `#3a2d22` | Survol, onglet actif |
| `--border` | `#e3d9c8` | `#3b332a` | Séparateurs décoratifs |
| `--input` | `#94836f` | `#7d6f60` | Contours qui délimitent une zone cliquable (≥ 3:1) |
| `--ring` | `#a64b25` | `#e5906a` | Anneau de focus clavier |
| `--today` | `#fae9da` | `#33251b` | Fond du jour courant |
| `--today-border` | `#d9a483` | `#8a5637` | Contour du jour courant |
| `--overlay` | brun à 45 % | noir à 60 % | Voile derrière un panneau ou une boîte de dialogue (ajouté au ticket #13) |
| `--success` / `-soft` | `#3d6b35` / `#e4eddb` | `#a3c795` / `#24321e` | Confirmation |
| `--warning` / `-soft` | `#8a5300` / `#fbebc6` | `#e8b95b` / `#3a2d10` | Hors ligne, en attente d'envoi |
| `--destructive` / `-soft` | `#b42318` / `#fce4df` | `#ef8377` / `#3d1f1a` | Erreur, suppression |

Chaque couleur d'état existe en trois rôles : la teinte forte (`--warning`), utilisable en texte ou en icône sur un fond clair comme en aplat ; son texte (`--warning-foreground`) ; et un fond doux (`--warning-soft`) pour les bandeaux, sur lequel on écrit en `--foreground` avec le titre dans la teinte forte.

**Étiquettes de catégorie.** Six teintes, chacune avec son fond et son texte : `--tag-sage`, `--tag-sand`, `--tag-clay`, `--tag-sky`, `--tag-plum`, `--tag-honey` (+ `-foreground`). Le jeu de départ n'en utilise que deux ; les maquettes montrent aussi trois catégories créées par le foyer, dont les deux des données de démonstration de l'application :

| Catégorie | Teinte | Icône Lucide |
| --- | --- | --- |
| Rapide (jeu de départ) | `honey` | `Zap` |
| Froid (jeu de départ) | `sky` | `Snowflake` |
| Au four (créée par le foyer, comme dans les données de démonstration) | `sage` | `Flame` |
| Mijoté (créée par le foyer, comme dans les données de démonstration) | `plum` | `Soup` |
| Végé (créée par le foyer) | `sand` | `Leaf` |
| — disponible | `clay` | — |

Végé prend `sand` parce que c'est la teinte que l'application donne d'elle-même à une cinquième catégorie : la moins utilisée, la première de la palette à égalité. Seul le jeu de départ a changé : les six teintes restent toutes disponibles pour une catégorie créée par le foyer (`sand` et `clay` comprises), comme les neuf pictogrammes (`Zap`, `Clock`, `Hourglass`, `Snowflake`, `Leaf`, `Flame`, `Star`, `Users`, `Soup`).

Les nouveaux écrans n'ajoutent aucune couleur à la palette. Seul `--overlay` est nouveau : c'est un voile translucide, nécessaire dès qu'un panneau s'ouvre par-dessus la page, et non une teinte.

### Contrastes

Ratios calculés selon WCAG 2.x sur les valeurs des tokens. Seuil AA : 4,5:1 pour le texte, 3:1 pour les icônes et les contours de composants.

| Couple (texte / fond) | Clair | Sombre |
| --- | --- | --- |
| `foreground` / `background` | 14,2 | 15,2 |
| `foreground` / `card` | 15,4 | 13,8 |
| `foreground` / `today` | 13,3 | 12,5 |
| `muted-foreground` / `background` | 6,3 | 7,9 |
| `muted-foreground` / `card` | 6,8 | 7,2 |
| `muted-foreground` / `today` | 5,9 | 6,5 |
| `primary` / `background` | 5,2 | 7,3 |
| `primary` / `card` | 5,6 | 6,6 |
| `primary` / `today` | 4,9 | 6,0 |
| `primary` / `accent` | 4,6 | 5,4 |
| `primary-foreground` / `primary` | 5,5 | 7,1 |
| `warning` / `warning-soft` | 5,4 | 7,4 |
| `destructive` / `destructive-soft` | 5,4 | 5,8 |
| `success` / `success-soft` | 5,2 | 7,2 |
| texte des étiquettes / leur fond (minimum des six) | 5,9 | 7,0 |
| `foreground` / `muted` | 12,9 | 12,4 |
| `muted-foreground` / `muted` (aide, bouton désactivé) | 5,7 | 6,4 |
| `primary` / `muted` | 4,7 | 5,9 |
| `destructive` / `background` (message d'erreur) | 5,9 | 7,0 |
| `destructive` / `card` | 6,4 | 6,3 |
| `destructive-foreground` / `destructive` (bouton Supprimer) | 6,5 | 6,9 |
| `warning-foreground` / `warning` (compteur de conflits) | 6,3 | 8,9 |
| `background` / `foreground` (message temporaire) | 14,2 | 15,2 |
| `input` / `background` (contour, seuil 3) | 3,3 | 3,7 |
| `input` / `card` (contour, seuil 3) | 3,6 | 3,4 |
| `input` / `muted` (contour, seuil 3) | 3,0 | 3,0 |

`--border` et `--today-border` sont décoratifs : ils ne portent aucune information à eux seuls (le jour courant a aussi une pastille « Aujourd'hui »).

### Typographie

| Rôle | Police | Taille / interligne | Graisse | Classes Tailwind |
| --- | --- | --- | --- | --- |
| Titre de page, desktop | display | 30 / 36 | 600 | `font-display text-3xl font-semibold tracking-tight` |
| Titre de page, mobile | display | 26 / 32 | 600 | `font-display text-[1.625rem]/8 font-semibold tracking-tight` |
| Jour courant, mobile | display | 24 / 32 | 600 | `font-display text-2xl font-semibold` |
| Jour | display | 20 / 28 | 600 | `font-display text-xl font-semibold` |
| Titre de connexion | display | 28 / 34 | 600 | `font-display text-[1.75rem]/[2.125rem] font-semibold tracking-tight` |
| Titre de panneau | display | 22 / 28 | 600 | `font-display text-[1.375rem]/7 font-semibold tracking-tight` |
| Titre de confirmation, d'état vide | display | 20 / 28 | 600 | `font-display text-xl font-semibold` |
| Nom de plat | sans | 16 / 24 | 500 | `text-base font-medium` |
| Champ de saisie | sans | 16 / 24 | 400 | `text-base` (jamais moins : en dessous, Safari sur iPhone zoome à la saisie) |
| Libellé de champ | sans | 14 / 20 | 600 | `text-sm font-semibold` |
| Chiffre du code de connexion | sans | 24 / 32 | 600, chiffres tabulaires | `text-2xl font-semibold tabular-nums` |
| Texte secondaire, bandeaux | sans | 14 / 20 | 400 | `text-sm` |
| Intitulé de créneau | sans | 12 / 16 | 600, capitales, interlettrage 0,08 em | `text-xs font-semibold uppercase tracking-[0.08em]` |
| Étiquette, onglet, pastille | sans | 12 / 16 | 600 | `text-xs font-semibold` |

- **Display** : Fraunces, une serif chaleureuse à graisse variable. Dans l'application, la servir avec `next/font` (elle est alors embarquée au build et fonctionne hors ligne). Les maquettes n'embarquent aucune police : elles utilisent la serif de l'appareil (Iowan Old Style sur Apple, la serif par défaut ailleurs).
- **Sans** : la police du système (San Francisco, Roboto, Segoe UI). Rien à télécharger, rendu natif sur téléphone.
- Aucun texte sous 12 px. Dates et compteurs en chiffres tabulaires (`tabular-nums`).

### Espacements

Grille de 4 px : c'est l'échelle par défaut de Tailwind, à utiliser telle quelle.

| Usage | Valeur | Tailwind |
| --- | --- | --- |
| Marge de page, mobile | 16 px | `px-4` |
| Marge de page, desktop | 32 px | `px-8` |
| Padding d'une carte de jour | 16 px | `px-4` |
| Écart entre deux jours, mobile | 12 px | `gap-3` |
| Écart nom de plat → étiquettes | 8 px | `gap-2` |
| Écart entre deux étiquettes | 4 px | `gap-1` |
| Hauteur minimale d'une ligne cliquable | 44 px | `min-h-11` |
| Barre d'onglets mobile | 56 px + zone sûre | `min-h-14` + `pb-[env(safe-area-inset-bottom)]` |
| Barre latérale desktop | 240 px | `w-60` |

### Rayons

`--radius: 0.75rem` (12 px). shadcn/ui en dérive le reste.

| Nom | Valeur | Usage |
| --- | --- | --- |
| `rounded-sm` | 8 px | Petits éléments |
| `rounded-md` | 10 px | Ligne de plat au survol |
| `rounded-lg` | 12 px | Boutons, bandeaux, éléments de navigation |
| `rounded-xl` | 16 px | Cartes de jour, table de la semaine |
| `rounded-full` | — | Étiquettes, pastilles, boutons ronds, avatar |

### Ombres et mouvement

- Deux ombres seulement, teintées de brun : `--elevation-sm` (tables desktop, carte de connexion) et `--elevation-md` (jour courant sur mobile, et tout ce qui flotte : panneau, boîte de dialogue, menu, message temporaire, bouton flottant). Le reste se distingue par les fonds et les filets.
- Transitions courtes : `--motion-fast` (120 ms) pour les survols, `--motion-base` (200 ms) pour les changements d'état, sauf la réponse à un toucher (ci-dessous), courbe `--motion-ease`.
- `prefers-reduced-motion` : plus de transition ni de défilement animé ; l'icône de synchro tourne très lentement au lieu de s'arrêter, pour rester lisible comme « en cours ».

#### Réponse au toucher

Une réponse à un geste ne s'anime pas : 200 ms de transition se voient, et font croire que l'application hésite (#244).

- **Onglets, sur téléphone** : l'onglet se marque dès que le doigt se pose, sans transition ; l'écran s'ouvre quand le doigt se lève, sans attendre le `click`. Entre les deux, on peut encore changer d'avis.
- **Annuler** : glisser le doigt de plus de 10 px, ou le lever hors de l'onglet, n'ouvre rien, et la marque revient à l'écran affiché. Un défilement commencé sur la barre fait défiler. Agir dès le contact est exclu : on ne pourrait plus se reprendre (WCAG 2.5.2).
- **Souris, clavier, lecteur d'écran** : le `click`, comme partout.
- **Dans une rangée qui défile de côté** (pastilles) : la marque attend le `click`, elle aussi sans transition. Au contact, elle clignoterait à chaque défilement.
- Les transitions restent pour ce qui n'est pas la réponse à un toucher : survol, article qui descend dans « Pris », fond d'une ligne qui vient d'arriver.

### Icônes

[Lucide](https://lucide.dev), la bibliothèque de shadcn/ui, en trait de 2 px. Les classes des maquettes reprennent les noms Lucide (`.icon-cooking-pot` → `CookingPot`).

| Usage | Icône |
| --- | --- |
| Semaine, Plats, Courses, Historique | `CalendarDays`, `CookingPot`, `ShoppingBasket`, `History` |
| Ajouter | `Plus` |
| À jour, synchro, hors ligne, erreur | `CloudCheck`, `RefreshCw`, `CloudOff`, `TriangleAlert` |
| Modification en attente d'envoi | `CloudUpload` |
| Marque (provisoire) | `Soup` |
| Rechercher, fermer ou effacer, cocher | `Search`, `X`, `Check` |
| Retour, lien vers un écran | `ArrowLeft`, `ChevronRight` |
| Catégories, modifier, supprimer | `Tags`, `Pencil`, `Trash2` |
| Poignée d'ingrédient, monter, descendre | `GripVertical`, `ArrowUp`, `ArrowDown` |
| Magasin d'un ingrédient, ouvrir le choix | `Store`, `ChevronDown` |
| Options d'un article ou d'un repas, ligne cochée en partie | `Ellipsis`, `Minus` |
| Texte libre dans un repas | `StickyNote` |
| Note d'un repas, déplacer ou échanger un repas | `MessageSquareText`, `ArrowRightLeft` |
| Conflit (doublon), noms proches | `Copy` |
| Mode Tableau : liste ou tableau, tri, lien de recette, erreur | `List`, `Table2`, `ArrowUpDown`, `ExternalLink`, `CircleAlert` |
| Mode Tableau : ouvrir le panneau, nettoyer, fusionner (lot 2) | `PanelRightOpen`, `BrushCleaning`, `Merge` |
| Liste de courses : ordonner, passer en pas urgent, remettre à acheter | `ArrowUpDown`, `ArrowDownToLine`, `ArrowUpToLine` |
| Articles réguliers, importer une liste | `Repeat`, `ListPlus` |
| Recevoir le code, reconnexion requise, information | `Mail`, `KeyRound`, `Info` |
| Appareils connectés, téléphone ou tablette, ordinateur, se déconnecter | `MonitorSmartphone`, `Smartphone`, `Monitor`, `LogOut` |
| Pictogrammes de catégorie proposés | `Zap`, `Clock`, `Hourglass`, `Snowflake`, `Leaf`, `Flame`, `Star`, `Users`, `Soup` ; `Ban` pour « aucun » |

## La vue semaine

Sept jours glissants à partir d'aujourd'hui. Même structure aux deux largeurs : jour → déjeuner et dîner → plats.

### Mobile (< 1024 px)

- **En-tête** : titre, période, nombre de repas prévus (un simple total, sans objectif à atteindre). À droite, l'état de synchronisation et le compte. L'en-tête défile avec la page.
- **Ruban de semaine** : sept pastilles, collées en haut au défilement. Chaque pastille montre deux points, déjeuner puis dîner : plein si le repas est prévu, à peine visible sinon. On voit d'un coup d'œil quels jours sont occupés. Un appui fait défiler jusqu'au jour.
- **Un jour = une carte.** Le jour courant est teinté, bordé, avec la pastille « Aujourd'hui ».
- **Un créneau** : son intitulé en petites capitales, un bouton « + » pour ajouter un plat, puis les plats.
- **Un plat** : une ligne cliquable de 44 px au moins — nom, points de conduite, étiquettes calées à droite. Si la place manque, les étiquettes passent sous le nom.
- **Un créneau sans repas** : une seule ligne — l'intitulé, la mention « Rien de prévu » et un « + » en retrait (gris, sans fond teinté).
- **Navigation** : quatre onglets en bas (Semaine, Plats, Courses, Historique), l'onglet actif sur une pastille teintée, un compteur d'articles sur Courses.

### Desktop (≥ 1024 px)

- **Navigation** dans une barre latérale de 240 px : marque, quatre entrées, puis l'état de synchronisation et le compte en pied.
- **La semaine devient une table** : un jour par ligne, deux colonnes (déjeuner, dîner). Les intitulés de créneau passent en en-têtes de colonnes. Le jour courant est une ligne teintée avec un filet terre cuite à gauche.
- Les sept jours tiennent presque sans défilement sur un écran de 800 px de haut.
- Un créneau sans repas affiche la même mention « Rien de prévu » et le même « + » en retrait que sur mobile.
- Un raccourci « Liste de courses » dans l'en-tête, avec le nombre d'articles.

### Les quatre cas d'un jour

| Cas | Dans la semaine d'exemple | Rendu |
| --- | --- | --- |
| Déjeuner et dîner | Samedi, dimanche, mercredi | Deux créneaux avec leurs plats, deux points pleins dans le ruban |
| Déjeuner seul | Lundi | Le dîner affiche « Rien de prévu » |
| Dîner seul | Mardi, jeudi | Le déjeuner affiche « Rien de prévu » |
| Aucun repas | Vendredi | Deux lignes « Rien de prévu » : la carte (ou la ligne de table) reste, plus courte |

Les deux créneaux restent toujours affichés, dans le même ordre : la position d'un repas ne change jamais, et on peut ajouter un plat à n'importe quel créneau sans étape intermédiaire.

Sur très petit écran, quand un créneau fait moins de 18 rem de large, les étiquettes passent sous le nom du plat et les points de conduite disparaissent (requête de conteneur dans `mockup.css`).

### Note d'un repas (ticket #177)

Écrans [`semaine.html`](mockups/semaine.html) (jeudi soir et vendredi midi), `?vue=menu`, `note`, `note-modifier`, `note-longue`, `note-retiree` ; [`historique.html`](mockups/historique.html) (mardi 15 et jeudi 10), `?vue=reprise` ; [`conflits.html?vue=note`](mockups/conflits.html?vue=note).

Décisions du client : une note par repas (« 6 personnes, invités »), visible dans Menus et dans l'historique, jamais dans la liste de courses.

#### La reconnaître

| | Ce que c'est | Rendu |
| --- | --- | --- |
| Plat | Ce qu'on mange, avec une fiche et des ingrédients | 16 px, points de conduite, étiquettes |
| Texte libre | Ce qui prend la place d'un plat (« Restaurant ») | 16 px, italique, icône de feuille |
| **Note** | Une précision sur le repas, qui ne remplace rien | 14 px, droit, dans un encart teinté, icône de message, toujours après les plats |

L'interface dit « note » pour elle seule ; l'autre reste un « texte libre ».

#### L'ajouter, la modifier, la retirer

- **Un bouton « … »** apparaît dans chaque créneau, à gauche du « + », en gris. Son menu ([`?vue=menu`](mockups/semaine.html?vue=menu)) contient « Ajouter une note » (ou « Modifier la note ») et « Déplacer le repas ».
- **La note s'écrit dans un panneau** ([`?vue=note`](mockups/semaine.html?vue=note)) : en bas de l'écran sur téléphone, au-dessus du clavier ; boîte de dialogue sur ordinateur. Le curseur est déjà dans le champ. « Enregistrer » ou Entrée valide ; Échap ou la croix ferme sans enregistrer.
- **Toucher une note** ouvre directement ce panneau ([`?vue=note-modifier`](mockups/semaine.html?vue=note-modifier)), sans passer par le menu. « Retirer la note » s'y trouve ; vider le champ et enregistrer la retire aussi.
- **Retirer est immédiat**, avec « Note retirée du dîner de jeudi. Annuler » ([`?vue=note-retiree`](mockups/semaine.html?vue=note-retiree)).
- **Un créneau sans plat peut porter une note** (vendredi midi : « 8 personnes, menu à décider »). Il affiche toujours « Rien de prévu », son point reste vide dans le ruban et il ne compte pas dans les repas prévus : on sait qui vient, pas encore ce qu'on mange.
- **120 caractères au plus**, comme un plat ou un texte libre, sans retour à la ligne. Le nombre de caractères restants s'affiche pour les 20 derniers. La note va à la ligne et se lit **toujours en entier** ([`?vue=note-longue`](mockups/semaine.html?vue=note-longue)) : trois ou quatre lignes sur un téléphone, jamais de « … ».

#### Historique et conflits

- **Historique** : la note est sous les plats du repas, en 14 px avec son icône. Un créneau qui n'avait qu'une note apparaît, avec « Rien de prévu », sans compter comme un repas. La note s'y lit, elle ne s'y modifie pas.
- **« Reprendre ce repas »** ne reprend pas la note : « 6 personnes, invités » vaut pour ce soir-là. Le panneau le dit.
- **Conflits à trier** : type « Note d'un repas », titre « Dîner de jeudi 24 décembre ». Deux cas :
  - « Alex et vous avez modifié la note de ce repas en même temps. » Deux versions, « Garder cette version » sous chacune.
  - « Alex a retiré la note de ce repas pendant que vous la modifiiez. Elle a été conservée. » « Garder la note » ou « Retirer la note ».
- Pas de « Garder les deux » : un repas n'a qu'une note. En attendant le tri, Menus affiche la version en place.

À valider :

| # | Question | Recommandation |
| --- | --- | --- |
| 1 | **L'encart sous les plats**, en petit et droit, pour ne pas confondre la note avec un texte libre ? | Oui. |
| 2 | **Un bouton « … » par créneau**, qui sert à la note et au déplacement ? Il prend 44 px : sur un petit écran d'ordinateur, les étiquettes passent plus souvent sous le nom du plat. | Oui : un seul bouton pour les deux demandes, le même partout. |
| 3 | **Un créneau sans plat** peut porter une note seule, sans compter comme un repas prévu ? | Oui. |
| 4 | **120 caractères**, affichés en entier ? Ou une note plus longue, coupée à deux lignes ? | 120 caractères, en entier. |
| 5 | Dans l'**historique**, une note sans plat apparaît aussi ? | Oui. |
| 6 | **« Reprendre ce repas »** laisse la note au repas passé ? | Oui. |
| 7 | **Deux notes modifiées en même temps** : on choisit l'une ou l'autre, sans « Garder les deux » ? | Oui. |

### Déplacer un repas (ticket #177)

Écrans `semaine.html` : [`?vue=deplacer`](mockups/semaine.html?vue=deplacer), `deplace`, `echange`, `glisser` (ordinateur).

Décisions du client : le repas entier se déplace (plats, textes libres, note) ; si le créneau d'arrivée est pris, les deux repas s'échangent ; ce qui est déjà coché dans la liste de courses pour ce repas le reste.

#### Par les boutons, sur téléphone et ordinateur

1. « … » du repas, puis « Déplacer le repas ».
2. Un panneau montre la période en deux colonnes, déjeuner et dîner, un jour par ligne ([`?vue=deplacer`](mockups/semaine.html?vue=deplacer)). **Chaque case dit d'avance ce qui se passera** : « Libre », ou « ⇄ Échanger avec Omelette aux champignons ». Le créneau de départ est marqué « Le repas est ici ».
3. Un appui sur une case, et c'est fait : pas de bouton à valider, pas de confirmation.
4. Un message dit le résultat, avec « Annuler » : « Repas déplacé au dîner de vendredi. » ([`?vue=deplace`](mockups/semaine.html?vue=deplace)) ou « Dîner de jeudi échangé avec le dîner de mercredi. » ([`?vue=echange`](mockups/semaine.html?vue=echange)). « Annuler » remet les deux créneaux comme avant, d'un seul coup.

- **Créneaux proposés** : tous ceux de la période prévue, aujourd'hui compris, y compris quand elle dépasse 7 jours (le panneau défile). Pas les jours passés, qui appartiennent à l'historique, ni les jours après la période, qu'on ne verrait plus dans Menus.
- **Le contenu d'une case** tient sur deux lignes au plus ; son nom accessible dit tout.
- **La page ne défile pas** après le déplacement.

#### Cas particuliers

| Le créneau | Ce qui se passe |
| --- | --- |
| N'a que des textes libres (« Restaurant ») | Se déplace comme un repas |
| N'a qu'une note | Le menu dit « Déplacer la note » ; message « Note déplacée au dîner de vendredi. » |
| Est vide | Le menu ne propose pas de déplacer |
| D'arrivée n'a qu'une note | Il est pris : la case dit « Échanger avec Note : 8 personnes, menu à décider » |

#### À la souris, en plus

Sur ordinateur, on peut aussi saisir un repas dans sa case et le glisser vers une autre ([`?vue=glisser`](mockups/semaine.html?vue=glisser)). La case visée est entourée de pointillés et dit « Échanger » ou « Déplacer ici » avant qu'on relâche ; Échap annule. Même résultat, même message que par les boutons. Un clic sans mouvement ouvre toujours la fiche du plat.

Pas de glissement sur le téléphone : la semaine y fait plusieurs écrans de haut, et l'appui long gênerait le défilement.

#### Clavier et lecteur d'écran

- Le chemin par les boutons est l'équivalent complet du glissement : « … » se nomme « Dîner de jeudi : note, déplacer » et ouvre un menu ; chaque case est un bouton : « Dîner de mercredi 23 : échanger avec Omelette aux champignons », « Dîner de vendredi 25, libre : déplacer ici ».
- À l'ouverture, le focus va sur la première case ; Échap ferme sans rien déplacer. Après le déplacement, il revient au « … » du créneau de départ, qui existe toujours, et le message est annoncé (`role="status"`).

Variantes écartées : choisir la case puis valider (un appui de plus, alors que la case annonce déjà l'échange et qu'« Annuler » rattrape une erreur) ; une boîte « Échanger ces deux repas ? » à chaque fois ; ajouter le repas à celui déjà prévu (contraire à la décision d'échanger).

À valider :

| # | Question | Recommandation |
| --- | --- | --- |
| 1 | **Une case annonce l'échange, un appui le fait**, sans confirmation, avec « Annuler » ? | Oui. |
| 2 | **Seulement la période prévue**, à partir d'aujourd'hui ? | Oui. |
| 3 | **Le glissement à la souris** sur ordinateur, en plus des boutons ? | Oui, mais après les boutons, qui suffisent seuls. |
| 4 | **Pas de glissement sur le téléphone** ? | Oui, les boutons seulement. |
| 5 | **Une note seule** peut être déplacée, et échangée avec un repas ? | Oui : même règle pour tout ce que contient un créneau. |

#### Ajouts au design system (ticket #177)

| Classe | Rôle |
| --- | --- |
| `.ingredient__add`, `.ingredient__add--ready` | Le « + » de la ligne d'ajout ; plein quand il y a un texte à ajouter |
| `.meal__actions`, `.mealmenu` | « … » et « + » d'un créneau, et le menu du « … » |
| `.mealnote`, `.mealnote--read` | Note d'un repas, à toucher ou en lecture |
| `.hmeal__note`, `.noteline` | Note dans l'historique, dans une carte de conflit |
| `.notefield` | Champ de la note |
| `.movegrid`, `.movecell` | Choix du créneau d'arrivée : `--free` (libre), `--here` (départ) |
| `.meal--source`, `.meal--target`, `.dropcue`, `.dragcard` | Glissement à la souris |
| `.kbd`, `.sheet--kbd`, `.is-focus` | Outils de maquette : clavier du téléphone, panneau au-dessus de lui, curseur dessiné |

## Plats

Le carnet de plats du foyer ([`plats.html`](mockups/plats.html)), deuxième entrée de la navigation.

- **Liste** par ordre alphabétique. Une ligne = un plat : son nom, ses catégories, son nombre d'ingrédients. Toute la ligne ouvre le plat. Sur mobile c'est une liste dans une carte ; sur desktop, une table à trois colonnes.
- **Recherche** par nom, dès la première lettre, sans tenir compte des accents ni de la casse. Une croix efface la saisie.
- **Filtre par catégorie** : une rangée de puces, « Tous » puis une par catégorie. Sur mobile la rangée défile horizontalement. Recherche et filtre se combinent ; une ligne rappelle alors le nombre de résultats (« 3 plats sur 15 ») et propose « Tout afficher ».
- **Aucun résultat** : l'écran le dit et propose de créer le plat cherché, avec son nom déjà saisi.
- **Aucun plat** (premier lancement) : une explication en une phrase et un seul bouton. La recherche et le filtre n'apparaissent pas tant qu'il n'y a rien à chercher.
- **Créer un plat** : bouton flottant en bas à droite sur mobile, au-dessus de la barre d'onglets ; bouton dans l'en-tête sur desktop.
- **Gérer les catégories** : icône étiquettes à côté de la recherche sur mobile, bouton « Catégories » dans l'en-tête sur desktop.
- Un plat modifié hors ligne porte la même petite flèche « en attente d'envoi » que dans la vue semaine.

### Formulaire de plat

Un seul formulaire pour créer et modifier ([`plat.html`](mockups/plat.html)). Il s'ouvre par-dessus l'écran d'où l'on vient : plein écran sur mobile, boîte de dialogue de 576 px sur desktop. Le pied (Annuler, Enregistrer) reste visible ; le contenu défile.

- **Nom** : seul champ obligatoire.
- **Catégories** : une puce par catégorie, on en active autant qu'on veut, ou aucune. Une puce active est pleine et cochée. « Nouvelle catégorie » ouvre un champ sur place : la catégorie créée est cochée pour ce plat et disponible pour tous les autres ; sa couleur et son pictogramme se règlent plus tard dans l'écran Catégories.
- **Ingrédients** : une ligne par ingrédient, en texte libre, sans quantité ni unité. Chaque ligne est un champ modifiable sur place, avec une poignée à gauche et une croix à droite. La dernière ligne, en pointillés, sert à ajouter : Entrée valide et passe à la suivante, ce qui permet d'enchaîner la saisie au clavier du téléphone.
- **Magasin d'un ingrédient** : voir ci-dessous.
- **Ordre des ingrédients** : on glisse une ligne par sa poignée (la ligne se soulève, les autres lui font de la place). Un appui simple sur la poignée ouvre un menu « Monter / Descendre » : le glissement n'est jamais le seul moyen (WCAG 2.5.7). Au clavier : Espace pour saisir la ligne, flèches pour la déplacer.
- **Supprimer une ligne** est immédiat : rien n'est écrit tant qu'on n'a pas enregistré.
- **Enregistrer** écrit toutes les modifications d'un coup. Fermer avec des modifications non enregistrées demande confirmation (non maquetté : même boîte que la suppression, « Quitter sans enregistrer ? »).
- **Supprimer le plat** : en bas du formulaire, en rouge discret. Une confirmation nomme le plat et dit ce que la suppression entraîne (les repas à venir où il est prévu).

### Bouton « + » des ingrédients (ticket #177)

Écrans [`plat.html?vue=saisie-1`](mockups/plat.html?vue=saisie-1) à `saisie-4` (trois ingrédients enchaînés, clavier ouvert), `lignes` (variante écartée).

Demande du client : « un bouton plus pour ajouter une ligne ». Le « + » à gauche de la ligne d'ajout n'était qu'un dessin : il devient un bouton de 44 px, au même endroit.

- **La ligne contient un texte** : le « + » est plein, couleur d'accent. L'appui ajoute l'ingrédient au-dessus et vide la ligne ; le curseur y reste, le clavier du téléphone ne se ferme pas.
- **La ligne est vide** : le « + » est gris. L'appui met le curseur dans la ligne et ouvre le clavier. Il n'ajoute pas d'ingrédient vide et n'affiche pas d'erreur.
- **Entrée** (« suivant » sur le téléphone) fait exactement la même chose que le « + » : rien ne change pour qui l'utilise.
- **Magasin** : la nouvelle ligne reprend celui de la précédente, comme aujourd'hui.
- **La ligne d'ajout reste visible au-dessus du clavier** : la liste défile d'une ligne à chaque ajout, le « + » garde sa place sous le doigt.
- **Clavier et lecteur d'écran** : le bouton s'appelle « Ajouter l'ingrédient » et précède le champ ; après l'ajout, le focus est dans le champ et une région `aria-live` annonce « Pommes ajouté, 2 ingrédients ». Pour que le clavier du téléphone reste ouvert, le bouton ne doit pas prendre le focus au toucher.

Variante écartée, plusieurs lignes vides d'avance ([`?vue=lignes`](mockups/plat.html?vue=lignes)) : un bouton « Ajouter une ligne » sous la liste, autant de lignes que d'appuis. Elle suit vos mots à la lettre, mais il faut un appui de plus avant le premier ingrédient, passer d'un champ à l'autre, et que faire des lignes laissées vides. Écarté aussi : le « + » à droite du champ. La croix « Supprimer » de l'ingrédient ajouté viendrait juste au-dessus, à portée d'un second appui trop rapide.

À valider :

| # | Question | Recommandation |
| --- | --- | --- |
| 1 | **Le « + » à gauche de la ligne** devient un bouton qui ajoute l'ingrédient et prépare la ligne suivante ? Ou un bouton « Ajouter une ligne » sous la liste, avec plusieurs lignes vides (`?vue=lignes`) ? | Le « + » à gauche : une ligne vide est toujours prête. |
| 2 | **Ligne vide** : le « + » place le curseur et ouvre le clavier, sans rien ajouter ? | Oui. |
| 3 | **Le même « + »** dans la liste de courses et dans les articles réguliers, où il est aussi un dessin et où une coche à droite valide ? | Oui, à la place de la coche, pour un seul geste partout. Non maquetté. |

### Magasin d'un ingrédient

Chaque ligne d'ingrédient porte un magasin par défaut, facultatif ([`plat.html?vue=magasin`](mockups/plat.html?vue=magasin)). C'est lui qui rangera l'ingrédient dans la bonne section de la liste de courses.

- **Sur mobile, le libellé garde toute la largeur** ; le magasin est une ligne discrète sous le champ (icône, nom, chevron), haute de 44 px. Deux champs côte à côte à 375 px laisseraient une dizaine de caractères à chacun. **Sur desktop**, le magasin est à droite du libellé, sur la même ligne.
- **Une nouvelle ligne reprend le magasin de la précédente.** La ligne d'ajout l'affiche avant même la saisie : on voit où ira l'ingrédient, et on n'y touche que quand le magasin change. Saisir une série revient donc à taper un libellé, Entrée, le suivant ; en saisissant magasin par magasin, on choisit une fois par magasin. La première ligne d'un nouveau plat est « Sans magasin ».
- **Le magasin n'est jamais sur le chemin de la saisie** : Entrée dans un libellé passe au libellé suivant, pas au magasin. Au clavier, le magasin suit son libellé dans l'ordre de tabulation.
- **Choisir** : un appui sur le magasin ouvre la liste des magasins du foyer, précédée de « Sans magasin » ; un appui choisit et referme. Panneau du bas sur mobile (les choix sous le pouce), menu ancré à la ligne sur desktop. Changer le magasin d'une ligne ne modifie pas les lignes déjà saisies.
- **Créer un magasin à la volée** : le champ « Nouveau magasin », en bas de cette liste. Le magasin créé est choisi pour la ligne et proposé ensuite pour tous les ingrédients, de tous les plats.
- **Sans magasin** s'écrit en gris, sans insister : c'est un état normal. L'ingrédient ira dans une section à part de la liste de courses.
- **En lecture** (fiche d'un plat depuis la semaine), le magasin est écrit à droite de chaque ingrédient.
- **Déplacer une ligne** emporte son magasin.

Renommer, supprimer et ordonner les magasins se fait dans l'écran [Magasins](#magasins). Les magasins des maquettes (Marché, Supermarché, Boucherie, Magasin bio) sont des exemples.

### Mode Tableau (ordinateur, ticket #102)

Décision du client (ticket #102) : sur ordinateur, le carnet de plats doit se tenir comme une base de données, qu'on corrige vite et qu'on nettoie ([`tableau.html`](mockups/tableau.html)). Ce premier lot couvre le tableau, l'édition dans la cellule, les actions sur plusieurs plats à la fois et les filtres de nettoyage. La fusion des doublons (lot 2), l'édition des ingrédients dans le tableau, l'import et l'export ne sont pas dessinés, et la liste sur téléphone ne change pas.

- **Bascule Liste / Tableau**, dans l'en-tête de l'écran Plats, avant « Catégories ».
  - Elle n'existe qu'à partir de 1024 px. En dessous, elle disparaît et la liste s'affiche, quel que soit le choix.
  - Le choix est mémorisé sur l'appareil, sans synchronisation : chacun garde le sien. L'adresse reste `/plats`.
  - Dans l'application, c'est un groupe de deux boutons `aria-pressed`. Les maquettes utilisent deux liens, seulement pour passer d'une page à l'autre.
- **Colonnes** :
  - une case à cocher, puis Nom, Type, Catégories ;
  - Ingrédients (leur nombre) et Recette (le site du lien) ;
  - Repas : le nombre de repas, passés et prévus ;
  - Dernier : la date du dernier repas passé ; à défaut, la date prévue derrière une icône de calendrier ; sinon « Jamais ».

  L'« Utilisation » du ticket devient donc deux colonnes, Repas et Dernier, pour pouvoir trier sur l'une ou l'autre. Toutes deux sont en lecture seule.
- **Le nom** sert d'en-tête de ligne. Dans la colonne Type, « Plat », le type par défaut, s'écrit en gris : Entrée et Dessert ressortent.
- **Tri** :
  - Un clic sur un en-tête trie, un second clic inverse le sens. Par défaut, le tableau est trié par nom, de A à Z.
  - Le sens est montré par une flèche terre cuite et annoncé par `aria-sort`. Les autres en-têtes affichent une double flèche au survol et au focus.
  - Catégories trie sur le nom de la première catégorie ; Recette met d'abord les plats qui ont un lien.
  - La recherche et les filtres restent au-dessus du tableau, comme dans la liste.
- **Densité** :
  - Lignes de 44 px (56 dans la liste), texte de 14 px, une seule ligne par plat. La densité vient de la hauteur des lignes : les cibles gardent leurs 44 px.
  - À 1280 px, une quinzaine de plats tiennent à l'écran. Avec 200 plats, la page défile : l'en-tête du tableau reste en haut, la barre d'actions en bas. Pas de pagination ; on réduit avec la recherche et les filtres.
  - À 1024 px, rien ne défile horizontalement. Les catégories se réduisent à leur pictogramme (nom au survol, et toujours lu par les lecteurs d'écran), le lien de recette à « Lien », et les noms longs sont coupés (nom entier au survol).

#### Édition dans la cellule

- **États d'une cellule** :
  - Au repos : texte simple.
  - Survol : la ligne se teinte et la cellule modifiable sous la souris prend un contour. Une cellule vide propose son action, par exemple « + Ajouter un lien ».
  - Cellule active au clavier : contour terre cuite de 2 px.
  - En édition : fond de carte, contour terre cuite, et le champ occupe toute la cellule.
- **Ouvrir l'édition** se fait comme dans un tableur : double clic, clic sur la cellule déjà active, ou Entrée ou F2 au clavier. Taper une lettre sur Nom ou Recette commence l'édition en remplaçant le contenu.
- **Nom et Recette** : un champ texte. Entrée ou Tab enregistrent ; Échap rend la valeur d'avant. Vider le champ Recette retire le lien.
- **Type** : une liste de trois choix sous la cellule (Entrée, Plat, Dessert), le choix actuel coché. Choisir au clavier (flèches puis Entrée) ou d'un clic enregistre et referme la liste.
- **Catégories** :
  - Les pastilles de toutes les catégories s'ouvrent sous la cellule, comme dans le formulaire.
  - Espace coche ou décoche. Entrée ou un clic en dehors enregistrent ; Échap annule les changements faits dans la cellule.
  - Créer une catégorie reste réservé au formulaire et à l'écran Catégories.
- **Ingrédients** :
  - Entrée ou un clic ouvre le formulaire du plat dans un panneau à droite ([`?vue=panneau`](mockups/tableau.html?vue=panneau)), large de 544 px et sur toute la hauteur. Le tableau reste visible à gauche, sous le voile.
  - Enregistrer ou fermer rend le focus à la cellule.
  - Le panneau montre le formulaire des maquettes, qui n'a pas encore les champs Type et Lien de la recette (un autre ticket les ajoutera). Dans l'application, c'est le formulaire livré.
- **Erreurs** :
  - Une valeur refusée laisse la cellule en édition, avec un contour rouge. Une bulle sous la cellule dit pourquoi, avec les textes du formulaire : « Donnez un nom au plat. », « Seules les adresses web en http:// ou https:// sont acceptées. ».
  - Rien n'est écrit tant que la valeur est refusée ; Échap rend la valeur d'avant.
- **Enregistrement** :
  - Une cellule validée est écrite tout de suite dans la base locale, comme une modification faite dans le formulaire, puis synchronisée.
  - Pas de message « Annuler » pour une seule cellule : Échap suffit avant de valider.
  - Hors ligne, la ligne porte la flèche « en attente d'envoi ».

#### Sélection et actions en lot

- **Case de chaque ligne** : cible de 44 px, dessin de 18 px. Une ligne cochée prend le fond `accent`. Un clic avec Maj coche toute la plage depuis la dernière case cochée.
- **Case d'en-tête** : vide, partielle (un tiret) ou pleine. Elle coche ou décoche tout le résultat filtré, pas seulement les lignes visibles à l'écran.
- **Barre d'actions** :
  - Elle apparaît dès qu'une ligne est cochée, collée en bas de l'écran et centrée sur le tableau. Elle tient sur une ligne à 1280 px, sur deux à 1024 px.
  - De gauche à droite : vider la sélection (croix), le nombre de plats sélectionnés, « Ajouter une catégorie », « Retirer une catégorie », « Définir le type », la place de « Fusionner », puis « Supprimer ».
- **Ajouter une catégorie** ouvre le menu des catégories. Celles que tous les plats cochés portent déjà sont grisées (« Déjà sur les 3 ») ; les autres disent sur combien de plats elles sont déjà.
- **Retirer une catégorie** propose les catégories présentes sur au moins un plat coché, avec leur nombre.
- **Définir le type** propose Entrée, Plat et Dessert.
- **Après une action** :
  - Le changement est fait tout de suite et la sélection reste, pour enchaîner une autre action.
  - Le message « Annuler » dit ce qui a été fait (« « Rapide » ajoutée à 3 plats. ») et s'affiche au-dessus de la barre. Annuler défait toute l'action.
- **Supprimer** :
  - Une confirmation (`ConfirmDialog`) compte les plats et en nomme jusqu'à trois (« et 9 autres »). Elle dit de quels repas à venir ils seront retirés ; les repas passés gardent leur nom.
  - Après la suppression, le message « Annuler » s'affiche aussi.
- **Fusionner** (lot 2) a sa place réservée dans la barre, entre « Définir le type » et « Supprimer ». La maquette la dessine en pointillés pour la repérer : elle n'est pas à développer.

#### Filtres de nettoyage

- **Où** : une troisième rangée de filtres, sous les catégories et les types, introduite par « À nettoyer » et un filet pointillé. Ils n'existent qu'en mode Tableau.
- **Les quatre filtres** :
  - « Sans catégorie » et « Sans ingrédient » ;
  - « Jamais planifié » : aucun repas, ni passé ni prévu ;
  - « Noms proches » : les plats regroupés, sous un intitulé ambré, sans tri. C'est là que s'ouvrira la fusion du lot 2. La règle de proximité (un nom qui prolonge l'autre, sans tenir compte des accents ni de la casse ; une distance d'édition ?) reste à fixer avec les développeurs.
- **Comment ils se combinent** :
  - Chacun affiche le nombre de plats concernés, parmi ceux que laissent la recherche et les autres filtres.
  - Un seul filtre de nettoyage à la fois, combiné avec la recherche et les autres filtres. La ligne de résultat le rappelle : « 2 plats sur 15 · Sans ingrédient », puis « Tout afficher ».
- **Rien à nettoyer** : quand un filtre ne trouve rien, un état vide le dit (« Tous vos plats ont au moins une catégorie. ») et propose « Voir tous les plats ».

#### Clavier

Le tableau suit le motif « grid » de l'ARIA APG : un seul arrêt de tabulation pour tout le tableau, puis les flèches à l'intérieur.

| Touche | Effet |
| --- | --- |
| Tab | Entre dans le tableau sur la dernière cellule active (la première au départ), puis en sort vers la barre d'actions. En édition : enregistre et passe à la cellule modifiable suivante de la ligne. |
| Flèches | Déplacent la cellule active, en-têtes compris. |
| Début, Fin | Première ou dernière cellule de la ligne ; avec Ctrl (⌘ sur Mac), du tableau. |
| Page préc., Page suiv. | Dix lignes plus haut ou plus bas. |
| Entrée, F2 | Ouvre l'édition de la cellule, ou le panneau pour Ingrédients. Sur un en-tête : trie. En édition : enregistre. |
| Une lettre | Sur Nom ou Recette, commence l'édition en remplaçant le contenu. |
| Échap | En édition : annule et rend la valeur d'avant. Sinon, s'il y a une sélection : la vide. |
| Espace | Sur une case : coche ou décoche la ligne. Ailleurs, avec Maj : coche la ligne de la cellule active. |
| Ctrl + A (⌘ + A) | Coche tout le résultat filtré. |
| Suppr, Retour arrière | Sur Recette : retire le lien, avec le message « Annuler ». Ne supprime jamais un plat. |

Pour les lecteurs d'écran :

- le tableau a le rôle `grid`, avec `aria-multiselectable` ;
- `aria-rowcount` donne le nombre total de lignes, même quand on défile ;
- chaque ligne porte `aria-selected`, et Repas et Dernier portent `aria-readonly` ;
- la colonne triée porte `aria-sort` ;
- le nombre de plats sélectionnés est annoncé (`aria-live="polite"`) ;
- sous une cellule, le choix du type est une `listbox` et celui des catégories un groupe de boutons à bascule.

#### Ajouts au design system

- **Composants** :
  - la bascule `.viewswitch` ;
  - le tableau `.dtable` et ses cellules `.dcell` (états `is-hover`, `is-active`, `is-edit`, `is-error`) ;
  - la case `.dcheck`, le choix sous une cellule `.dpop` et la bulle d'erreur `.dcell__error` ;
  - la barre d'actions `.bulkbar`, la rangée de filtres `.cleanrow` et le compteur `.chip__count` ;
  - le panneau latéral `.sheet--side`, et `kbd` pour les touches.
- **Icônes** : `List`, `Table2`, `ArrowUpDown`, `ExternalLink`, `Merge`, `CircleAlert`, `BrushCleaning`, `PanelRightOpen`.
- **Aucun nouveau jeton.** Ligne survolée en `muted`, ligne cochée en `accent`, groupe de noms proches en `warning-soft`. Contraste du texte secondaire sur `accent` : 5,6 en clair, 5,8 en sombre.

À valider :

1. **Une bascule Liste / Tableau**, mémorisée sur l'appareil, plutôt qu'un écran à part.
2. **L'utilisation en deux colonnes triables**, Repas et Dernier, avec la date prévue quand le plat n'a pas encore été servi.
3. **Des lignes de 44 px, sans pagination.** À 1024 px, les catégories en pictogrammes et « Lien » à la place du site.
4. **Ouvrir l'édition comme dans un tableur** (double clic, Entrée, ou taper une lettre), plutôt qu'au premier clic.
5. **Les catégories enregistrées à la fermeture** du choix, avec Échap pour annuler.
6. **Les ingrédients dans un panneau à droite** (le formulaire actuel, tel quel) plutôt que dans la boîte centrée.
7. **La sélection garde ses plats après une action en lot**, pour enchaîner.
8. **Les filtres de nettoyage dans une troisième rangée** du mode Tableau, un seul à la fois, avec leur nombre.
9. **« Plat » en gris** dans la colonne Type.

## Catégories

Sous-écran de Plats ([`categories.html`](mockups/categories.html)), avec un lien de retour.

- **Liste** : chaque catégorie telle qu'elle apparaît partout ailleurs (son étiquette), le nombre de plats qui la portent, et deux actions : modifier, supprimer.
- **Créer** : un champ et un bouton sous la liste. La nouvelle catégorie reçoit automatiquement une teinte encore peu utilisée, sans pictogramme.
- **Modifier** : la ligne se déplie sur place. On change le nom, la teinte (une des six de la palette) et le pictogramme (une courte liste, ou aucun), avec un aperçu de l'étiquette.
- **Supprimer** : confirmation qui dit combien de plats la portent et précise qu'aucun plat n'est supprimé.
- Les deux catégories du jeu de départ (Rapide, Froid) se modifient et se suppriment comme les autres.
- Deux catégories ne peuvent pas porter le même nom : le champ passe en erreur (« Cette catégorie existe déjà », style `.input--error`).
- Une catégorie sans pictogramme reste lisible sans la couleur : son libellé est toujours affiché.

## Ajouter un plat à un repas

Depuis la vue semaine ([`ajout-plat.html`](mockups/ajout-plat.html)). Le « + » d'un créneau ouvre le choix des plats : un panneau qui monte du bas sur mobile (la semaine reste visible derrière), une boîte de dialogue sur desktop.

- **Titre** : le repas visé (« Ajouter au dîner », « Lundi 21 décembre »).
- **Recherche et filtre** identiques à ceux de l'écran Plats, fixes en haut du panneau.
- **Sélection multiple** : chaque plat est une case à cocher sur toute la largeur de la ligne. Le bouton du pied compte (« Ajouter 2 plats ») ; la sélection est conservée quand on change de recherche ou de filtre. Sans sélection, le bouton est désactivé et dit quoi faire.
- **Création à la volée** : dès qu'on a tapé quelque chose, un bloc « Avec « … » » sous les résultats propose « Créer le plat « … » » ou de le noter tel quel (voir « Texte libre dans un repas »). Le formulaire de plat s'ouvre avec le nom rempli, et son bouton devient « Créer et ajouter » : le plat rejoint le carnet et le repas en un geste.
- Un plat déjà présent dans le repas apparaît coché et non modifiable dans cette liste (non maquetté : le repas d'exemple est vide). Un même plat ne figure qu'une fois par repas.
- **Fiche d'un plat du repas** : toucher un plat dans la semaine ouvre sa fiche (catégories, ingrédients en lecture avec leur magasin), avec « Modifier le plat » et « Retirer du déjeuner ».
- **Retirer** est immédiat, sans confirmation : un message temporaire l'annonce et propose « Annuler » pendant quelques secondes. Le plat reste dans le carnet.

### Texte libre dans un repas

Décision du client (ticket #52) : un repas peut contenir une ligne de texte libre, sans plat (« restaurant », « restes », « chez les parents »). Elle se place à côté des plats, un repas peut en avoir plusieurs et mêler les deux. Elle n'a ni catégories ni ingrédients : rien dans la liste de courses, rien dans le carnet de plats.

- **L'ajouter** ([`ajout-plat.html?vue=libre`](mockups/ajout-plat.html?vue=libre)) : on tape dans la recherche du panneau d'ajout. Dès qu'il y a du texte, un bloc « Avec « restau » » propose deux gestes l'un sous l'autre, chacun avec une ligne qui dit ce qu'il fait : « Créer le plat « Restau » » (ouvre le formulaire de plat ; « avec ses ingrédients, pour la liste de courses ») et « Noter « restau » tel quel » (une case à cocher ; « sans plat : rien n'est ajouté à la liste de courses »). Le texte est gardé tel que tapé. La note se coche comme un plat et part avec eux : « Ajouter 1 plat et 1 texte libre ».
- **Déjà noté** : quand la saisie contient un texte libre déjà utilisé dans un repas (semaine ou historique), il est proposé au-dessus, sous « Déjà noté », avec sa dernière date. C'est la seule mémoire : pas de liste à gérer, rien n'est proposé tant qu'on n'a rien tapé, et un texte qui n'est plus dans aucun repas n'est plus proposé.
- **Sans résultat** ([`ajout-plat.html?vue=aucun`](mockups/ajout-plat.html?vue=aucun)) : le message invite à créer le plat ou à le noter tel quel ; les deux gestes sont ceux du bloc ci-dessus, aucun n'est mis en avant.
- **Dans la semaine** ([`semaine.html`](mockups/semaine.html), dimanche soir et jeudi midi) : en italique, derrière une icône de note, sans étiquettes ni points de conduite. Mobile et desktop, même traitement.
- **Pas de fiche** : un appui ouvre un menu ([`ajout-plat.html?vue=texte`](mockups/ajout-plat.html?vue=texte)) : « Modifier le texte » (champ sur place, non maquetté) et « Retirer du dîner ». Le retrait est immédiat et annulable, comme pour un plat ([`?vue=texte-retire`](mockups/ajout-plat.html?vue=texte-retire)).
- **Dans l'historique** ([`historique.html`](mockups/historique.html)) : même italique et même icône, dans la suite des plats du repas. « Reprendre ce repas » reprend aussi ses textes libres.
- **Accessibilité** : l'icône est décorative ; le nom de la ligne se termine par « (texte libre, sans plat) » pour les lecteurs d'écran, et le bouton annonce un menu (`aria-haspopup="menu"`).
- **Vocabulaire** : l'interface dit « texte libre » et « noter tel quel », jamais « entrée », qui désigne aussi le premier plat d'un repas.

À valider :

1. **Deux gestes nommés et décrits** sous la recherche, « Créer le plat « … » » et « Noter « … » tel quel », plutôt qu'un choix à faire après coup.
2. **La note se coche comme un plat** et part avec la sélection, au lieu d'être ajoutée d'un appui.
3. **Reproposer les textes déjà notés seulement quand la saisie les contient**, tirés des repas existants, sans liste à gérer.
4. **Italique et icône de note** pour distinguer le texte libre d'un plat, dans la semaine et l'historique.
5. **Un menu « Modifier le texte / Retirer du … »** à la place de la fiche.
6. **« Texte libre »** comme nom dans l'interface, plutôt qu'« entrée ».

## Liste de courses

[`courses.html`](mockups/courses.html). La liste n'est jamais « générée » par un bouton : elle se calcule à partir des repas des sept jours affichés, et suit le menu quand il change. Elle est faite pour être cochée d'une main, téléphone dans l'autre main ou sur le chariot.

- **Une section par magasin**, dans l'ordre choisi par le foyer (écran Magasins) ; « Sans magasin » à la fin. Sur mobile, le nom du magasin reste collé en haut de l'écran pendant qu'on parcourt ses articles, avec ce qu'il reste à y acheter. Sur desktop, les magasins sont des cartes sur deux colonnes.
- **Une ligne par article et par magasin**, par ordre alphabétique. Sous le libellé, les plats concernés : le nom du plat s'il n'y en a qu'un, « 3 plats · Gratin dauphinois, Soupe… » s'il y en a plusieurs (coupé en fin de ligne si besoin), « Salade verte · 2 repas » quand le même plat revient.
- **Cocher** : toute la ligne est la cible (56 px de haut, toute la largeur moins le bouton « … »). Cocher une ligne coche tous les plats qu'elle regroupe ; la toucher à nouveau la décoche.
- **Articles pris** : ils descendent en bas de leur section, sous « Pris · 8 », barrés et grisés. « Masquer les articles pris » les retire de l'écran (réglage de l'appareil, non synchronisé). Une section où tout est pris se replie d'elle-même en une ligne (« Marché · Tout est pris · 13 ») ; un appui la rouvre.
- **Ligne cochée en partie** : conséquence du modèle de données, où un article est coché pour un plat d'un repas précis. Des œufs cochés pour la quiche restent cochés ; quand une omelette s'ajoute au menu, la ligne « Œufs » redevient à acheter. Elle porte alors un tiret à la place de la coche et dit « Reste pour Omelette aux champignons · déjà pris pour Quiche lorraine ». Elle compte comme un article à acheter ; la toucher coche ce qui reste.
- **Pastille** : le nombre de lignes restant à acheter, sur l'onglet Courses, dans la barre latérale et sur le raccourci de la vue semaine. Elle disparaît à zéro.
- **Fiche d'un article** (bouton « … ») : pour quels plats et quels repas, avec l'état de chacun ; et le magasin, pour cette fois.
- **Déplacer vers un autre magasin, pour cette fois-ci** : dans la fiche, on choisit un autre magasin (ou « Sans magasin ») ; le magasin habituel est signalé. Le déplacement vaut pour tous les plats de la ligne, dans cette liste seulement : l'ingrédient garde son magasin dans le plat. La ligne déplacée le dit (« Déplacé depuis Magasin bio »), un message temporaire propose « Annuler », et la section d'arrivée se rouvre si elle était repliée. Si le même article existe déjà dans le magasin d'arrivée, les deux lignes se regroupent.
- **Ajouter un article à la main** : un champ en haut de la liste, avec son magasin dessous (à côté sur desktop), exactement comme une ligne d'ingrédient. Entrée ajoute et garde le curseur dans le champ, pour enchaîner ; le magasin proposé est le dernier utilisé. L'article porte la mention « Ajouté à la main ». Sa fiche permet aussi de le renommer et de le supprimer (non maquetté).
- **Liste vide** (aucun repas prévu, aucun article ajouté) : on explique d'où vient la liste et on propose de prévoir un repas ; le champ d'ajout reste disponible. **Tout est pris** : un message sobre, et l'accès aux articles pris.
- **Hors ligne** : tout fonctionne. Le bandeau habituel le dit, et les lignes modifiées depuis portent la petite flèche « en attente d'envoi ».
- **Conflits** : pour la case cochée, le dernier geste gagne, sans doublon ni mention. Un article ajouté à la main et modifié des deux côtés suit la règle générale : le doublon reste sur sa propre ligne, avec la pastille « Conflit · prénom, date ».

Propositions par défaut, à valider (voir Questions) : un article ajouté à la main reste dans « Pris » jusqu'à la fin de la journée où il a été coché, puis quitte la liste ; un article venu d'un repas la quitte quand ce repas sort des sept jours. Le passage d'un article dans « Pris » se fait après une demi-seconde, avec une transition, pour que la liste ne saute pas sous le pouce.

### « Pas urgent » et ordre des articles (ticket #137)

Écrans `courses.html?vue=…` : `article-urgent`, `pasurgent`, `pasurgent-ouvert`, `article-pasurgent`, `remis`, `ordre`, `ordre-glisser`, `ordre-menu`, `ordre-clavier`, `ordre-retenu`, `ajoute`. Ce ticket remplace la proposition de la question 30 (ordre alphabétique) : l'ordre se choisit maintenant magasin par magasin.

Décisions du client : tous les articles peuvent passer « Pas urgent », ceux ajoutés à la main comme ceux des repas ; l'ordre choisi est retenu pour le magasin, et un article qui y revient reprend sa place ; « Pas urgent » ne vaut que pour cette fois : un article pris qui revient plus tard arrive avec les articles à acheter.

#### Une section de magasin, de haut en bas

1. **En-tête** : le nom du magasin, « 9 à acheter » (les articles pas urgents n'y comptent pas) et le bouton **Ordonner** (`ArrowUpDown`, 44 px de haut). Sur mobile, l'en-tête reste collé en haut de l'écran, avec ce bouton.
2. **Les articles à acheter**, dans l'ordre retenu pour ce magasin, ou par ordre alphabétique tant que rien n'a été rangé.
3. **« Pas urgent · 3 »**, sous un trait pointillé. La section est **repliée** au départ, et son en-tête donne les noms en aperçu (« Moutarde, Sacs poubelle, Vinaigre de vin », coupé en fin de ligne). Un appui la déplie (`aria-expanded`). Elle reste comme on l'a laissée, sur cet appareil. Ses lignes se cochent comme les autres, ne sont ni barrées ni grisées (ce sont encore des articles à acheter), et portent un bouton **Remettre à acheter** (`ArrowUpToLine`, 44 × 44 px) avant le bouton « … ».
4. **« Pris · 8 »**, comme avant : barrés, en bas, masqués par « Masquer les articles pris ». Ce réglage ne touche pas « Pas urgent ».

Quand aucun article n'est pas urgent, la section **n'existe pas** : aucun en-tête vide dans chaque magasin. On y envoie un premier article de deux façons. La fiche de la ligne propose « Passer en pas urgent ». En mode Ordonner, une zone pointillée « Glissez ici ce qui peut attendre » attend sous les articles à acheter.

Un magasin où rien ne reste à acheter, sinon des articles pas urgents, se replie comme une section où tout est pris. Il annonce « 1 pas urgent » au lieu de « Tout est pris · 13 ».

#### Compter

- **Sous le titre** : « 20 à acheter · 5 pas urgents · 21 pris ». « Pas urgents » disparaît à zéro. Chaque compte reste d'un seul tenant : sur mobile, la ligne ne se coupe qu'entre deux comptes.
- **Pastille de l'onglet Courses** et de la barre latérale : les articles **à acheter** seulement (20). Un article pas urgent ne doit pas faire croire qu'il reste des courses à faire.
- **Plus rien d'urgent, mais des articles pas urgents** (non maquetté) : l'état « Tout est pris » devient « Rien d'urgent », avec le texte « Il reste 5 articles pas urgents. » et le bouton « Voir les articles pas urgents », qui déplie leurs sections.

#### Passer en pas urgent, remettre à acheter, sans mode

- **Fiche d'un article** (bouton « … ») : la nouvelle action vient **en premier**, en bouton contour pleine largeur, au-dessus de « Pour » et du magasin. Pour un article à acheter : **Passer en pas urgent** (`ArrowDownToLine`), avec la note « L'article attend en bas du magasin, sans compter dans « à acheter ». Pour cette liste seulement. ». Pour un article pas urgent : **Remettre à acheter**, avec « Pas urgent pour cette liste seulement : la prochaine fois, l'article reviendra à acheter. ». Le sous-titre de la fiche dit « Supermarché · pas urgent ». « Supprimer l'article » (articles ajoutés à la main) reste en bas, où il est.
- **Passer en pas urgent** ferme la fiche. L'article quitte la vue s'il tombe dans une section repliée, d'où le message temporaire « Moutarde passe en pas urgent, pour cette liste. » avec **Annuler**.
- **Remettre à acheter** (bouton de la ligne ou de la fiche) : l'article reprend sa place dans l'ordre du magasin, et un fond `--today` le signale un instant. Pas de message : l'article reste visible.
- **Cocher un article pas urgent** : il passe dans « Pris ». La mention « pas urgent » tombe avec l'achat : s'il revient sur une liste suivante, il arrive avec les articles à acheter.

#### Ordonner un magasin

Toucher une ligne la coche, et le doigt posé sur la liste la fait défiler. Le rangement est donc un **mode**, ouvert magasin par magasin, et non une poignée présente sur chaque ligne en permanence.

- **Entrer** : « Ordonner » dans l'en-tête du magasin (`aria-label` « Ordonner les articles, Supermarché »). L'en-tête prend le fond `--today` et devient « Ordre · Supermarché », avec **Terminé** (bouton plein) à la place du compte. Un seul magasin à la fois : ouvrir « Ordonner » dans un autre magasin ferme le premier. Les autres magasins restent cochables.
- **Dans le mode**, les lignes du magasin ne se cochent plus et perdent leur bouton « … ». Il reste le libellé, les plats et une **poignée** (`GripVertical`, 44 × 44 px, à droite, sous le pouce). Le doigt posé sur le texte fait défiler la page ; posé sur la poignée, il saisit la ligne tout de suite, sans appui long (`touch-action: none` sur la poignée seule). Une aide de deux lignes, affichée seulement dans ce mode : « Glissez un article par sa poignée, ou touchez-la pour le monter ou le descendre. Cet ordre sera repris à vos prochaines courses dans ce magasin. »
- **Glisser** : la ligne se soulève (fond `--card`, ombre, légère inclinaison) et les autres s'écartent pour montrer où elle tombera. Près du haut ou du bas de l'écran, la page défile toute seule. Quand on passe le trait pointillé, la zone « Pas urgent » s'allume (bord `--primary`, fond `--today`) et dit **« Lâchez : « Vinaigre de vin » passe en pas urgent »**. L'inverse remet à acheter.
- **Sans glisser** : un appui sur la poignée ouvre un menu (`aria-haspopup="menu"`) : **Monter**, **Descendre**, puis **Passer en pas urgent** ou **Remettre à acheter** selon la section. C'est le même geste que pour les ingrédients d'un plat et l'ordre des magasins.
- **Les articles pris** sont cachés pendant le rangement : « Pris · 8 : cachés pendant le rangement, ils gardent leur place. » Un article décoché revient à sa place dans l'ordre.
- **Revenir à l'ordre alphabétique** : lien en bas du magasin, en mode Ordonner seulement. Il agit tout de suite, avec un message « Ordre alphabétique pour Supermarché. » et **Annuler**.
- **Sortir** : « Terminé ». Chaque déplacement est enregistré au moment où il est fait (il part à la synchro comme le reste). « Terminé » ne fait que sortir du mode, avec le message **« Ordre retenu pour Supermarché. »** et **Annuler**, qui défait tout le rangement de cette fois.

**Clavier** (mobile avec clavier, ordinateur) : Tab va de poignée en poignée.

| Touche | Effet |
| --- | --- |
| Entrée | Ouvre le menu de la poignée |
| Espace | Saisit la ligne : contour `--ring`, fond `--accent` |
| Flèche haut, flèche bas | Déplacent la ligne saisie d'une place. Sous la dernière ligne à acheter, elle passe en pas urgent ; au-dessus du premier article pas urgent, elle revient à acheter |
| Début, Fin | Première ou dernière place de sa section |
| Espace | Pose la ligne |
| Échap | Annule et remet la ligne à sa place de départ |

Chaque étape s'annonce dans une région `role="status"` : « « Pâtes » saisi, première place sur 11. Flèches pour déplacer, Espace pour poser, Échap pour annuler. », puis « Pâtes, 3e place sur 11. », « Vinaigre de vin passe en pas urgent. », « Pâtes posé, 3e place sur 11. ». L'aide affichée est reliée à chaque poignée par `aria-describedby`.

**Ordinateur** : le même mode. À la souris, la ligne survolée prend le fond `--accent`, la poignée prend le curseur `grab` (`grabbing` pendant le glissement), et le glissement est celui du téléphone. Le clavier est le même.

#### L'ordre retenu

- **Un ordre par magasin, pour le foyer** : synchronisé, le même sur les deux téléphones.
- **Comment on le comprend sans aide permanente** : la phrase de l'aide, en mode Ordonner seulement ; le message « Ordre retenu pour Supermarché. » à la sortie ; et surtout la liste suivante, qui arrive dans cet ordre. Hors du mode, rien n'indique qu'un ordre est retenu.
- **Un article déjà rangé** qui revient dans ce magasin (une semaine plus tard, ou décoché) reprend sa place parmi les articles présents.
- **Un article jamais vu dans ce magasin** arrive **à la fin des articles à acheter**, juste au-dessus de « Pas urgent », avec le fond `--today` un instant (`?vue=ajoute`). Cela vaut pour l'ajout à la main, l'import d'une liste (#136, dans l'ordre de la liste importée) et les futures suggestions sous le champ d'ajout.
- **Un article déplacé vers un autre magasin** (fiche, « Magasin, pour cette fois ») prend sa place retenue dans le magasin d'arrivée, ou la fin de ses articles à acheter s'il n'y a jamais été. S'il était pas urgent, il le reste.

#### Ce qui ne change pas

- **Ligne cochée en partie** (`Œufs`, Magasin bio) : elle se range et passe en pas urgent comme une autre. Son détail (« Reste pour… ») la suit.
- **Doublon né d'un conflit** (« Papier cadeau doré », `?vue=pasurgent`) : une ligne comme une autre, rangée à la fin si elle est nouvelle. Le doublon ne reprend pas la mention pas urgent de l'original.
- **« Sans magasin »** a son propre ordre et sa propre section « Pas urgent », visibles dans `?vue=pasurgent`.
- **Rien de neuf près du champ d'ajout** : « Ordonner » vit dans l'en-tête de chaque magasin. La ligne du champ et celle de « Masquer les articles pris » restent libres pour « Importer une liste » (#136) et pour les suggestions sous le champ.

#### Variantes écartées

- **Poignée permanente sur chaque ligne** : la ligne porte déjà la case, le bouton « … » et, en pas urgent, « Remettre à acheter ». Une quatrième cible sous le pouce, dans le magasin, multiplie les touches à côté. Et l'ordre se règle rarement : une fois par magasin, puis par retouches.
- **Appui long sur la ligne pour la saisir** : il entre en conflit avec la case (un appui un peu long coche-t-il ?) et avec le défilement. Il ne se découvre pas, n'a pas d'équivalent au clavier, et iOS le réserve au menu contextuel.
- **Balayer une ligne pour l'envoyer en pas urgent** : geste caché, qui se confond avec le retour arrière d'iOS et avec le défilement.
- **Flèches monter / descendre sur chaque ligne** : trop de cibles, et 11 appuis pour amener un article du bas en haut.
- **« Pas urgent » en une seule section pour tous les magasins**, en bas de la liste : le client veut une section par magasin, et c'est en magasin qu'on se demande si on le prend.
- **Section « Pas urgent » toujours affichée, même vide** : un en-tête vide dans chaque magasin, pour une action occasionnelle.
- **Pas urgent dépliée par défaut** : en magasin, d'une main, elle rallonge chaque section de ce qu'on a justement décidé de ne pas acheter.

#### À valider

| # | Question | Recommandation |
| --- | --- | --- |
| 1 | « Pas urgent » **repliée par défaut**, avec les noms en aperçu, puis laissée comme on l'a mise sur l'appareil ? Ou dépliée ? | Repliée. |
| 2 | **Compteurs** : « 20 à acheter · 5 pas urgents · 21 pris » sous le titre, et la pastille ne compte que les 20 à acheter ? | Oui. |
| 3 | **Ranger** par un mode « Ordonner », magasin par magasin, plutôt qu'une poignée toujours visible sur chaque ligne ? | Le mode. |
| 4 | Les **articles pris** sont-ils cachés pendant le rangement, en gardant leur place ? | Oui. |
| 5 | **L'ordre est-il celui du foyer** (synchronisé, le même sur les deux téléphones) ? Ou celui de chaque appareil ? | Celui du foyer. |
| 6 | **« Revenir à l'ordre alphabétique »** en bas du magasin, en mode Ordonner, avec « Annuler » ? | Oui. |
| 7 | Un article pas urgent **déplacé vers un autre magasin** reste-t-il pas urgent ? | Oui. |
| 8 | Quand **plus rien n'est urgent**, l'état « Tout est pris » devient-il « Rien d'urgent », avec un accès aux articles pas urgents ? | Oui. |

#### Ajouts au design system

| Classe | Rôle |
| --- | --- |
| `.shopsection__heading`, `.shopsection__order`, `.shopsection__done` | En-tête d'un magasin : nom et compte, « Ordonner », « Terminé » |
| `.shopsection--ordering` | Magasin en mode Ordonner : en-tête sur `--today` |
| `.shophint`, `.shophint--live` | Aide du mode, annonce du clavier (`role="status"`) |
| `.shoprow--order`, `.shoprow__body`, `.shoprow__grip` | Ligne en mode Ordonner : texte sans action, poignée de 44 px |
| `.shoprow--lifted`, `.shoprow--key` | Ligne saisie au doigt ou à la souris ; saisie au clavier |
| `.shopmenu` | Menu de la poignée, ancré à droite |
| `.shoprow--new` | Ligne tout juste arrivée (ajoutée, remise à acheter) |
| `.shoplater`, `.shoplater--open`, `.shoplater__toggle`, `.shoplater__preview`, `.shoplater__label` | Section « Pas urgent » : repliée avec aperçu, dépliée ; intitulé en mode Ordonner |
| `.dropzone`, `.dropzone--over` | Zone « Pas urgent » vide, ou survolée pendant un glissement |

### Articles réguliers (ticket #163)

Écrans `courses.html?vue=…` : `reguliers-entree`, `reguliers`, `reguliers-coches`, `reguliers-magasins` (variante), `reguliers-ajoutes`, `reguliers-vide`, `article-regulier`, `article-rendu`, `article-deja-regulier`. Gestion : [`reguliers.html`](mockups/reguliers.html). Suppression d'un magasin : `magasins.html?vue=suppression-reguliers`.

Décisions du client : à la demande (rien ne s'ajoute tout seul, pas de rappel) ; un magasin par article régulier, choisi une fois pour toutes, ou « Sans magasin » ; maquette validée avant le développement.

Ces écrans montrent la liste comme elle est dans l'application aujourd'hui : dans l'ordre d'ajout (#158), avec « Importer une liste » (#140). Les écrans plus anciens de `courses.html` ne sont pas repris.

#### L'entrée

Sous le champ d'ajout, une ligne porte les deux façons d'ajouter plusieurs articles d'un coup : **Articles réguliers** (`Repeat`), puis **Importer une liste** (`ListPlus`), qui y est déjà. Deux boutons discrets, 44 px de haut, côte à côte dès 375 px ; en dessous, le second passe à la ligne. « Articles réguliers » vient en premier : on s'en sert chaque semaine, on importe plus rarement. Sur téléphone, l'écran ne gagne aucune ligne.

La ligne reste là quand la liste est vide et quand tout est pris, comme le champ d'ajout. Les suggestions (#139) gardent leur place, entre le champ et cette ligne.

#### Faire le point

Un panneau (presque tout l'écran sur téléphone, boîte de dialogue sur ordinateur), titre « Articles réguliers », sous-titre « Cochez ce qui manque à la maison. »

- **Une seule liste, dans l'ordre choisi par le foyer.** On fait le point chez soi, en ouvrant le frigo puis les placards, pas en magasin : l'ordre utile est celui du tour de la maison. Le magasin est écrit sous chaque nom.
- **Cocher** : toute la ligne est la cible (56 px). Cocher ne change rien à la liste de courses tant qu'on n'a pas ajouté.
- **Ajouter 4 articles** : bouton plein, toujours visible en bas du panneau. Il compte les coches (« Ajouter 1 article ») ; sans coche, il dit « Ajouter » et ne fait rien (`aria-disabled`).
- **Gérer**, dans l'en-tête, mène à l'écran de gestion.
- **Fermer sans ajouter** : les coches restent sur cet appareil jusqu'à la fin de la journée. On peut poser le téléphone, ou passer par « Gérer », sans tout recommencer. Le lendemain, le panneau s'ouvre sans coche.

**Un article déjà dans la liste de courses** garde sa place dans le panneau. L'article est reconnu à son nom, quel que soit le magasin où la liste le range.

| Dans la liste de courses | Dans le panneau | Se coche ? |
| --- | --- | --- |
| Absent | Case, nom, « Supermarché » | Oui |
| **À acheter** (ou coché en partie) | Panier à la place de la case, nom en gris, « Déjà à acheter · Magasin bio » (le magasin où il est dans la liste) | Non : il y est déjà |
| **Pas urgent** | Case, « Supermarché · pas urgent dans la liste » ; une fois coché, « Supermarché · reviendra à acheter » | Oui : il sort de « Pas urgent » |
| **Déjà pris** | Case, « Supermarché · déjà pris » ; une fois coché, « Supermarché · reviendra à acheter » | Oui : on le rachète |

Ces deux derniers cas suivent la règle de l'ajout à la main : un article ajouté de nouveau revient à acheter.

**Après l'ajout** : le panneau se ferme et les coches se vident. Chaque article arrive dans son magasin, à la fin des articles à acheter (#158), avec le fond `--today` un instant ; un magasin où tout était pris se rouvre. Le message « 4 articles ajoutés à la liste. » propose **Annuler**, qui retire exactement ces articles et remet dans leur état d'avant ceux qui étaient pas urgents ou pris. Dans la liste, ce sont des articles « Ajouté à la main » comme les autres : on les coche, les déplace, les renomme ou les supprime sans toucher aux articles réguliers.

**Aucun article régulier** (`?vue=reguliers-vide`) : le panneau explique à quoi il sert, et « Créer ma liste » ouvre l'écran de gestion.

#### Gérer les articles réguliers

Un écran à part, comme Magasins, avec le retour « Liste de courses ». Route proposée : `/courses/reguliers`. Il s'ouvre sans réseau comme les autres.

- **Ajouter** : le même champ que dans la liste de courses, avec son magasin. Entrée ajoute et garde le curseur, pour saisir toute la liste d'une traite ; le magasin reste celui du dernier article. Le nouvel article va à la fin, et une ligne sous le champ le dit : « « Miel » ajouté à la fin de la liste. » Le champ est en haut, et non sous la liste comme dans Magasins : la liste est plus longue, et on y enchaîne les ajouts.
- **Un nom déjà présent** est refusé, sans tenir compte des majuscules ni des espaces autour ; les accents comptent, comme dans la liste de courses (« Pâte » et « Pâté » sont deux articles) : « « Lait » est déjà dans vos articles réguliers. » Le texte reste dans le champ.
- **Nom et magasin** : le crayon ouvre les deux champs sur place, avec Annuler et Enregistrer. Le choix du magasin est celui d'un ingrédient ; on peut y créer un magasin.
- **Ordre** : la poignée se glisse, ou s'ouvre sur « Monter / Descendre ». Chaque déplacement est enregistré aussitôt. Un seul ordre pour le foyer, le même sur les deux téléphones.
- **Supprimer** : tout de suite, avec le message « « Lessive » supprimé des articles réguliers. » et **Annuler**, comme un article de la liste de courses.
- **Rien ici ne touche à la liste de courses en cours** : renommer, changer de magasin ou supprimer vaut pour les prochains ajouts.

#### Rendre régulier un article de la liste

Dans la fiche d'un article (« … »), un bouton **Ajouter aux articles réguliers**, après le magasin, avec la note « Pour le retrouver chaque fois que vous faites le point, rangé à Supermarché. Cette liste ne change pas. » Il prend le magasin habituel de l'article, pas celui choisi « pour cette fois ». La fiche se ferme, et le message « « Sacs poubelle » ajouté aux articles réguliers. » propose **Annuler**.

- Un article déjà régulier (même nom) porte à la place « Déjà dans vos articles réguliers », avec **Gérer**.
- Proposé pour un article ajouté à la main et pour l'ingrédient d'un plat. Pas pour un plat sans ingrédient (« Plat à prévoir ») : ce n'est pas un article.

#### Un magasin supprimé

La confirmation de Magasins compte aussi les articles réguliers : « Ses 6 ingrédients et ses 3 articles réguliers passeront « Sans magasin », dans vos plats comme dans la liste de courses. Aucun plat, ingrédient ni article régulier n'est supprimé. » Ils gardent leur place et affichent « Sans magasin » (`reguliers.html?vue=sans-magasin`), dans le panneau comme dans l'écran de gestion. On peut toujours les cocher : ils arrivent dans « Sans magasin ».

#### Place laissée à ce qui arrive

- **Vider** (#162) : l'en-tête « Pris · 8 » de chaque magasin n'est pas touché ; sa droite reste libre.
- **Supprimer un article venu d'un plat** (#159) : « Supprimer l'article » reste le dernier bouton de la fiche, sous « Article régulier », avec sa note.

#### Clavier et lecteur d'écran

| Élément | Rôle et nom | Clavier |
| --- | --- | --- |
| Entrée | `button`, `aria-haspopup="dialog"`, « Articles réguliers » | Après le champ d'ajout et son magasin, avant « Importer une liste » |
| Panneau | `dialog` nommé par son titre ; fond inerte | Le focus va au titre, est retenu dans le panneau, puis revient au bouton d'entrée. Échap ferme |
| Liste | `ul` « Articles réguliers » | Tab : Gérer, Fermer, puis chaque case, puis « Ajouter » |
| Article à cocher | `checkbox`, nom = article, magasin, état : « Moutarde, Supermarché, pas urgent dans la liste » | Espace coche et décoche |
| Article déjà à acheter | Texte d'un élément de liste, sans rôle de case : « Pâtes, Déjà à acheter, Supermarché » | Non focalisable |
| Nombre de coches | Région `role="status"` masquée : « 4 articles cochés » | — |
| Message après l'ajout | `role="status"` ; « Annuler » atteignable au clavier | Le focus va au champ d'ajout quand le message part, comme après un import |
| Gestion, chaque ligne | « Déplacer Lait » (menu), « Modifier Lait », « Supprimer Lait » | Poignée : Entrée ouvre le menu ; Espace saisit, flèches, Espace pose, Échap annule |
| Gestion, déplacement | Annonce « Café, position 3 sur 12 » | — |
| Gestion, nom refusé | `aria-invalid`, message en `role="alert"` relié par `aria-describedby` | Le focus reste dans le champ |
| Gestion, suppression | Message en `role="status"` | Le focus va à l'article suivant, ou au champ si la liste est vide |

#### Variantes écartées

- **Tout gérer dans le panneau** (poignée, crayon et corbeille à côté de chaque case) : cinq cibles par ligne pour des réglages rares, et une corbeille sous le pouce de qui coche.
- **Articles réguliers toujours affichés dans la liste de courses**, en gris : la liste s'allonge en magasin de ce qu'on n'a pas à acheter.
- **Décocher un article pour l'enlever de la liste de courses** depuis le panneau : une coche voudrait dire deux choses. Pour l'enlever, on passe par sa fiche.
- **Cacher les articles déjà dans la liste** : on croirait les avoir oubliés, et on les ajouterait à la main.
- **Les regrouper en bas du panneau** : l'ordre du tour de la maison serait rompu.

#### À valider

| # | Question | Recommandation |
| --- | --- | --- |
| 1 | **Le nom** : « Articles réguliers », « Habituels » ou « Indispensables » ? | « Articles réguliers » : ce sont vos mots. « Habituel » désigne déjà le magasin d'un article dans sa fiche. |
| 2 | **Faire le point** dans une seule liste, rangée dans l'ordre du tour de la maison ? Ou groupée par magasin (`?vue=reguliers-magasins`) ? | Une seule liste, le magasin écrit sous chaque nom. |
| 3 | Un article **déjà à acheter** reste visible, sans case à cocher ? | Oui. |
| 4 | Un article **pas urgent ou déjà pris** peut être coché, et revient alors à acheter ? | Oui. |
| 5 | **Après l'ajout**, le panneau se ferme et les coches se vident, avec « Annuler » ? | Oui. |
| 6 | **Gérer** la liste dans un écran à part, comme Magasins ? Ou dans le panneau ? | Un écran à part. |
| 7 | Si on **ferme sans ajouter**, les coches restent jusqu'à la fin de la journée, sur cet appareil ? | Oui. |
| 8 | **Rendre régulier** un article depuis sa fiche, ingrédients des plats compris ? | Oui. |
| 9 | **Supprimer** un article régulier sans confirmation, avec « Annuler » ? | Oui, comme dans la liste de courses. |
| 10 | Quand un **magasin est supprimé**, ses articles réguliers restent, « Sans magasin » ? | Oui, comme les ingrédients. |

#### Ajouts au design system

| Classe | Rôle |
| --- | --- |
| `.shopactions` | Ligne de commandes sous le champ d'ajout |
| `.pickrow__main--stack` | Ligne à cocher avec le détail sous le nom |
| `.pickrow--listed`, `.pickrow__listed` | Article déjà à acheter : panier à la place de la case, sans action |
| `.sheet__manage` | « Gérer » dans l'en-tête d'un panneau |
| `.regularline` | Fiche : « Déjà dans vos articles réguliers » |
| `.shopadd__note` | Message ou erreur sous un champ d'ajout |
| `.catrow--new` | Ligne tout juste ajoutée à une liste de gestion |
| `.regularstore`, `.regularstore__btn` | Magasin en champ pleine largeur, dans l'éditeur sur place |

### Accès rapide à un magasin (ticket #276)

**Trois variantes, à choisir par le client.** Écrans `courses.html?vue=…` : A `barre` ; B `filtre`, `filtre-marche`, `filtre-supermarche`, `filtre-boucherie`, `filtre-bio`, `filtre-sans`, `filtre-fini` ; C `replie`, `replie-tout` ; communs aux trois `cherche`, `seul`. Contrairement au reste des maquettes, leurs gestes sont jouables : pastilles, replis, « Tout replier », « Tout voir ». Cocher ne l'est pas.

Le besoin : on entre à la boucherie, on ouvre Courses, et on veut sa liste. Aujourd'hui, avec la liste d'exemple, la boucherie est à 1 650 px du haut de la page, soit deux écrans de téléphone à faire défiler.

#### Les trois variantes

| | A. Barre des magasins | B. Un magasin à la fois | C. Magasins repliables |
| --- | --- | --- | --- |
| **Le geste** | Une pastille par magasin, au-dessus des onglets. Un appui saute à ce magasin. | La même barre, avec « Tous » en premier. Un appui n'affiche plus que ce magasin. | L'en-tête de chaque magasin se replie en une ligne : nom, premiers articles, nombre à acheter. |
| **La liste** | Entière, comme aujourd'hui. On continue de faire défiler d'un magasin au suivant. | Réduite à un magasin. Dessous : « 18 à acheter dans les autres magasins », **Tout voir**. | Entière ou repliée, au choix, magasin par magasin. « Tout replier » / « Tout déplier » en haut. |
| **Atteindre la boucherie** | 1 appui, sous le pouce | 1 appui, sous le pouce | 1 appui si tout est replié ; sinon « Tout replier », puis 1 appui, en haut de l'écran |
| **Cocher un article** | Inchangé | Inchangé | Un appui de plus si le magasin est replié |
| **Magasin fini** | Coche à la place du nombre, section repliée comme aujourd'hui | « Boucherie : tout est pris », et un bouton vers le magasin suivant à finir | Une ligne grisée, « Tout est pris · 3 » |
| **Retenu d'une visite à l'autre** | Le dernier magasin touché, jusqu'à la fin de la journée : la liste se rouvre dessus | Le magasin affiché, jusqu'à la fin de la journée ; le lendemain, « Tous » | Les magasins repliés, sans limite de temps |
| **Un seul magasin** | Pas de barre | Pas de barre | Pas de repli, pas de « Tout replier » |
| **Le risque** | 52 px de hauteur pris en bas de l'écran | Oublier ce qui reste ailleurs, ou chercher un article qui n'est plus affiché | Un article qui arrive dans un magasin replié ne se voit qu'à son nombre |

**Recommandation : A.** Un appui suffit, à portée du pouce ; rien n'est jamais caché ; cocher ne change pas. B est la plus calme en magasin, mais elle cache le reste de la liste, et on rouvre souvent l'application au milieu des courses. C demande de ranger ses listes avant d'en profiter. A et C se cumuleraient sans se gêner, mais deux façons d'arriver au même endroit alourdiraient l'écran.

#### Règles communes

- **Le haut de l'écran** : le champ d'ajout et sa ligne ne bougent pas. La **recherche** (#274) vient dessous, avec le bouton Magasins à sa droite, comme dans Plats ; « Masquer les articles pris » passe à la ligne suivante. La liste commence 48 px plus bas qu'aujourd'hui. Mettre les magasins en bas évite d'y ajouter encore une ligne.
- **Pendant une recherche** (`?vue=cherche`) : tous les magasins qui ont un résultat sont montrés, « Pas urgent » et pris compris. La barre disparaît (A et B), le magasin choisi et les replis sont suspendus (B et C). Effacer la recherche rend l'écran tel qu'il était.
- **Le nombre d'une pastille** ne compte que les articles à acheter, comme la pastille de l'onglet. Ni les pas urgents ni les pris.
- **Magasin sans aucun article dans la liste** (ici Boulangerie) : ni pastille ni section, donc rien à toucher pour rien. Une ligne sous la liste le dit : « Aucun article pour Boulangerie. »
- **Ordre** : celui des magasins du foyer, « Sans magasin » à la fin. Une pastille ne change pas de place quand le magasin est fini.
- **Retenu sur l'appareil seulement**, comme « Masquer les articles pris » : rien dans les données du foyer, aucune synchronisation. Un magasin retenu qui n'a plus rien à acheter ou qui n'est plus dans la liste est oublié : l'écran s'ouvre en haut (A) ou sur « Tous » (B).
- **Hors ligne** : aucune différence.
- **Mode Ordonner** : la barre disparaît tant qu'un magasin se range.

#### La barre (A et B)

- 52 px, juste au-dessus des onglets. Pastilles de 44 px de cible, 8 px entre elles et avec les onglets. Avec quatre magasins, la barre défile de côté ; la pastille active est toujours amenée à l'écran.
- **Réponse immédiate** : la pastille se marque sans transition, et le saut n'est pas animé. Comme la barre défile, elle répond au `click`, pas au contact du doigt : sinon chaque défilement ferait clignoter une pastille.
- **A, la pastille marquée** est celle du magasin en haut de l'écran. Après un appui, c'est celle du magasin touché, jusqu'au prochain défilement : le dernier magasin, trop court, ne peut pas toujours monter en haut de l'écran.
- **B, le champ d'ajout** propose le magasin affiché. Un article ajouté ou déplacé vers un autre magasin n'apparaît pas : le message temporaire dit où il est allé.
- Le message temporaire « Annuler » se place au-dessus de la barre.

#### Sur grand écran

La barre passe au-dessus des cartes, sans défilement de côté, et reste en haut de l'écran. En A, le magasin touché est souvent déjà visible : son cadre se colore. En B, une seule carte, large de 36 rem. En C, chaque carte se replie. Le gain est plus faible que sur téléphone, où tout est l'un sous l'autre.

#### Clavier et lecteur d'écran

| Élément | Rôle et nom |
| --- | --- |
| Barre, A | `nav` « Aller à un magasin » ; des liens, « Boucherie 2 à acheter » ; `aria-current="true"` sur le magasin à l'écran. Un appui met le focus sur le titre du magasin. |
| Barre, B | `role="group"` « Afficher un magasin » ; des boutons `aria-pressed`, un seul enfoncé. Le focus reste sur la pastille ; une région `aria-live` annonce « Boucherie, 2 à acheter ». |
| En-tête repliable, C | `button` dans le `h2`, `aria-expanded`, `aria-controls`. L'aperçu des articles est décoratif (`aria-hidden`). |

La barre se place avant la liste dans l'ordre de tabulation, même si elle est dessinée en bas.

#### Variantes écartées

- **Les pastilles en haut**, collées comme le ruban des jours de Menus : hors de portée du pouce, et une cinquième ligne au-dessus de la liste.
- **Un bouton « Magasins » qui ouvre la liste des magasins** : deux appuis au lieu d'un. À reprendre si un foyer dépasse huit ou neuf magasins.
- **Ouvrir un magasin ferme les autres** (C) : on perd la vue d'ensemble, et la page saute sous le doigt.

#### À valider

| # | Question | Recommandation |
| --- | --- | --- |
| 1 | Quelle variante : **A**, **B** ou **C** ? | A. |
| 2 | Le magasin est-il retenu **jusqu'à la fin de la journée** (A et B) ? | Oui : on rouvre l'application plusieurs fois pendant les courses, et le lendemain on veut toute la liste. |
| 3 | Un magasin **sans aucun article** est-il seulement nommé sous la liste ? | Oui. |

#### Ajouts au design system

| Classe | Rôle |
| --- | --- |
| `.storebar`, `.storebar__pills`, `.storebar__space` | Barre des magasins, ses pastilles, la place qu'elle prend en bas de page |
| `.storepill`, `.storepill--done`, `.storepill__count` | Pastille d'un magasin (sur `.chip`), magasin fini, nombre à acheter |
| `.shopsearch`, `.shopsearch__field`, `.shopfoldall` | Recherche et réglages de la liste, « Tout replier » |
| `.shopfold`, `.shopfold__main`, `.shopfold__name`, `.shopfold__preview`, `.shopfold__body`, `.shopsection--fold` | Magasin repliable (C) |
| `.shopnone`, `.shopelse`, `.shopfinished` | Magasin sans article ; reste à acheter ailleurs ; magasin fini (B) |
| `.shoptaken__head` | « Pris · 8 » et « Vider » (#162), déjà dans l'application |

## Magasins

[`magasins.html`](mockups/magasins.html), depuis la liste de courses (icône magasin sur mobile, bouton « Magasins » sur desktop).

- **Le foyer crée ses magasins** : rien n'est prérempli. Sans magasin, la liste de courses est une seule liste.
- **L'ordre de la liste est celui des sections de la liste de courses** : on range les magasins dans l'ordre de sa tournée. On glisse une ligne par sa poignée, ou on touche la poignée pour « Monter / Descendre » ; au clavier, Espace puis les flèches. Chaque déplacement est enregistré aussitôt.
- **« Sans magasin »** figure en dernière ligne, fixe : ni déplaçable, ni supprimable, avec le nombre d'ingrédients concernés.
- **Créer** : le champ sous la liste ; le magasin s'ajoute en fin de liste. On peut aussi en créer un depuis une ligne d'ingrédient (formulaire de plat).
- **Renommer** : le crayon ouvre le champ sur place.
- **Supprimer** : une confirmation dit combien d'ingrédients passent « Sans magasin », dans les plats comme dans la liste de courses. Aucun plat ni ingrédient n'est supprimé.
- Chaque magasin indique combien d'ingrédients le portent.
- **Articles réguliers** (ticket #163) : la confirmation de suppression les compte aussi quand le magasin en porte (`?vue=suppression-reguliers`).

## Historique

[`historique.html`](mockups/historique.html). Les repas déjà passés, en lecture.

- **Regroupés par semaine**, du lundi au dimanche, de la plus récente à la plus ancienne ; à l'intérieur d'une semaine, les jours dans l'ordre. La semaine en cours s'arrête à hier (« Semaine en cours, jusqu'à hier »). Les semaines plus anciennes se chargent à la demande.
- **Un jour par ligne**, avec son déjeuner et son dîner : l'un sous l'autre sur mobile, en deux colonnes sur desktop. Un jour sans repas n'apparaît pas.
- **Un plat supprimé depuis garde son nom**, suivi de « (plat supprimé) ». Un texte libre s'affiche en italique derrière une icône de note.
- Pas d'étiquettes de catégorie ni de « + » : l'écran se lit, il ne se modifie pas.
- **Historique vide** : on explique qu'il se remplit tout seul.

Propositions, à valider (voir Questions) :

- **Reprendre un repas** : toucher un repas passé ouvre un panneau qui rappelle ses plats et propose de le reprendre dans un créneau des sept jours affichés (un jour par ligne, « Déj. » ou « Dîner »). Les plats s'ajoutent à ceux déjà prévus, sans doublon. On reprend un repas, pas une semaine entière. Si la proposition n'est pas retenue, les repas de l'historique ne sont pas cliquables.
- **« Dernière fois »** : dans le choix d'un plat pour un repas ([`ajout-plat.html?vue=derniere`](mockups/ajout-plat.html?vue=derniere)), chaque plat indique quand il a été préparé pour la dernière fois (« Dernière fois : jeu. 17 déc. »). La liste reste alphabétique.

## Connexion

Écran hors de la navigation ([`connexion.html`](mockups/connexion.html)) : une colonne sur mobile, une carte centrée sur desktop.

1. **Adresse e-mail.** Un champ, un bouton « Recevoir mon code ». Une ligne rappelle que l'application est privée : deux adresses, pas de mot de passe, pas d'inscription.
2. **« Consultez votre messagerie ».** L'e-mail contient un lien et un code à six chiffres. L'écran attend le code, en six cases. Sur iPhone, le lien s'ouvre dans Safari et non dans l'application installée sur l'écran d'accueil : un encadré l'explique, et le code est le chemin normal. « Renvoyer un code » est disponible après un délai ; « Changer d'adresse » revient à l'étape 1.

| Cas | Ce que dit l'écran | Suite proposée |
| --- | --- | --- |
| Adresse non autorisée | « Cette adresse n'est pas autorisée. Vérifiez qu'il s'agit bien de l'une des deux adresses du foyer. » | Corriger l'adresse (le champ reste rempli) |
| Code incorrect | « Code incorrect. Vérifiez les six chiffres : il vous reste 2 essais. » | Corriger, ou renvoyer un code |
| Code expiré | « Ce code a expiré. Demandez-en un nouveau : il arrive en quelques secondes. » | « Recevoir un nouveau code » devient l'action principale |
| Session expirée | « Reconnectez-vous » : l'adresse est déjà remplie, et un bandeau confirme que les modifications en attente sont conservées. | « Recevoir mon code », ou « Plus tard, continuer sans synchroniser » |

- **Reconnexion requise** : quand la session a expiré, l'application reste ouverte et utilisable. L'indicateur de synchronisation devient une clé ambre et un bandeau propose « Se reconnecter » (voir États). Rien n'est jeté.
- Le champ du code déclare `autocomplete="one-time-code"` et un clavier numérique : iOS propose le code reçu au-dessus du clavier. Coller les six chiffres dans la première case les répartit. La validation part seule au sixième chiffre ; le bouton reste pour qui préfère.
- Durée de validité (10 minutes) et nombre d'essais (3) sont des valeurs d'exemple, à fixer avec le ticket d'authentification.

## Appareils connectés (ticket #220)

[`appareils.html`](mockups/appareils.html). Voir où son compte est ouvert, et déconnecter un appareil qu'on n'a plus en main. Chaque personne ne voit que ses propres appareils.

Décisions du client déjà prises : un appareil déconnecté à distance est vidé à sa prochaine ouverture en ligne ; une session dure au plus six mois ; un appareil se reconnaît à son navigateur, son système, sa date de connexion et sa dernière activité, sans adresse IP ni localisation.

### Où il se range

- **Une entrée dans la page Compte** ([`compte.html`](mockups/compte.html)), celle qu'ouvre l'avatar et où se trouve « Se déconnecter ». Le bouton « Appareils connectés » s'y place juste au-dessus. Rien ne s'ajoute à la navigation.
- **Un écran dans la coque**, comme Magasins : retour « Compte », titre, liste. Sur téléphone, une colonne ; à partir de 1024 px, la même colonne de 640 px à côté de la barre latérale, où la ligne du compte est marquée active.
- « Se déconnecter » ne bouge pas. Sous « Cet appareil », une phrase dit où le trouver.

### Ce que montre l'écran

- **Deux listes** : « Cet appareil », une ligne sans bouton ; « Autres appareils », du plus récemment actif au plus ancien, avec un bouton « Déconnecter » par ligne.
- **Une ligne** : le dessin d'un téléphone ou d'un ordinateur, « Safari sur iPhone », « Actif le 16 nov. », « Connecté le 14 nov. ». L'activité du jour et de la veille porte l'heure (« aujourd'hui à 8:12 », « hier à 21:40 »). L'activité est celle de la dernière synchronisation.
- **« Application sur iPhone »** désigne l'application installée sur l'écran d'accueil. Sur iPhone, elle et Safari ont chacun leur connexion : sans cette distinction, le même téléphone apparaîtrait deux fois sous le même nom.
- **Navigateur ou système non reconnu** : « Appareil inconnu », avec ses deux dates. C'est aussi le cas d'une session ouverte avant cette nouveauté, jusqu'à sa prochaine synchronisation.
- **« Déconnecter tous les autres appareils »**, sous la liste, à partir de deux autres appareils. Avec un seul, le bouton de sa ligne suffit.

### Déconnecter

1. Le bouton ouvre une confirmation (`ConfirmDialog`). Elle nomme l'appareil, rappelle ses dates (deux iPhone peuvent porter le même nom) et dit les deux conséquences : il sera vidé à sa prochaine ouverture en ligne, et ses modifications pas encore synchronisées seront perdues.
2. Pendant l'envoi, le bouton est grisé et garde son libellé : la ligne ne bouge pas (`?vue=en-cours`).
3. L'appareil quitte la liste, et un encadré le confirme en haut de l'écran. Il reste affiché tant qu'on ne quitte pas l'écran. Pas d'« Annuler » : le geste ne se rattrape pas, d'où la confirmation.
4. Si le serveur ne répond pas, un bandeau rouge le dit et l'appareil reste dans la liste. Le geste n'est jamais mis en attente : on ne doit pas croire déconnecté un appareil qui ne l'est pas.

| Confirmation | Texte |
| --- | --- |
| Un appareil | **Déconnecter Chrome sur Windows ?** Connecté le 3 août, actif le 12 octobre. À sa prochaine ouverture en ligne, il sera vidé de ses menus, plats et listes. Ses modifications pas encore synchronisées seront perdues. |
| Tous les autres | **Déconnecter tous les autres appareils ?** À leur prochaine ouverture en ligne, vos 3 autres appareils seront vidés de leurs menus, plats et listes. Leurs modifications pas encore synchronisées seront perdues. Cet appareil reste connecté. |

### Les autres états

| Cas | Ce que montre l'écran |
| --- | --- |
| Un seul appareil (`?vue=seul`) | « Cet appareil », puis « Aucun autre appareil n'est connecté à votre compte. » Aucun bouton. |
| Chargement (`?vue=chargement`) | « Chargement de vos appareils… » |
| Ouvert hors ligne (`?vue=hors-ligne&etat=hors-ligne`) | « Liste indisponible hors ligne ». Elle s'affiche seule au retour du réseau. |
| Réseau coupé quand la liste est déjà affichée (`?etat=hors-ligne`) | La liste reste. Un geste échoue avec le bandeau rouge. |
| Serveur injoignable (`?vue=indisponible&etat=erreur`) | « Liste indisponible pour le moment », avec « Réessayer ». |

La liste n'est pas gardée sur l'appareil : une copie ancienne pourrait montrer comme connecté un appareil qui ne l'est plus, ou l'inverse.

### Sur l'appareil déconnecté à distance

À sa prochaine ouverture en ligne, il est vidé et affiche l'écran de connexion ([`connexion.html?vue=a-distance`](mockups/connexion.html?vue=a-distance)), avec ce bandeau :

> **Cet appareil a été déconnecté depuis un autre.** Les menus, plats et listes en ont été effacés. Ils reviendront à la prochaine connexion.

- S'il avait des modifications en attente, une phrase de plus les compte : « 2 modifications qui n'avaient pas pu être envoyées sont perdues. » (`?vue=a-distance-perdues`). L'appareil doit les compter avant de se vider.
- L'adresse n'est pas préremplie : elle est effacée avec le reste.
- Si l'application est ouverte à ce moment-là, elle passe à cet écran dès la synchronisation suivante.
- **Une session expirée garde son écran actuel** (« Reconnectez-vous », « Rien n'est perdu ») : elle ne vide rien. Les deux messages ne doivent jamais se confondre.

### Limites à connaître

- **Un appareil jamais rouvert en ligne n'est jamais vidé.** Les confirmations disent « à sa prochaine ouverture en ligne » pour cette raison.
- **Un appareil dont la session a expiré quitte la liste sans avoir été vidé** : après trois mois sans servir (règle actuelle) ou six mois après sa connexion. On ne peut alors plus le vider à distance. Une phrase sous la liste le dit ; un téléphone perdu se déconnecte donc sans attendre.
- **Un iPad peut s'annoncer comme un Mac** : Safari sur iPad se présente souvent ainsi. La ligne dirait alors « Safari sur Mac ».

### Clavier et lecteur d'écran

- Chaque bouton nomme sa cible : « Déconnecter Chrome sur Windows, connecté le 3 août ».
- La confirmation place le focus sur « Annuler ». Annulée, elle le rend au bouton d'origine ; confirmée, elle le place sur l'encadré de résultat, puisque la ligne a disparu.
- Résultat, chargement et hors-ligne en `role="status"` ; échecs en `role="alert"`.

### Variante écartée

**La liste dans la page Compte** (`compte.html?vue=integre`) : un appui de moins. Mais cette page sert surtout à revenir ou à se déconnecter, et doit marcher sans réseau ; la liste y ajouterait un chargement, un état hors ligne, et plusieurs boutons « Déconnecter » à côté de « Se déconnecter ».

### À valider

| # | Question | Recommandation |
| --- | --- | --- |
| 1 | **Où ranger l'écran** : une entrée « Appareils connectés » dans la page Compte, ou la liste directement dans cette page (`compte.html?vue=integre`) ? | Une entrée, au-dessus de « Se déconnecter », qui ouvre un écran à part. |
| 2 | **L'application installée** se distingue-t-elle du navigateur (« Application sur iPhone » et « Safari sur iPhone ») ? | Oui : sur iPhone, ce sont deux connexions séparées. |
| 3 | **Hors ligne**, ne pas montrer la liste plutôt que d'en montrer une copie ancienne ? | Oui. |
| 4 | Un appareil déconnecté **quitte la liste tout de suite**, sans attendre qu'il ait été vidé ? | Oui. L'encadré rappelle qu'il sera vidé à sa prochaine ouverture en ligne. |
| 5 | **« Déconnecter tous les autres appareils »** seulement à partir de deux autres appareils ? | Oui. |
| 6 | Sur l'appareil vidé, **dire combien de modifications sont perdues**, s'il y en avait ? | Oui. |
| 7 | **La phrase sous la liste** (trois mois sans servir, six mois au plus, pas vidé pour autant) : la garder ? | Oui : elle explique pourquoi un appareil disparaît, et qu'il n'est pas vidé. |

### Ajouts au design system

| Classe | Rôle |
| --- | --- |
| `.devicerow` | Ligne de liste (`.catrow`) avec un dessin, un nom, deux dates et un bouton |
| `.deviceall` | « Déconnecter tous les autres appareils » : pleine largeur sur téléphone |
| `.devicenote` | Résultat du dernier geste, sur l'encadré neutre (`.note`) |
| `.devicehint`, `.devicenone` | Phrase d'aide et liste vide |
| `.accountactions` | Boutons de la page Compte |

Tout le reste existe déjà : `.catlist`, `.sectionlabel`, `.dialog`, `.empty`, `.banner`, `.note`, boutons de 44 px.

## Conflits de synchronisation

Règle du client (ADR 0001, § 6.2) : rien n'est écrasé ni supprimé ; la version arrivée en second est conservée dans un doublon marqué « conflit », et le foyer trie à la main.

- **Sur l'élément** : le doublon suit immédiatement l'original dans la liste. Il porte une pastille ambre « Conflit · Alex, 18/12 à 19:42 » (auteur et date de la version mise de côté) et un filet ambre à gauche. L'ADR recommande de stocker un marqueur structuré plutôt que du texte ajouté au nom : la pastille est composée à l'affichage. Là où seul du texte est possible, on écrit « Gratin dauphinois de mamie — conflit (Alex, 18/12 à 19:42) ».
- **Compteur global** : « 3 conflits à trier », à côté de l'état de synchronisation (icône avec compteur sur mobile, ligne en pied de barre latérale sur desktop). Il mène à l'écran « Conflits à trier ».
- **Message à l'auteur** : quand sa modification est mise de côté, un message temporaire le lui dit (« Votre modification de « Gratin dauphinois » a été conservée à part »).
- **Fiche du doublon** : un bandeau explique ce qui s'est passé et ce que contient l'autre version, avec un lien vers elle. Le tri se fait avec les gestes habituels : reporter la valeur, puis supprimer le doublon.
- Un conflit de suppression (l'un supprime, l'autre modifie) ne crée pas de doublon : l'élément conservé porte la pastille « Conflit · suppression par Alex, 18/12 à 19:42 ».
- Le même traitement vaut pour une ligne d'ingrédient, une catégorie ou un plat dans un repas : pastille à côté du libellé, élément placé juste après l'original.

Le compteur de conflits est global : il est maquetté sur les écrans Plats, Liste de courses et Conflits à trier, pour ne pas surcharger la vue semaine déjà validée.

### Conflits à trier (proposition)

[`conflits.html`](mockups/conflits.html) : l'écran vers lequel mène le compteur. Il réunit tous les conflits, quel que soit l'écran où ils sont nés.

- **Une carte par conflit** : le type d'élément (plat, liste de courses…), la pastille « Conflit · prénom, date », une phrase qui dit ce qui s'est passé, puis les deux versions côte à côte (l'une sous l'autre sur mobile).
- **Trois choix, jamais de choix par défaut** : garder la version en place (le doublon est supprimé), garder la version mise de côté (sa valeur est reportée sur l'élément en place, qui garde ses ingrédients et ses repas), ou garder les deux (le doublon devient un élément comme les autres).
- **Suppression contre modification** : les deux versions sont « garder l'élément » et « le supprimer », avec ce que la suppression entraîne.
- **Chaque choix se rattrape** : un message temporaire propose « Annuler ». Le compteur baisse d'un ; à zéro, il disparaît.
- **Rien ne presse** : tant qu'un conflit n'est pas trié, les deux versions restent utilisables, chacune à sa place dans son écran.
- On peut toujours trier à la main depuis la fiche (« Ouvrir la fiche »), comme avant.

## Correspondance avec shadcn/ui

| Maquette | Composant |
| --- | --- |
| `.btn--primary`, `--outline`, `--ghost` | `Button` variantes `default`, `outline`, `ghost`, hauteur 44 px (`h-11`) |
| `.btn--destructive`, `.btn--danger` | `Button` variante `destructive` (plein) ; variante contour rouge à ajouter |
| `.btn--link` | `Button` variante `link`, hauteur 44 px |
| `.iconbtn` | `Button` `size="icon"` en 44 × 44, dessin de 32 px |
| `.tag` | `Badge` avec une variante par teinte |
| `.flag` | `Badge` variante `warning` |
| `.banner`, `.note` | `Alert` avec variantes `warning`, `destructive` et neutre |
| `.day` (mobile) | `Card` |
| `.input`, `.label`, `.hint`, `.field-error` | `Input`, `Label`, et `Field` (description, erreur) |
| `.search` | `InputGroup` avec icône et bouton d'effacement |
| `.chip` | `Toggle` (catégories d'un plat) et `ToggleGroup` à choix unique (filtre), en pilule |
| `.opt` | `RadioGroup` dessiné en pastilles |
| `.sheet` | `Drawer` sur mobile et `Dialog` sur desktop (le motif « responsive dialog » de la documentation shadcn/ui) |
| `.sheet--full` | `Dialog` plein écran sur mobile |
| `.dialog` | `AlertDialog` |
| `.mealmenu` | `DropdownMenu` |
| `.notefield` | `Textarea` |
| `.movegrid`, `.movecell` | Grille propre à l'application, une case = un `Button` `outline` |
| `.meal--target`, `.dragcard` | `dnd-kit`, capteur souris seul, avec `DragOverlay` |
| `.menu` | `DropdownMenu` |
| `.toast` | `Sonner` |
| `.pickrow` | `Checkbox` dont le libellé occupe toute la ligne |
| `.otp` | `InputOTP` |
| `.empty` | `Empty` |
| `.storebtn`, `.storepick` | Bouton `ghost` (mobile) ou `outline` (desktop) ouvrant un `Drawer` sur mobile et un `Popover` sur desktop, avec un `RadioGroup` et un `Input` de création. Un `Select` natif ne convient pas : il ne permet pas de créer un magasin |
| `.shopcheck` | `Checkbox` dont le libellé occupe toute la ligne, avec l'état `indeterminate` pour une ligne cochée en partie |
| `.shopsection` | Titre collant propre à l'application ; section repliable : `Collapsible` |
| `.shoplater` | `Collapsible`, déclencheur avec aperçu des noms |
| `.shoprow--order`, `.shoprow__grip`, `.dropzone` | Tri vertical avec `dnd-kit` (capteurs pointeur sur la poignée seule, et clavier), deux conteneurs : à acheter, pas urgent ; menu de la poignée en `DropdownMenu` |
| `.pickrow--listed` | Élément de liste sans rôle de case, dans la même liste que les `Checkbox` |
| `.regularstore__btn` | Le bouton « Magasin » d'« Importer une liste », qui ouvre `StorePicker` |
| `.hmeal`, `.slotpick` | Lignes propres à l'application ; créneaux en `ToggleGroup` à choix unique |
| `.conflict`, `.version` | `Card` |
| `.ingredient` | Ligne propre à l'application ; glissement avec `dnd-kit` (tri vertical, capteurs pointeur et clavier) |
| `.viewswitch` | `ToggleGroup` à choix unique, dessiné en segments |
| `.dtable`, `.dcell` | `Table` de shadcn/ui pour le dessin ; la navigation au clavier (motif « grid ») et l'édition dans la cellule sont propres à l'application |
| `.dcheck` | `Checkbox`, avec l'état `indeterminate` en en-tête |
| `.dpop` | `Popover` ancré à la cellule, avec une `listbox` (type) ou des `Toggle` (catégories) |
| `.bulkbar` | Barre propre à l'application (`role="toolbar"`), menus en `DropdownMenu` |
| `.sheet--side` | `Sheet` `side="right"` |
| `.devicerow` | Ligne propre à l'application, dessinée comme celles de Magasins |
| `.tabbar`, `.sidebar`, `.fab` | Composants propres à l'application |

## États

L'état de synchronisation est toujours visible au même endroit : en haut à droite sur mobile, en pied de barre latérale sur desktop.

| État | Indicateur | Bandeau | Plats |
| --- | --- | --- | --- |
| **À jour** | Nuage coché, discret | Aucun | — |
| **Synchro en cours** | Flèches qui tournent | Aucun : rien ne bouge dans la page | — |
| **Hors ligne** | Nuage barré, ambre | « Hors ligne. Vos 2 modifications sont enregistrées sur cet appareil et partiront au retour du réseau. » | Petite flèche ambre sur les plats modifiés |
| **Erreur** | Triangle, rouge | « Synchronisation impossible. Vos 2 modifications restent enregistrées sur cet appareil. » + bouton **Réessayer** | Petite flèche ambre sur les plats modifiés |
| **Reconnexion requise** | Clé, ambre | « Reconnexion requise. Votre session a expiré. Vos 2 modifications restent enregistrées sur cet appareil et partiront dès que vous serez reconnecté. » + bouton **Se reconnecter** | Petite flèche ambre sur les plats modifiés |

Règles :

- Hors ligne ou session expirée, tout reste modifiable. Rien n'est grisé, l'application ne se verrouille pas.
- Un bandeau dit toujours ce qu'il advient des modifications de l'utilisateur.
- Les bandeaux hors ligne et reconnexion ont `role="status"`, celui d'erreur `role="alert"`. Le changement d'état de l'indicateur doit être annoncé par une région `aria-live="polite"`.
- Les cinq indicateurs ont des formes différentes : l'état se lit sans la couleur.
- La reconnexion est en ambre, comme le hors-ligne : ce n'est pas une erreur, et elle peut attendre (en magasin, on n'a pas toujours accès à sa messagerie).

Autres états des nouveaux écrans :

| Élément | États maquettés |
| --- | --- |
| Liste des plats | Remplie, filtrée, sans résultat, vide, avec doublon de conflit |
| Champ | Vide (exemple en gris), rempli, en erreur (contour et message rouges, icône) |
| Puce | Inactive, active (pleine et cochée), création (pointillés) |
| Bouton | Normal, désactivé (`aria-disabled`, fond neutre) |
| Ligne d'ingrédient | Normale, en cours de glissement, menu de déplacement ouvert, ligne d'ajout (vide ou prête à ajouter) |
| Note d'un repas | Absente, courte, longue, seule dans un créneau, ajout, modification, retirée |
| Repas | Menu ouvert, choix du créneau, déplacé, échangé, en cours de glissement (ordinateur) |
| Article de la liste de courses | À acheter, pas urgent, pris (barré, grisé), coché en partie (tiret), déplacé, ajouté à la main, tout juste arrivé, en attente d'envoi, doublon de conflit |
| Section de la liste de courses | Ouverte, repliée (tout est pris, ou seulement des pas urgents), en mode Ordonner |
| Section « Pas urgent » | Absente (vide), repliée avec aperçu, dépliée ; en mode Ordonner : zone vide, zone survolée |
| Ligne en mode Ordonner | Au repos, soulevée (doigt, souris), saisie au clavier, menu de la poignée ouvert |
| Liste de courses | En cours, articles pris masqués, vide, tout est pris, hors ligne |
| Magasins | Liste, renommage, glissement, menu de déplacement, suppression (avec ou sans articles réguliers), aucun magasin |
| Panneau « Articles réguliers » | Rien de coché, plusieurs cochés, vide |
| Article régulier, dans le panneau | À cocher, coché, déjà à acheter (sans case), pas urgent, déjà pris |
| Gestion des articles réguliers | Liste, ajout, ajouté, nom refusé, modification, choix du magasin, glissement, menu de déplacement, supprimé, magasin supprimé, vide |
| Historique | Rempli (avec un plat supprimé), vide |
| Conflits à trier | Plusieurs conflits, un conflit réglé, note d'un repas, aucun |
| Appareils connectés | Liste, confirmation (un, tous), envoi en cours, déconnecté, tous déconnectés, échec, un seul appareil, chargement, hors ligne, serveur injoignable |
| Écran de connexion après un vidage à distance | Sans perte, avec des modifications perdues |
| Code de connexion | En cours de saisie (case active), incorrect, expiré (cases désactivées) |

## Accessibilité

- Contrastes AA sur tous les couples utilisés (tableau ci-dessus), dans les deux thèmes.
- Toutes les cibles interactives de l'interface font au moins 44 × 44 px, aux deux largeurs (mesuré sur chaque écran de chaque maquette). Seul l'outil « Maquette », qui n'est pas dans l'interface, est plus petit. Puces, pastilles de couleur et boutons icônes ont un dessin de 32 px dans une cible de 44 px.
- Focus clavier visible : anneau de 2 px `--ring`, décalé de 2 px.
- Structure : `h1` page, `h2` jour, `h3` créneau. Sur desktop, l'intitulé du créneau reste dans le DOM (masqué visuellement) pour les lecteurs d'écran.
- Chaque bouton « + » a un libellé complet (« Ajouter un plat au dîner de mardi »), et chaque bouton icône d'une ligne nomme sa cible (« Supprimer Crème fraîche », « Modifier Végé »).
- Les points du ruban sont décoratifs ; chaque pastille porte un texte pour lecteur d'écran (« dîner prévu », « aucun repas prévu »).
- **Panneaux et boîtes de dialogue** : `role="dialog"` ou `alertdialog`, `aria-modal`, titre relié par `aria-labelledby`. Le focus y est enfermé puis rendu à l'élément d'origine à la fermeture ; Échap ferme ; le fond est inerte. Les composants shadcn/ui (Radix, Vaul) le font.
- **Champs** : un libellé visible relié à chaque champ ; l'aide et l'erreur reliées par `aria-describedby` ; l'erreur en `role="alert"`, avec une icône et un texte, jamais la couleur seule.
- **Puces et cases** : `aria-pressed` pour les puces, `role="checkbox"` pour les lignes à cocher, `role="radio"` pour les teintes et pictogrammes, avec un nom accessible pour chaque teinte (« Sauge », « Miel »…).
- **Magasin d'un ingrédient** : le bouton nomme sa ligne et sa valeur (« Magasin de Crème fraîche : Supermarché »), les choix sont des `role="radio"` ; le magasin est écrit en toutes lettres, jamais porté par une couleur.
- **Liste de courses** : chaque ligne est une case à cocher (`role="checkbox"`, `aria-checked` à `true`, `false` ou `mixed`) dont le nom contient le libellé et les plats concernés ; un article pris se reconnaît à la coche et au texte barré, pas seulement au gris. Le bouton « … » nomme son article (« Options pour Œufs »). Une section repliée est un bouton avec `aria-expanded`. Annoncer dans une région `aria-live` ce qu'il reste (« Supermarché : 11 articles à acheter »).
- **Glissement** : toujours doublé d'un menu « Monter / Descendre » et d'une commande au clavier ; annoncer le déplacement dans une région `aria-live` (« Ail, position 3 sur 6 »).
- **Messages temporaires** : `role="status"`, affichés assez longtemps pour être lus et actionnés (au moins 6 secondes), et l'action « Annuler » reste accessible au clavier.
- **iPhone** : zones sûres respectées en haut et en bas (`env(safe-area-inset-*)`), y compris dans les panneaux ; champs à 16 px ; types de clavier adaptés (`inputmode="email"`, `numeric`, touche Entrée « suivant » ou « rechercher »).
- La maquette contient les deux navigations (onglets et barre latérale) ; l'une est en `display: none` selon la largeur. L'application peut n'en rendre qu'une.

## Intégration Tailwind v4 + shadcn/ui

Dans `app/globals.css` : coller le contenu de `mockups/tokens.css` (blocs `:root` et `.dark`), puis le bloc ci-dessous. Compilé avec Tailwind 4.3 : `bg-today`, `text-tag-sage-foreground`, `font-display`, `rounded-xl`, `shadow-md`, `ease-standard`, etc. sont générés comme attendu.

```css
@import "tailwindcss";
@custom-variant dark (&:is(.dark *));

/* … contenu de design/mockups/tokens.css … */

@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);

  --color-today: var(--today);
  --color-today-foreground: var(--today-foreground);
  --color-today-border: var(--today-border);
  --color-overlay: var(--overlay);

  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-destructive-soft: var(--destructive-soft);
  --color-success: var(--success);
  --color-success-foreground: var(--success-foreground);
  --color-success-soft: var(--success-soft);
  --color-warning: var(--warning);
  --color-warning-foreground: var(--warning-foreground);
  --color-warning-soft: var(--warning-soft);

  --color-tag-sage: var(--tag-sage);
  --color-tag-sage-foreground: var(--tag-sage-foreground);
  --color-tag-sand: var(--tag-sand);
  --color-tag-sand-foreground: var(--tag-sand-foreground);
  --color-tag-clay: var(--tag-clay);
  --color-tag-clay-foreground: var(--tag-clay-foreground);
  --color-tag-sky: var(--tag-sky);
  --color-tag-sky-foreground: var(--tag-sky-foreground);
  --color-tag-plum: var(--tag-plum);
  --color-tag-plum-foreground: var(--tag-plum-foreground);
  --color-tag-honey: var(--tag-honey);
  --color-tag-honey-foreground: var(--tag-honey-foreground);

  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);

  --shadow-sm: var(--elevation-sm);
  --shadow-md: var(--elevation-md);

  /* --font-fraunces est posée sur <html> par next/font */
  --font-display: var(--font-fraunces, "Fraunces"), var(--typeface-display);
  --font-sans: var(--typeface-sans);

  --ease-standard: var(--motion-ease);
}
```

Notes pour l'intégration :

- Les tokens hors couleurs s'appellent `--typeface-*`, `--elevation-*` et `--motion-*` pour ne pas entrer en collision avec les variables de thème de Tailwind (`--font-*`, `--shadow-*`, `--ease-*`).
- `--input` est plus foncé que dans le thème shadcn par défaut : il sert de contour à des zones cliquables et doit atteindre 3:1. Pour un simple filet, utiliser `--border`.
- Fraunces avec `next/font/google` : `Fraunces({ subsets: ["latin"], variable: "--font-fraunces" })`.
- Le point de bascule mobile → desktop est `lg` (1024 px). Entre 640 et 1023 px, la mise en page mobile est centrée sur 640 px de large.
- Le repli des étiquettes sur très petit écran repose sur une requête de conteneur (`@container`, variante `@max-[18rem]:` de Tailwind).
- **Changement de tokens au ticket #13** : `tokens.css` gagne `--overlay` (clair et sombre), et le bloc `@theme` la ligne `--color-overlay`. `src/app/globals.css` contient une copie des tokens : la mettre à jour. Usage : `bg-overlay` sur le voile de `Dialog`, `AlertDialog` et `Drawer`, à la place du noir translucide par défaut.
- Panneau du bas sur mobile et boîte de dialogue sur desktop : même contenu, deux composants. Le point de bascule est le même `lg`.

## Partis pris

### Validés par le client (ticket #3)

1. **Identité** : papier chaud et terre cuite, titres en serif (Fraunces), thème sombre brun plutôt que gris.
2. **Points de conduite** entre le nom du plat et ses catégories.
3. **Desktop en table** (un jour par ligne, un créneau par colonne) plutôt qu'un calendrier à sept colonnes.
4. **Ruban de semaine** collant sur mobile, avec deux points par jour (déjeuner, dîner).
5. **Créneau sans repas** : la mention « Rien de prévu » et un « + » en retrait ; les deux créneaux restent toujours affichés.
6. **Nom provisoire** « Menus & courses ».

Présentés avec le ticket #3, sans objection : catégories en étiquettes colorées avec icône ; hors-ligne en ambre, sans rien bloquer ; raccourci « Liste de courses » et compteur d'articles ; mention « Demain ».

### Validés par le client (ticket #13)

1. **Le plat s'édite dans un panneau**, par-dessus l'écran d'où l'on vient (plein écran sur mobile, boîte de dialogue sur desktop), avec un bouton **Enregistrer** explicite plutôt qu'un enregistrement automatique : une seule écriture par modification, donc moins de conflits de synchronisation, et un « Annuler » qui annule vraiment.
2. **Ingrédients : une ligne = un champ**, modifiable sur place. On ajoute par la dernière ligne, Entrée enchaîne. L'ordre se change en glissant la poignée, ou par « Monter / Descendre ».
3. **Une catégorie = un nom, une teinte, un pictogramme facultatif.** La teinte est choisie parmi les six de la palette (attribuée automatiquement à la création), le pictogramme dans une courte liste. Les catégories de départ (aujourd'hui Rapide et Froid) ne sont pas protégées : elles se renomment et se suppriment comme les autres.
4. **Les catégories se gèrent depuis l'écran Plats**, pas depuis un onglet ni depuis les réglages ; et on peut en créer une sans quitter le formulaire de plat.
5. **Filtre par catégorie à choix unique** (« Tous » ou une catégorie), combiné à la recherche par nom.
6. **Ajout à un repas par sélection multiple** : on coche plusieurs plats, puis « Ajouter 2 plats ». Liste alphabétique. Créer un plat depuis ce panneau l'ajoute directement au repas.
7. **Toucher un plat de la semaine ouvre sa fiche**, avec ses ingrédients en lecture ; de là on le modifie ou on le retire du repas.
8. **Retirer un plat d'un repas ne demande pas de confirmation** mais se rattrape (« Annuler » pendant quelques secondes). Supprimer un plat ou une catégorie demande toujours confirmation.
9. **Conflit : une pastille « Conflit · prénom, date »** sur le doublon, placé juste après l'original, plutôt qu'un texte ajouté au nom ; un compteur « conflits à trier » à côté de l'état de synchronisation ; un message à la personne dont la modification a été mise de côté.
10. **Connexion en deux temps**, adresse puis code à six chiffres en six cases, avec une explication propre à l'iPhone. Le refus d'une adresse est dit clairement (« Cette adresse n'est pas autorisée ») : avec deux adresses privées, un message neutre gênerait plus qu'il ne protégerait.
11. **Session expirée : l'application ne se verrouille pas.** Bandeau ambre « Reconnexion requise », bouton « Se reconnecter », et la possibilité de remettre à plus tard.
12. **Bouton flottant « Nouveau plat »** sur mobile, seul bouton flottant de l'application.
13. **Magasin d'un ingrédient : sous le libellé sur mobile, à côté sur desktop**, et **chaque nouvelle ligne reprend le magasin de la précédente**. Le choix se fait dans un panneau du bas (mobile) ou un menu (desktop), où l'on peut aussi créer un magasin. Un ingrédient peut rester sans magasin.

### Validés par le client (ticket #27)

1. **Liste de courses par magasin, au nom collant** sur mobile ; cartes sur deux colonnes sur desktop. Articles par ordre alphabétique dans chaque magasin.
2. **Toute la ligne coche l'article** ; le reste (pour quels plats, autre magasin) passe par le bouton « … ».
3. **Les articles pris descendent en bas de leur section**, barrés ; ils se masquent d'un geste ; une section où tout est pris se replie seule.
4. **Ligne cochée en partie** : un tiret et « Reste pour… · déjà pris pour… » ; elle compte comme un article à acheter.
5. **Ajout à la main en haut de la liste**, avec le même geste que pour un ingrédient (libellé, magasin dessous, Entrée pour enchaîner).
6. **Déplacement « pour cette fois »** depuis la fiche de l'article, pour tous les plats de la ligne, annulable.
7. **Magasins gérés depuis la liste de courses** ; leur ordre est celui de la tournée ; « Sans magasin » toujours en dernier.
8. **Historique par semaine**, du lundi au dimanche, la plus récente d'abord ; un plat supprimé garde son nom.
9. **Proposition : reprendre un repas passé** dans un créneau des sept jours affichés.
10. **Proposition : « Dernière fois »** dans le choix d'un plat pour un repas.
11. **Proposition : écran « Conflits à trier »**, deux versions côte à côte et trois choix. Le compteur y mène toujours ; l'exemple compte trois conflits (le compteur de l'écran Plats passe donc de 1 à 3).

## Questions

### Tranchées par le client

Les vingt-trois questions posées aux tickets #3 et #13 sont tranchées : la proposition par défaut a été retenue pour chacune. Elles restent ici pour mémoire.

| # | Question | Décision |
| --- | --- | --- |
| 1 | **Au-delà de sept jours** : peut-on préparer la semaine suivante, et revoir hier sans passer par l'Historique ? | Sept jours glissants à partir d'aujourd'hui. Hier se consulte dans l'Historique. Une navigation « semaine suivante » s'ajoutera si le besoin se confirme. |
| 2 | **Convives et portions** : le nombre de personnes influe-t-il sur la liste de courses ? | Non. Les ingrédients n'ont pas de quantité (décision du client) : il n'y a rien à multiplier. |
| 3 | **Liste de courses** : quels jours couvre-t-elle, que compte la pastille ? | Les repas des sept jours affichés ; la pastille compte les articles restant à acheter. |
| 4 | **Nom de l'application.** | « Menus & courses », validé comme provisoire : on le garde tant qu'aucun autre n'est proposé. |
| 5 | **Compte et réglages** sur mobile ; faut-il montrer qui a modifié un repas ? | Derrière l'avatar, en haut à droite. L'auteur d'une modification n'est montré que dans la mention de conflit. |
| 6 | **Ordre des plats** dans un repas. | Ordre d'ajout, non modifiable pour l'instant. |
| 7 | **Thème** : système ou réglage manuel ? | Il suit le système, sans réglage. |
| 8 | **Enregistrement d'un plat** : explicite ou automatique à chaque modification ? | Explicite (bouton Enregistrer). |
| 9 | **Supprimer un plat prévu dans des repas à venir** : que deviennent ces repas ? Et l'historique ? | Le plat est retiré des repas à venir, après une confirmation qui les cite. Les repas passés gardent son nom dans l'historique (suppression logique, ADR 0001). |
| 10 | **Catégories de départ** : peut-on les supprimer ? Faut-il pouvoir les rétablir ? | Oui, comme les autres. Pas de bouton de rétablissement : on les recrée à la main. |
| 11 | **Couleur et pictogramme d'une catégorie** : le foyer les choisit-il ? | Oui, parmi six teintes et une dizaine de pictogrammes. Variante plus simple : teinte automatique, aucun réglage. |
| 12 | **Filtre** : une catégorie à la fois, ou plusieurs combinées (« rapide » et « végé ») ? | Une à la fois. |
| 13 | **Ordre de la liste dans l'ajout à un repas** : alphabétique, ou les plats cuisinés récemment en premier ? | Alphabétique, comme l'écran Plats. |
| 14 | **Fiche d'un plat depuis la semaine** : lecture d'abord, ou formulaire directement ? | Lecture d'abord : en cuisine ou en magasin, on consulte plus souvent qu'on ne modifie. |
| 15 | **Code de connexion** : durée de validité et nombre d'essais. | 10 minutes, 3 essais, nouvel envoi possible après une minute. À fixer avec le ticket d'authentification. |
| 16 | **Adresse non autorisée** : message explicite (demandé par le ticket) ou message neutre « si cette adresse est autorisée, un code vient de partir » ? | Explicite. |
| 17 | **Liste des conflits à trier** : où mène le compteur quand il y a plusieurs conflits, dans des écrans différents ? | Un écran « Conflits à trier » qui les liste tous : proposé avec le ticket #27 (question 28). |
| 18 | **Quitter le formulaire avec des modifications non enregistrées.** | Une confirmation « Quitter sans enregistrer ? ». |
| 19 | **Magasin proposé pour une nouvelle ligne** : celui de la ligne précédente, ou celui déjà donné au même ingrédient dans un autre plat (« Lait » → Supermarché) ? | Celui de la ligne précédente : prévisible, et visible avant la saisie. La mémoire par ingrédient pourra s'ajouter si la saisie reste trop lente. |
| 20 | **Même ingrédient, deux plats, deux magasins différents** : une ligne ou deux dans la liste de courses ? | Deux lignes, une par magasin : on ne regroupe qu'à magasin égal. |
| 21 | **Ingrédient sans magasin** : où apparaît-il dans la liste de courses ? | Dans une section « Sans magasin », en fin de liste. |
| 22 | **Magasins de départ** : le foyer part-il d'une liste préremplie ? | Non : il crée les siens à la première saisie. Les noms des maquettes sont des exemples. |
| 23 | **Supprimer un magasin** utilisé par des ingrédients : que deviennent-ils ? | Ils passent « Sans magasin », après une confirmation qui dit combien sont concernés. |

### Ouvertes (ticket #27)

Chacune a une proposition par défaut, celle que suivent les maquettes.

| # | Question | Proposition par défaut |
| --- | --- | --- |
| 24 | **Articles cochés** : que deviennent-ils ? | Ils descendent en bas de leur section, barrés, et se masquent d'un geste (« Masquer les articles pris », réglage de l'appareil). Une section où tout est pris se replie. |
| 25 | **Articles ajoutés à la main, une fois achetés** : combien de temps restent-ils ? | Jusqu'à la fin de la journée où ils ont été cochés, puis ils quittent la liste. Un article venu d'un repas la quitte quand ce repas sort des sept jours. |
| 26 | **Historique** : peut-on recopier un ancien menu ou un repas vers la semaine en cours ? | Oui pour un repas, vers un créneau des sept jours affichés (écran `historique.html?vue=reprise`). Non pour une semaine entière : la période affichée glisse chaque jour et ne se superpose pas à une semaine passée. |
| 27 | **« Dernière fois préparé le… »** dans la recherche de plat ? | Oui, dans le choix d'un plat pour un repas (écran `ajout-plat.html?vue=derniere`). Pas dans l'écran Plats, qui sert à tenir le carnet. |
| 28 | **Compteur « conflits à trier »** : où mène-t-il ? | À un écran qui les liste tous, avec trois choix par conflit : garder une version, garder l'autre, garder les deux (`conflits.html`). |
| 29 | **Ligne cochée en partie** (un plat ajouté après coup) : comment la montrer ? | Une seule ligne, à acheter, avec un tiret et le détail. Variante : deux lignes, l'une prise, l'autre à acheter. |
| 30 | **Ordre des articles dans un magasin** : alphabétique, ou dans l'ordre des rayons ? | Alphabétique. L'ordre des rayons demanderait de le saisir, magasin par magasin. Remplacé par le ticket #137 : l'ordre se choisit magasin par magasin. |
| 31 | **Déplacer une ligne qui regroupe plusieurs plats** : tous les plats, ou un seul ? | Tous : la ligne se déplace entière. |
| 32 | **Semaines de l'historique** : du lundi au dimanche, ou par tranches de sept jours comme le menu ? | Du lundi au dimanche : c'est un repère stable, alors que la période du menu glisse chaque jour. |
| 33 | **Profondeur de l'historique** et recherche. | Tout est conservé ; les semaines se chargent à la demande. Pas de recherche pour l'instant. |
| 34 | **Ordre des magasins modifié sur deux appareils en même temps** : la règle générale créerait des magasins en double. | Le dernier geste gagne, comme pour la case cochée. À trancher avec la synchronisation (ticket #18). |
| 35 | **Renommer ou supprimer un article ajouté à la main.** | Depuis sa fiche (bouton « … »). Non maquetté. |

## Ce qui a été vérifié

- Rendu dans Chromium à 375 px et 1280 px, thèmes clair et sombre, de chaque écran de chaque maquette (`vue`) et des cinq états de synchronisation.
- Mesure par script sur 182 combinaisons page × écran × état × thème, aux deux largeurs : aucune cible interactive sous 44 × 44 px, aucun débordement horizontal, aucun identifiant en double.
- Contrastes calculés sur les valeurs des tokens, pour tous les couples texte / fond et contour / fond utilisés par les nouveaux écrans, dans les deux thèmes.
- Ouverture directe en `file://` dans Chrome, sans serveur : styles, variantes par URL et planche fonctionnent. Aucune requête réseau.
- Bloc `@theme` compilé avec Tailwind 4.3 (ticket #3).

Ticket #52 : écrans touchés (semaine, ajout à un repas, historique, liste de courses) mesurés de la même façon sur 34 combinaisons aux deux largeurs, sans écart.

Ticket #102 : `tableau.html` (16 écrans), `plats.html` et `plat.html` mesurés de la même façon à 375, 1024 et 1280 px, dans les deux thèmes, sur 174 combinaisons, sans écart. Rendu vérifié dans Chromium à 1024 et 1280 px. Le clavier est décrit, pas simulé : la maquette fige survol, focus et édition.

Ticket #137 : les 19 écrans de `courses.html` mesurés de la même façon à 375, 390, 1024 et 1280 px, dans les deux thèmes, sur 152 combinaisons, sans écart. Rendu vérifié dans Chromium à 390 et 1280 px. Contrastes des nouveaux couples (texte sur `--today`, sur `--accent`, contour `--ring`) au-dessus de 4,5:1 dans les deux thèmes. Glissement, défilement automatique et annonces du clavier sont décrits, pas simulés.

Ticket #163 : les 28 écrans de `courses.html`, les 11 de `reguliers.html` et les 7 de `magasins.html` mesurés de la même façon à 375, 390, 1024 et 1280 px, dans les deux thèmes, sur 368 combinaisons, sans écart. Rendu vérifié dans Chromium à 375, 390 et 1280 px. Contrastes de texte des nouveaux écrans au-dessus de 4,5:1 dans les deux thèmes. Le maintien des coches, le focus et les annonces sont décrits, pas simulés.

Ticket #177 : tous les écrans de `semaine.html` (10), `plat.html` (13), `ajout-plat.html` (10), `historique.html` (4) et `conflits.html` (4) mesurés de la même façon à 375, 390, 1024 et 1280 px, dans les deux thèmes, sur 328 combinaisons, sans écart. Rendu des nouveaux écrans vérifié dans Chromium, pas dans chaque combinaison. Le clavier du téléphone est dessiné : son maintien ouvert après un appui sur « + » est à vérifier sur un vrai iPhone. Glissement, focus et annonces sont décrits, pas simulés.

Ticket #220 : tous les écrans de `appareils.html` (11), `compte.html` (2) et `connexion.html` (8), et l'écran par défaut de six autres pages, mesurés de la même façon à 375, 390, 1024 et 1280 px, dans les deux thèmes, sur 248 combinaisons, sans écart. Rendu des nouveaux écrans vérifié dans Chromium, pas dans chaque combinaison. Contrastes de texte des nouveaux écrans au-dessus de 4,5:1 dans les deux thèmes. Focus et annonces sont décrits, pas simulés.

Ticket #276 : les 40 écrans de `courses.html` et l'écran par défaut de onze autres pages, mesurés de la même façon à 375, 390, 1024 et 1280 px, dans les deux thèmes, sur 440 combinaisons, sans écart. Le nom d'un magasin tient sur une ligne, sans toucher son compte, à ces quatre largeurs. Gestes des trois variantes joués par script dans Chromium. Contrastes de texte des pastilles au-dessus de 4,5:1 dans les deux thèmes. Rendu des nouveaux écrans vérifié dans Chromium, pas dans chaque combinaison. Focus, annonces et retour au magasin retenu sont décrits, pas simulés.

Non vérifié : Safari et Firefox, appareils réels (zones sûres, clavier et proposition du code sur iPhone), lecteurs d'écran, rendu avec la police Fraunces (non embarquée dans les maquettes). Les maquettes sont statiques : glissement, saisie du code et messages temporaires sont montrés à l'arrêt, pas animés.
