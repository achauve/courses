# Design — menus de la semaine et liste de courses

Fondations du design system et maquettes de la vue semaine (ticket #3).
Ce dossier ne contient que du HTML et du CSS statiques : aucun build, aucune dépendance réseau.

## Ouvrir les maquettes

| Fichier | Contenu |
| --- | --- |
| [`mockups/index.html`](mockups/index.html) | Planche de revue : toutes les variantes côte à côte, à largeur réelle (375 px et 1280 px). |
| [`mockups/semaine.html`](mockups/semaine.html) | La vue semaine, une seule page responsive. Mobile jusqu'à 1023 px, desktop à partir de 1024 px. |
| [`mockups/fondations.html`](mockups/fondations.html) | Couleurs des deux thèmes, typographie, espacements, rayons, composants et états. |
| [`mockups/tokens.css`](mockups/tokens.css) | **Source de vérité des tokens**, aux noms shadcn/ui. |
| `mockups/mockup.css`, `mockups/icons.css` | Styles des composants et icônes des maquettes. |
| `mockups/maquette.js` | Outil de revue uniquement (voir ci-dessous). Ne fait pas partie de l'interface. |

Double-cliquez sur `index.html` : tout se charge depuis le dossier.

Dans `semaine.html`, le bouton « Maquette » en bas à droite change le thème et l'état de synchronisation. Les mêmes variantes s'obtiennent par l'URL :

```
semaine.html?theme=dark&etat=hors-ligne
```

- `theme` : `light`, `dark` (par défaut, celui du système)
- `etat` : `a-jour`, `synchro`, `hors-ligne`, `erreur`
- `outils=0` masque le bouton « Maquette »

Le panneau d'aperçu de l'application Claude n'affiche pas les cadres de `index.html` (il ne charge pas les iframes) : ouvrez la planche dans un navigateur, ou ouvrez `semaine.html` directement et utilisez le bouton « Maquette ».

## Décisions du client prises en compte

- **Créneaux : déjeuner et/ou dîner.** Deux créneaux fixes par jour, chacun facultatif : un jour peut avoir un déjeuner seul, un dîner seul, les deux, ou aucun repas. Pas de petit-déjeuner, pas de créneaux configurables.
- **Un créneau non planifié est un état normal**, pas un manque à combler.
- Interface en français.

## Principes

1. **La semaine se lit comme une carte.** Un jour, ses repas, ses plats, et des points de conduite qui mènent du nom du plat à ses catégories, comme sur un menu de restaurant. C'est le motif propre à l'application.
2. **Chaleureux et sobre.** Fond papier, encre brune, une seule couleur de marque (terre cuite). Les titres sont en serif, le reste dans la police du système. Pas de dégradés, pas d'illustrations, des ombres rares et teintées de brun.
3. **Le téléphone d'abord, d'une main.** Navigation en bas de l'écran, cibles d'au moins 44 px, rien d'essentiel au survol. Le desktop réorganise le même contenu, il n'en ajoute pas.
4. **Aujourd'hui saute aux yeux.** Le jour courant est le seul bloc teinté de l'écran.
5. **Un créneau sans repas est un état normal.** Il se dit sobrement (« Rien de prévu »), sans pointillés ni appel à l'action. L'interface ne compte pas les créneaux vides et ne suggère jamais qu'il manque quelque chose ; ajouter un plat reste possible, en retrait.
6. **Le hors-ligne est une situation normale.** En magasin, le réseau manque souvent : l'interface le dit calmement (ambre, jamais rouge) et précise ce que deviennent les modifications. Le rouge est réservé aux vraies erreurs.
7. **La couleur ne porte jamais seule une information.** Catégories et états ont toujours une icône et un libellé.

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
| `--success` / `-soft` | `#3d6b35` / `#e4eddb` | `#a3c795` / `#24321e` | Confirmation |
| `--warning` / `-soft` | `#8a5300` / `#fbebc6` | `#e8b95b` / `#3a2d10` | Hors ligne, en attente d'envoi |
| `--destructive` / `-soft` | `#b42318` / `#fce4df` | `#ef8377` / `#3d1f1a` | Erreur, suppression |

Chaque couleur d'état existe en trois rôles : la teinte forte (`--warning`), utilisable en texte ou en icône sur un fond clair comme en aplat ; son texte (`--warning-foreground`) ; et un fond doux (`--warning-soft`) pour les bandeaux, sur lequel on écrit en `--foreground` avec le titre dans la teinte forte.

**Étiquettes de catégorie.** Six teintes, chacune avec son fond et son texte : `--tag-sage`, `--tag-sand`, `--tag-clay`, `--tag-sky`, `--tag-plum`, `--tag-honey` (+ `-foreground`). Affectation proposée :

| Catégorie | Teinte | Icône Lucide |
| --- | --- | --- |
| Rapide | `honey` | `Zap` |
| Normal | `sand` | `Clock` |
| Long | `clay` | `Hourglass` |
| Froid | `sky` | `Snowflake` |
| Végé (exemple de catégorie libre) | `sage` | `Leaf` |
| — disponible | `plum` | — |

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
| `input` / `background` (contour, seuil 3) | 3,3 | 3,7 |
| `input` / `card` (contour, seuil 3) | 3,6 | 3,4 |

`--border` et `--today-border` sont décoratifs : ils ne portent aucune information à eux seuls (le jour courant a aussi une pastille « Aujourd'hui »).

### Typographie

| Rôle | Police | Taille / interligne | Graisse | Classes Tailwind |
| --- | --- | --- | --- | --- |
| Titre de page, desktop | display | 30 / 36 | 600 | `font-display text-3xl font-semibold tracking-tight` |
| Titre de page, mobile | display | 26 / 32 | 600 | `font-display text-[1.625rem]/8 font-semibold tracking-tight` |
| Jour courant, mobile | display | 24 / 32 | 600 | `font-display text-2xl font-semibold` |
| Jour | display | 20 / 28 | 600 | `font-display text-xl font-semibold` |
| Nom de plat | sans | 16 / 24 | 500 | `text-base font-medium` |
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

- Deux ombres seulement, teintées de brun : `--elevation-sm` (table desktop) et `--elevation-md` (jour courant sur mobile). Le reste se distingue par les fonds et les filets.
- Transitions courtes : `--motion-fast` (120 ms) pour les survols, `--motion-base` (200 ms) pour les changements d'état, courbe `--motion-ease`.
- `prefers-reduced-motion` : plus de transition ni de défilement animé ; l'icône de synchro tourne très lentement au lieu de s'arrêter, pour rester lisible comme « en cours ».

### Icônes

[Lucide](https://lucide.dev), la bibliothèque de shadcn/ui, en trait de 2 px. Les classes des maquettes reprennent les noms Lucide (`.icon-cooking-pot` → `CookingPot`).

| Usage | Icône |
| --- | --- |
| Semaine, Plats, Courses, Historique | `CalendarDays`, `CookingPot`, `ShoppingBasket`, `History` |
| Ajouter | `Plus` |
| À jour, synchro, hors ligne, erreur | `CloudCheck`, `RefreshCw`, `CloudOff`, `TriangleAlert` |
| Modification en attente d'envoi | `CloudUpload` |
| Marque (provisoire) | `Soup` |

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

### Correspondance avec shadcn/ui

| Maquette | Composant |
| --- | --- |
| `.btn--primary`, `--outline`, `--ghost` | `Button` variantes `default`, `outline`, `ghost`, hauteur 44 px (`h-11`) |
| `.iconbtn` | `Button` `size="icon"` en 44 × 44, dessin de 32 px |
| `.tag` | `Badge` avec une variante par teinte |
| `.banner` | `Alert` avec variantes `warning` et `destructive` |
| `.day` (mobile) | `Card` |
| `.tabbar`, `.sidebar` | Composants propres à l'application |

## États

L'état de synchronisation est toujours visible au même endroit : en haut à droite sur mobile, en pied de barre latérale sur desktop.

| État | Indicateur | Bandeau | Plats |
| --- | --- | --- | --- |
| **À jour** | Nuage coché, discret | Aucun | — |
| **Synchro en cours** | Flèches qui tournent | Aucun : rien ne bouge dans la page | — |
| **Hors ligne** | Nuage barré, ambre | « Hors ligne. Vos 2 modifications sont enregistrées sur cet appareil et partiront au retour du réseau. » | Petite flèche ambre sur les plats modifiés |
| **Erreur** | Triangle, rouge | « Synchronisation impossible. Vos 2 modifications restent enregistrées sur cet appareil. » + bouton **Réessayer** | Petite flèche ambre sur les plats modifiés |

Règles :

- Hors ligne, tout reste modifiable. Rien n'est grisé.
- Un bandeau dit toujours ce qu'il advient des modifications de l'utilisateur.
- Le bandeau hors ligne a `role="status"`, celui d'erreur `role="alert"`. Le changement d'état de l'indicateur doit être annoncé par une région `aria-live="polite"`.
- Les quatre indicateurs ont des formes différentes : l'état se lit sans la couleur.

## Accessibilité

- Contrastes AA sur tous les couples utilisés (tableau ci-dessus), dans les deux thèmes.
- Toutes les cibles interactives de l'interface font au moins 44 × 44 px, aux deux largeurs (mesuré sur la maquette). Seul l'outil « Maquette », qui n'est pas dans l'interface, est plus petit.
- Focus clavier visible : anneau de 2 px `--ring`, décalé de 2 px.
- Structure : `h1` page, `h2` jour, `h3` créneau. Sur desktop, l'intitulé du créneau reste dans le DOM (masqué visuellement) pour les lecteurs d'écran.
- Chaque bouton « + » a un libellé complet (« Ajouter un plat au dîner de mardi »).
- Les points du ruban sont décoratifs ; chaque pastille porte un texte pour lecteur d'écran (« dîner prévu », « aucun repas prévu »).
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

## Partis pris à valider

1. **Identité** : papier chaud et terre cuite, titres en serif (Fraunces), thème sombre brun plutôt que gris.
2. **Points de conduite** entre le nom du plat et ses catégories.
3. **Desktop en table** (un jour par ligne, un créneau par colonne) plutôt qu'un calendrier à sept colonnes : les noms de plats ont la place de tenir sur une ligne, et l'ordre de lecture est le même que sur mobile.
4. **Ruban de semaine** collant sur mobile, avec deux points par jour (déjeuner, dîner).
5. **Catégories en étiquettes colorées avec icône**, et l'affectation des teintes proposée plus haut.
6. **Hors ligne en ambre, sans rien bloquer** ; aucun message pendant une synchro normale.
7. **Créneau sans repas** : la mention « Rien de prévu » et un « + » en retrait, identiques sur mobile et desktop ; les deux créneaux restent toujours affichés, même pour un jour sans repas.
8. **Raccourci « Liste de courses »** dans l'en-tête desktop et compteur d'articles sur l'onglet Courses.
9. **« Demain »** indiqué à côté du deuxième jour.

## Questions ouvertes

1. **Catégories** : liste fixe ou libre ? Une seule ou plusieurs par plat ? « Rapide / Normal / Long » semblent s'exclure, « Froid » se cumule. « Végé » est une invention de la maquette pour montrer un plat à deux étiquettes.
2. **Au-delà de sept jours** : peut-on préparer la semaine suivante (pour les courses du week-end) ? Et revoir hier sans passer par l'Historique ?
3. **Convives et portions** : le nombre de personnes par repas influe-t-il sur les quantités de la liste de courses ?
4. **Liste de courses** : quels jours couvre-t-elle, et que compte la pastille (articles restants à acheter ?) ?
5. **Nom de l'application** : « Menus & courses » est provisoire. « Courses » seul se confondrait avec l'onglet du même nom.
6. **Compte et réglages** sur mobile : la maquette les place derrière l'avatar, en haut à droite. Faut-il montrer qui des deux a modifié un repas ?
7. **Conflits de synchronisation** : si les deux comptes modifient le même repas hors ligne, quelle règle, et faut-il le signaler ?
8. **Ordre des plats** dans un repas (entrée, plat, dessert) : libre, réordonnable ?
9. **Thème** : suit-il le système, ou faut-il un réglage manuel ?

## Ce qui a été vérifié

- Rendu dans Chromium à 375 px et 1280 px, thèmes clair et sombre, quatre états de synchronisation, les quatre cas de jour (deux repas, déjeuner seul, dîner seul, aucun).
- Ouverture directe en `file://` dans Chrome, sans serveur : styles, variantes par URL et planche fonctionnent.
- Aucun débordement horizontal à 375 px. Cibles interactives mesurées par script.
- Contrastes calculés sur les valeurs des tokens.
- Bloc `@theme` compilé avec Tailwind 4.3.

Non vérifié : Safari et Firefox, appareils réels, lecteurs d'écran, rendu avec la police Fraunces (non embarquée dans les maquettes).
