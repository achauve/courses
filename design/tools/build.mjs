/*
 * Générateur des maquettes statiques de design/mockups/.
 *
 *   node design/tools/build.mjs
 *
 * Les fichiers générés sont versionnés : ouvrir une maquette ne demande ni ce
 * script, ni build, ni réseau. Il sert seulement à garder le même jeu de
 * données et la même coque (navigation, en-tête, états) d'une page à l'autre.
 * Aucune dépendance : Node seul. Écrits à la main, et donc non générés :
 * tokens.css, mockup.css, maquette.js.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { buildFondations } from "./fondations.mjs";
import { buildIconsCss } from "./icons.mjs";

const OUT = fileURLToPath(new URL("../mockups/", import.meta.url));
const write = (name, content) => {
  writeFileSync(OUT + name, content);
  console.log(`écrit  design/mockups/${name}`);
};

/* ------------------------------------------------------------------ Données */

// Catégories : les deux du jeu de départ (Rapide, Froid), puis trois créées par le foyer.
// « Au four » et « Mijoté » sont celles des données de démonstration de l'application ;
// « Végé » prend la teinte que l'application donne d'elle-même à une cinquième catégorie
// (la moins utilisée, la première de la palette à égalité : sable).
const CATS = {
  rapide: { hue: "honey", icon: "zap", label: "Rapide" },
  froid: { hue: "sky", icon: "snowflake", label: "Froid" },
  four: { hue: "sage", icon: "flame", label: "Au four" },
  mijote: { hue: "plum", icon: "soup", label: "Mijoté" },
  vege: { hue: "sand", icon: "leaf", label: "Végé" },
};
const HUES = [
  ["sage", "Sauge"],
  ["sand", "Sable"],
  ["clay", "Argile"],
  ["sky", "Ciel"],
  ["plum", "Prune"],
  ["honey", "Miel"],
];
const PICTO_LABELS = {
  zap: "Éclair",
  clock: "Horloge",
  hourglass: "Sablier",
  snowflake: "Flocon",
  leaf: "Feuille",
  flame: "Flamme",
  star: "Étoile",
  users: "Invités",
  soup: "Bol",
};
const PICTOS = ["zap", "clock", "hourglass", "snowflake", "leaf", "flame", "star", "users", "soup"];

// Magasins du foyer. Chaque ingrédient peut porter un magasin par défaut (décision client).
const STORES = {
  marche: "Marché",
  supermarche: "Supermarché",
  boucherie: "Boucherie",
  bio: "Magasin bio",
};

// Magasin habituel de chaque ingrédient d'exemple ; un libellé absent est « sans magasin ».
const STORE_LABELS = {
  marche: ["Carottes", "Oignons", "Champignons de Paris", "Bouquet garni", "Échalotes", "Thym", "Pommes de terre", "Ail", "Huîtres", "Citron", "Persil", "Salade", "Potimarron"],
  supermarche: ["Lardons", "Vin rouge", "Farine", "Beurre", "Marrons", "Bouillon de volaille", "Pain de mie", "Jambon blanc", "Emmental râpé", "Lait", "Crème fraîche", "Beurre demi-sel", "Pâtes", "Pesto", "Parmesan", "Pâte brisée", "Moutarde", "Vinaigre de vin", "Vinaigrette"],
  boucherie: ["Bœuf à braiser", "Chapon", "Poulet fermier"],
  bio: ["Œufs", "Pignons", "Lentilles vertes", "Bouillon de légumes"],
};
const STORE_OF = Object.fromEntries(Object.entries(STORE_LABELS).flatMap(([store, labels]) => labels.map((label) => [label, store])));
// Magasin de chaque ingrédient d'un plat, dans l'ordre des ingrédients (null : sans magasin).
const storesOf = (dish) => dish.stores ?? dish.ingredients.map((label) => dish.storeOverrides?.[label] ?? STORE_OF[label] ?? null);

// Nombre d'articles restant à acheter (pastille de l'onglet Courses) et de conflits à trier.
// Le premier est vérifié contre la liste de courses calculée plus bas.
const SHOP_LEFT = 23;
const CONFLICT_COUNT = 3;

// Mention de conflit, au format proposé par l'ADR 0001 (§ 6.2).
const CONFLICT = "Alex, 18/12 à 19:42";

// Les plats du foyer, par ordre alphabétique. Ingrédients en texte libre.
const DISHES = [
  { name: "Bœuf bourguignon", cats: ["mijote"], ingredients: ["Bœuf à braiser", "Lardons", "Carottes", "Oignons", "Champignons de Paris", "Vin rouge", "Bouquet garni", "Farine", "Beurre"] },
  { name: "Bûche glacée", cats: ["froid"], ingredients: ["Bûche glacée (à commander)"] },
  { name: "Chapon rôti aux marrons", cats: ["four"], ingredients: ["Chapon", "Marrons", "Beurre", "Échalotes", "Bouillon de volaille", "Thym"] },
  { name: "Croque-monsieur", cats: ["rapide"], ingredients: ["Pain de mie", "Jambon blanc", "Emmental râpé", "Beurre", "Lait", "Farine"] },
  // Seul plat dont la maquette montre les magasins, ligne par ligne (null : sans magasin).
  { name: "Gratin dauphinois", cats: ["four", "vege"], ingredients: ["Pommes de terre", "Crème fraîche", "Lait", "Ail", "Noix de muscade", "Beurre"], stores: ["marche", "supermarche", "supermarche", "marche", null, "supermarche"] },
  // Doublon né d'un conflit : le nom choisi par l'autre personne, fiche seule (ADR 0001, § 6.2).
  { name: "Gratin dauphinois de mamie", cats: [], ingredients: [], conflict: CONFLICT },
  { name: "Huîtres", cats: ["froid"], ingredients: ["Huîtres", "Citron", "Pain de seigle", "Beurre demi-sel"] },
  { name: "Omelette aux champignons", cats: ["rapide"], ingredients: ["Œufs", "Champignons de Paris", "Beurre", "Persil"] },
  { name: "Pâtes au pesto", cats: ["rapide", "vege"], ingredients: ["Pâtes", "Pesto", "Parmesan", "Pignons"] },
  { name: "Poulet rôti", cats: ["four"], ingredients: ["Poulet fermier", "Citron", "Thym", "Ail", "Beurre"] },
  { name: "Quiche lorraine", cats: ["four"], ingredients: ["Pâte brisée", "Lardons", "Œufs", "Crème fraîche", "Lait", "Noix de muscade"] },
  // Mêmes carottes que le bœuf bourguignon, mais prises au magasin bio : deux lignes dans la liste de courses.
  { name: "Salade de lentilles", cats: ["froid", "vege"], ingredients: ["Lentilles vertes", "Échalotes", "Carottes", "Moutarde", "Vinaigre de vin", "Persil"], storeOverrides: { Carottes: "bio" } },
  { name: "Salade verte", cats: ["froid"], ingredients: ["Salade", "Vinaigrette"] },
  { name: "Soupe de potimarron", cats: ["mijote", "vege"], ingredients: ["Potimarron", "Oignons", "Crème fraîche", "Bouillon de légumes"] },
  { name: "Tarte aux pommes", cats: ["four"], ingredients: [], pending: true },
];
const dishNamed = (name) => DISHES.find((d) => d.name === name);
// Type de plat (ticket #93) et lien de recette (ticket #92) : montrés dans le mode Tableau
// seulement (ticket #102), les autres maquettes seront mises à niveau dans un autre ticket.
// Un plat sans type indiqué ici est un « Plat », le type par défaut. Liens fictifs (.example).
const COURSES = { entree: "Entrée", plat: "Plat", dessert: "Dessert" };
const COURSE_OF = { "Bûche glacée": "dessert", "Huîtres": "entree", "Salade de lentilles": "entree", "Soupe de potimarron": "entree", "Tarte aux pommes": "dessert" };
const courseOf = (d) => COURSE_OF[d.name] ?? "plat";
const RECIPE_OF = {
  "Bœuf bourguignon": "https://cuisine.example/boeuf-bourguignon",
  "Chapon rôti aux marrons": "https://carnet.example/chapon-marrons",
  "Gratin dauphinois": "https://cuisine.example/gratin-dauphinois",
  "Quiche lorraine": "https://recettes.example/quiche",
  "Soupe de potimarron": "https://carnet.example/potimarron",
  "Tarte aux pommes": "https://recettes.example/tarte-pommes",
};
const GRATIN = dishNamed("Gratin dauphinois");
const GRATIN_COPY = dishNamed("Gratin dauphinois de mamie");
// Exemple de recherche filtrée : « po » dans la catégorie Au four.
const FILTERED = DISHES.filter((d) => d.cats.includes("four") && d.name.toLowerCase().includes("po"));

// Deux créneaux fixes, chacun facultatif (décision client).
const SLOTS = [
  ["dejeuner", "Déjeuner", "au déjeuner"],
  ["diner", "Dîner", "au dîner"],
];
const D = (name, pending) => ({ name, tags: dishNamed(name).cats, pending });
// Texte libre noté dans un repas, sans plat : ni catégories, ni ingrédients, ni fiche (ticket #52).
const F = (text) => ({ free: text });
const DAYS = [
  { id: "sam-19", dow: "sam.", name: "Samedi", num: 19, de: "de samedi", today: true, meals: {
    dejeuner: [D("Croque-monsieur"), D("Salade verte", true)],
    diner: [D("Bœuf bourguignon")] } },
  { id: "dim-20", dow: "dim.", name: "Dimanche", num: 20, de: "de dimanche", tomorrow: true, meals: {
    dejeuner: [D("Poulet rôti"), D("Gratin dauphinois")],
    diner: [D("Soupe de potimarron"), F("Restes du bourguignon")] } },
  { id: "lun-21", dow: "lun.", name: "Lundi", num: 21, de: "de lundi", meals: {
    dejeuner: [D("Salade de lentilles")] } },
  { id: "mar-22", dow: "mar.", name: "Mardi", num: 22, de: "de mardi", meals: {
    diner: [D("Pâtes au pesto", true)] } },
  { id: "mer-23", dow: "mer.", name: "Mercredi", num: 23, de: "de mercredi", meals: {
    dejeuner: [D("Quiche lorraine"), D("Salade verte")],
    diner: [D("Omelette aux champignons")] } },
  { id: "jeu-24", dow: "jeu.", name: "Jeudi", num: 24, de: "de jeudi", meals: {
    dejeuner: [F("Chez les parents")],
    diner: [D("Huîtres"), D("Chapon rôti aux marrons"), D("Bûche glacée")] }, notes: { diner: "6 personnes, invités" } },
  // Une note peut précéder le menu : le créneau reste « Rien de prévu » (ticket #177).
  { id: "ven-25", dow: "ven.", name: "Vendredi", num: 25, de: "de vendredi", meals: {}, notes: { dejeuner: "8 personnes, menu à décider" } },
];
const NOTE_MAX = 120;
const LONG_NOTE = "Alex rentre tard : garder une part au chaud. Sortir le gratin du congélateur samedi soir, sans oublier la crème.";
const dayById = (id) => DAYS.find((d) => d.id === id);
// Une semaine où une note change ; text vide : la note est retirée.
const withNote = (id, slot, text) => DAYS.map((d) => (d.id === id ? { ...d, notes: { ...d.notes, [slot]: text } } : d));
// Déplacer, c'est toujours échanger le contenu de deux créneaux, l'un pouvant être vide.
const swapped = ([dayA, slotA], [dayB, slotB]) => {
  const content = (id, slot) => [dayById(id).meals[slot], dayById(id).notes?.[slot]];
  const put = (d, slot, [dishes, note]) => ({ ...d, meals: { ...d.meals, [slot]: dishes }, notes: { ...d.notes, [slot]: note } });
  return DAYS.map((d) => {
    let day = d;
    if (d.id === dayA) day = put(day, slotA, content(dayB, slotB));
    if (d.id === dayB) day = put(day, slotB, content(dayA, slotA));
    return day;
  });
};

/* ------------------------------------------------------------------ Briques */

const icon = (name, extra = "") => `<span class="icon icon-${name}${extra}" aria-hidden="true"></span>`;
const tag = (key) => {
  const c = CATS[key];
  return `<span class="tag tag--${c.hue}">${icon(c.icon)}${c.label}</span>`;
};
const only = (vues) => (vues ? ` data-vue-only="${vues}"` : "");
const indent = (text, spaces) => text.replace(/^(?=.)/gm, " ".repeat(spaces));
const plural = (n, one, many, none) => (n === 0 ? none : `${n} ${n === 1 ? one : many}`);
const ingredientCount = (d) => plural(d.ingredients.length, "ingrédient", "ingrédients", "Aucun ingrédient");
const pendingMark = `<span class="pending" data-show="en-attente">${icon("cloud-upload")}<span class="sr-only"> (en attente d'envoi)</span></span>`;
const conflictFlag = (mention) => `<span class="flag">${icon("copy")}Conflit · ${mention}</span>`;

/* -------------------------------------------------------------------- Coque */

const NAV = [
  ["semaine", "Menus", "calendar-days", "semaine.html"],
  ["plats", "Plats", "cooking-pot", "plats.html"],
  ["courses", "Courses", "shopping-basket", "courses.html"],
  ["historique", "Historique", "history", "historique.html"],
];
const current = (key, page) => (key === page ? ' aria-current="page"' : "");
// counts : [écrans, nombre] — la pastille peut changer d'un écran à l'autre d'une même maquette.
const DEFAULT_COUNTS = [[null, SHOP_LEFT]];
const countBadge = (counts) => counts.map(([vues, n]) => `<span class="count" aria-label="${n} articles à acheter"${only(vues)}>${n}</span>`).join("");
const conflictLabel = (n) => `${plural(n, "conflit", "conflits")} à trier`;

// conflicts : [écrans, nombre] — le compteur « conflits à trier » mène à conflits.html.
const sidebar = (page, conflicts, counts) => `      <!-- Navigation principale — desktop -->
      <aside class="sidebar">
        <a class="brand" href="semaine.html">
          <span class="brand__mark">${icon("soup")}</span>
          <span class="brand__name">Menus &amp; courses</span>
        </a>
        <nav class="sidenav" aria-label="Navigation principale">
${NAV.map(([key, label, i, href]) => `          <a class="sidenav__item" href="${href}"${current(key, page)}>${icon(i)}${label}${key === "courses" ? countBadge(counts) : ""}</a>`).join("\n")}
        </nav>
        <div class="sidebar__foot">${conflicts.map(([vues, n]) => `
          <a class="syncrow syncrow--warning" href="conflits.html"${current("conflits", page)}${only(vues)}>${icon("copy")}<span><strong>${conflictLabel(n)}</strong>Rien n'a été écrasé</span></a>`).join("")}
          <button class="syncrow" type="button" data-show="a-jour">${icon("cloud-check")}<span><strong>À jour</strong>Synchronisé à 12:04</span></button>
          <button class="syncrow" type="button" data-show="synchro">${icon("refresh-cw", " spin")}<span><strong>Synchronisation…</strong>2 modifications</span></button>
          <button class="syncrow syncrow--warning" type="button" data-show="hors-ligne">${icon("cloud-off")}<span><strong>Hors ligne</strong>2 modifications en attente</span></button>
          <button class="syncrow syncrow--error" type="button" data-show="erreur">${icon("triangle-alert")}<span><strong>Synchronisation impossible</strong>Voir le détail</span></button>
          <a class="syncrow syncrow--warning" href="connexion.html?vue=session" data-show="reconnexion">${icon("key-round")}<span><strong>Reconnexion requise</strong>2 modifications en attente</span></a>
          <a class="account" href="compte.html"${current("compte", page)}><span class="avatar" aria-hidden="true">C</span>Camille</a>
        </div>
      </aside>`;

// banners : false quand l'écran dit lui-même ce qui manque sans réseau (appareils connectés).
const topbar = ({ title, sub, back = "", actions = "", actionsComment, conflicts = [], banners = true }) => `        <header class="topbar">
          <div>${back}
            <h1 class="page-title">${title}</h1>
            <p class="page-sub">
${sub.map((s) => `              ${s}`).join("\n")}
            </p>
          </div>
          <!-- Mobile : état de synchronisation + compte -->
          <div class="topbar__tools">${conflicts.map(([vues, n]) => `
            <a class="iconbtn iconbtn--warning iconbtn--count" href="conflits.html" aria-label="${conflictLabel(n)}"${only(vues)}>${icon("copy")}<span class="count" aria-hidden="true">${n}</span></a>`).join("")}
            <button class="iconbtn" type="button" data-show="a-jour" aria-label="Synchronisation : à jour">${icon("cloud-check")}</button>
            <button class="iconbtn" type="button" data-show="synchro" aria-label="Synchronisation en cours">${icon("refresh-cw", " spin")}</button>
            <button class="iconbtn iconbtn--warning" type="button" data-show="hors-ligne" aria-label="Hors ligne, 2 modifications en attente">${icon("cloud-off")}</button>
            <button class="iconbtn iconbtn--error" type="button" data-show="erreur" aria-label="Synchronisation impossible">${icon("triangle-alert")}</button>
            <a class="iconbtn iconbtn--warning" href="connexion.html?vue=session" data-show="reconnexion" aria-label="Reconnexion requise, 2 modifications en attente">${icon("key-round")}</a>
            <a class="iconbtn" href="compte.html" aria-label="Compte de Camille"><span class="avatar" aria-hidden="true">C</span></a>
          </div>
          <!-- Desktop : ${actionsComment} -->
          <div class="topbar__actions">
${actions}
          </div>
        </header>${banners ? syncBanners : ""}`;

const syncBanners = `

        <!-- États : hors ligne / erreur / reconnexion requise (rien en nominal ni pendant une synchro) -->
        <div class="banner banner--warning" data-show="hors-ligne" role="status">
          ${icon("cloud-off")}
          <div class="banner__body">
            <p><span class="banner__title">Hors ligne.</span> Vos 2 modifications sont enregistrées sur cet appareil et partiront au retour du réseau.</p>
          </div>
        </div>
        <div class="banner banner--error" data-show="erreur" role="alert">
          ${icon("triangle-alert")}
          <div class="banner__body">
            <p><span class="banner__title">Synchronisation impossible.</span> Vos 2 modifications restent enregistrées sur cet appareil.</p>
            <button class="btn btn--danger" type="button">Réessayer</button>
          </div>
        </div>
        <div class="banner banner--warning" data-show="reconnexion" role="status">
          ${icon("key-round")}
          <div class="banner__body">
            <p><span class="banner__title">Reconnexion requise.</span> Votre session a expiré. Vos 2 modifications restent enregistrées sur cet appareil et partiront dès que vous serez reconnecté.</p>
            <a class="btn btn--outline" href="connexion.html?vue=session">Se reconnecter</a>
          </div>
        </div>`;

const tabbar = (page, counts) => `      <!-- Navigation principale — mobile -->
      <nav class="tabbar" aria-label="Navigation principale">
${NAV.map(([key, label, i, href]) => `        <a class="tab" href="${href}"${current(key, page)}><span class="tab__icon">${icon(i)}${key === "courses" ? countBadge(counts) : ""}</span>${label}</a>`).join("\n")}
      </nav>`;

// behind : la page sert de fond à un panneau ou à une boîte de dialogue (true : toujours ;
// liste de vues : seulement dans ces vues, maquette.js pose alors inert et aria-hidden).
const shell = ({ page, behind = false, fab = false, conflicts = [], counts = DEFAULT_COUNTS, main }) => `    <div class="app"${behind === true ? ' aria-hidden="true" inert' : ""}${typeof behind === "string" ? ` data-inert-vues="${behind}"` : ""}>
${sidebar(page, conflicts, counts)}

      <div class="main${fab ? " main--fab" : ""}">
${main}
      </div>

${tabbar(page, counts)}
    </div>`;

const htmlPage = ({ title, comment, etat = true, vues, body }) => {
  // Une règle par combinaison de vues rencontrée dans la page.
  const sets = [...new Set([...body.matchAll(/data-vue-only="([^"]+)"/g)].map((m) => m[1]))];
  const rules = sets
    .map((set) => `html${set.split(" ").map((v) => `:not([data-vue="${v}"])`).join("")} [data-vue-only="${set}"]`)
    .join(",\n      ");
  const attrs = [
    etat ? ' data-etat="a-jour"' : "",
    vues ? ` data-vue="${vues[0][0]}" data-vues="${vues.map(([k, l]) => `${k}:${l}`).join("|")}"` : "",
  ].join("");
  return `<!doctype html>
<html lang="fr"${attrs}>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>${title} — maquette</title>
    <!--
${indent(comment.trim(), 6)}

      Fichier généré par design/tools/build.mjs : ne pas le modifier à la main.
      maquette.js n'est qu'un outil de revue (thème, état, écran) ; il ne fait
      pas partie de l'interface. Variantes par URL, voir index.html.
    -->
    <script src="maquette.js"></script>
    <link rel="stylesheet" href="tokens.css">
    <link rel="stylesheet" href="icons.css">
    <link rel="stylesheet" href="mockup.css">${rules ? `
    <style>
      /* Écrans de la maquette : un élément marqué data-vue-only ne s'affiche que dans ses vues. */
      ${rules} {
        display: none !important;
      }
    </style>` : ""}
  </head>
  <body>
${body}
  </body>
</html>
`;
};

/* ------------------------------------------------------------- Vue semaine */

const freeMenu = (d, label, vues) => `
                <div class="menu" role="menu" aria-label="${d.free}"${only(vues)}>
                  <button class="menu__item" type="button" role="menuitem">${icon("pencil")}Modifier le texte</button>
                  <button class="menu__item" type="button" role="menuitem">${icon("x")}Retirer du ${label.toLowerCase()}</button>
                </div>`;
// Une ligne de texte libre : pas de lien vers une fiche, un menu à la place.
const weekFree = (d, label, menuVues) => `              <li class="dishes__free"${menuVues ? only(AJOUT_VUES.filter((v) => v !== "texte-retire").join(" ")) : ""}>
                <button class="dish dish--free" type="button" aria-haspopup="menu">
                  <span class="dish__name">${icon("sticky-note")}<span>${d.free}<span class="sr-only"> (texte libre, sans plat)</span></span></span>
                </button>${menuVues ? freeMenu(d, label, menuVues) : ""}
              </li>`;
const weekDish = (d, vues) => `              <li${only(vues)}>
                <a class="dish" href="#">
                  <span class="dish__name">${d.name}${d.pending ? pendingMark : ""}</span>
                  <span class="dish__tags">${d.tags.map(tag).join("")}</span>
                </a>
              </li>`;
// Note d'un repas (ticket #177) : une seule par créneau, sous les plats ; un appui ouvre la note.
const mealNote = (text, label, day) => `
            <button class="mealnote" type="button" aria-haspopup="dialog" aria-label="Note du ${label.toLowerCase()} ${day.de} : ${text}. Modifier">${icon("message-square-text")}<span>${text}</span></button>`;
const mealMenu = (label, day, { note, dishes, vues }) => `
                <div class="menu mealmenu" role="menu" aria-label="${label} ${day.de}"${only(vues)}>
                  <button class="menu__item" type="button" role="menuitem">${icon("message-square-text")}${note ? "Modifier la note" : "Ajouter une note"}</button>${dishes || note ? `
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-right-left")}Déplacer ${dishes ? "le repas" : "la note"}</button>` : ""}
                </div>`;
/*
 * ctx : ce qui change d'un écran à l'autre d'une même maquette.
 *   removed  plat retiré ou menu d'un texte libre (ajout-plat.html)
 *   menu     { day, slot, vues } : menu « … » ouvert sur ce repas
 *   drag     { from, to } : repas en cours de glissement (ordinateur)
 */
const weekMeal = (day, [slot, label, au], { removed, menu, drag } = {}) => {
  const dishes = day.meals[slot] ?? [];
  const note = day.notes?.[slot];
  const is = (target) => target && target[0] === day.id && target[1] === slot;
  const open = menu && is([menu.day, menu.slot]);
  const classes = ["meal", dishes.length ? "" : "meal--empty", open ? "meal--open" : "", is(drag?.from) ? "meal--source" : "", is(drag?.to) ? "meal--target" : ""].filter(Boolean).join(" ");
  return `          <section class="${classes}">
            <div class="meal__head">
              <h3 class="meal__label">${label}</h3>${dishes.length ? "" : `
              <span class="meal__none">Rien de prévu</span>`}
              <span class="meal__actions">
                <button class="iconbtn iconbtn--quiet" type="button" aria-haspopup="menu" aria-label="${label} ${day.de} : note, déplacer">${icon("ellipsis")}</button>
                <button class="iconbtn ${dishes.length ? "iconbtn--add" : "iconbtn--quiet"}" type="button" aria-label="Ajouter un plat ${au} ${day.de}">${icon("plus")}</button>${open ? mealMenu(label, day, { note, dishes: dishes.length, vues: menu.vues }) : ""}
              </span>
            </div>${dishes.length ? `
            <ul class="dishes">
${dishes.map((d) => (d.free ? weekFree(d, label, removed && removed.menu === d.free ? removed.menuVues : "") : weekDish(d, removed && removed.day === day.id && removed.name === d.name ? removed.vues : ""))).join("\n")}
            </ul>` : ""}${note ? mealNote(note, label, day) : ""}${is(drag?.to) ? `
            <div class="dropcue" aria-hidden="true"><span class="dropcue__text">${icon("arrow-right-left")}Échanger</span></div>
            <div class="dragcard" aria-hidden="true">${dragged(drag.from)}</div>` : ""}
          </section>`;
};
const dragged = ([id, slot]) => {
  const day = dayById(id);
  return `<strong>${day.meals[slot].map((d) => d.free ?? d.name).join(", ")}</strong>${day.notes?.[slot] ? `<span>${icon("message-square-text")}${day.notes[slot]}</span>` : ""}`;
};
const weekDay = (d, ctx, suffix) => `        <section class="day${d.today ? " day--today" : ""}" id="${d.id}${suffix}" aria-labelledby="${d.id}${suffix}-titre">
          <header class="day__head">
            <h2 class="day__name" id="${d.id}${suffix}-titre">${d.name} <span class="day__date">${d.num} décembre</span></h2>${d.today ? '\n            <span class="badge badge--today">Aujourd’hui</span>' : ""}${d.tomorrow ? '\n            <span class="badge badge--quiet">Demain</span>' : ""}
          </header>
          <div class="day__meals">
${SLOTS.map((s) => weekMeal(d, s, ctx)).join("\n")}
          </div>
        </section>`;
const plannedSlots = (d) => SLOTS.filter(([s]) => (d.meals[s] ?? []).length);
const pillText = (d) => {
  const p = plannedSlots(d).map(([, l]) => l.toLowerCase());
  if (p.length === 2) return "déjeuner et dîner prévus";
  return p.length === 1 ? `${p[0]} prévu` : "aucun repas prévu";
};
const pill = (d, suffix) => `        <a class="daypill${d.today ? " daypill--today" : ""}" href="#${d.id}${suffix}"${d.today ? ' aria-current="date"' : ""}>
          <span class="daypill__dow">${d.dow}</span>
          <span class="daypill__num">${d.num}</span>
          <span class="daypill__dots" aria-hidden="true">${SLOTS.map(([s]) => `<i class="dot${(d.meals[s] ?? []).length ? " dot--on" : ""}"></i>`).join("")}</span>
          <span class="sr-only">${d.today ? "aujourd’hui, " : ""}${pillText(d)}</span>
        </a>`;
const plannedTotal = DAYS.reduce((sum, d) => sum + plannedSlots(d).length, 0);

// weeks : une semaine par état montré, { vues, suffix, days, …ctx } ; suffix rend ses ancres uniques.
// removed : { day, name, vues } — plat masqué hors de ces vues (écran « plat retiré »).
const weekBody = ({ vues, suffix = "", days = DAYS, ...ctx }) => `        <!-- Ruban de semaine — mobile : repère + raccourci vers un jour ; point plein = repas prévu -->
        <nav class="daystrip" aria-label="Jours de la semaine"${only(vues)}>
${days.map((d) => pill(d, suffix)).join("\n")}
        </nav>

        <main class="week"${only(vues)}>
          <!-- En-têtes de colonnes — desktop -->
          <div class="week__cols" aria-hidden="true">
            <span class="week__col"></span>
${SLOTS.map(([, l]) => `            <span class="week__col">${l}</span>`).join("\n")}
          </div>

${indent(days.map((d) => weekDay(d, ctx, suffix)).join("\n\n"), 2)}
        </main>`;
const weekMain = (weeks) => `${topbar({
  title: "Cette semaine",
  sub: ["<span>Du sam. 19 au ven. 25 décembre</span>", `<span>${plannedTotal} repas prévus</span>`],
  actionsComment: "raccourci vers la liste de courses",
  actions: `            <a class="btn btn--outline" href="courses.html">${icon("shopping-basket")}Liste de courses<span class="count" aria-label="${SHOP_LEFT} articles">${SHOP_LEFT}</span></a>`,
})}

${weeks.map(weekBody).join("\n\n")}`;

/* ---------------------------------------- Note et déplacement d'un repas (ticket #177) */

// Clavier du téléphone, dessiné : il montre la place qui reste à l'écran, il ne fait pas partie de l'interface.
const keyboard = (vues, enter) => `    <div class="kbd" aria-hidden="true"${only(vues)}>
${["azertyuiop", "qsdfghjklm", "wxcvbn’"].map((keys) => `      <div class="kbd__row">${[...keys].map((k) => `<span>${k}</span>`).join("")}</div>`).join("\n")}
      <div class="kbd__row"><span class="kbd__wide">123</span><span class="kbd__space">espace</span><span class="kbd__wide kbd__enter">${enter}</span></div>
    </div>`;

const noteSheet = ({ vues, id, title, sub, text, saved }) => `    <div class="scrim"${only(vues)}></div>
    <section class="sheet sheet--kbd" role="dialog" aria-modal="true" aria-labelledby="${id}-titre"${only(vues)}>
      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="${id}-titre">${title}</h2>
          <p class="sheet__sub">${sub}</p>
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer sans enregistrer">${icon("x")}</button>
      </header>
      <div class="sheet__body">
        <textarea class="input notefield is-focus" rows="3" maxlength="${NOTE_MAX}" aria-labelledby="${id}-titre" aria-describedby="${id}-aide" enterkeyhint="done">${text}</textarea>
        <p class="hint" id="${id}-aide">Visible dans Menus et dans l'historique, jamais dans la liste de courses.${text.length >= NOTE_MAX - 20 ? ` <span class="notefield__left">Encore ${NOTE_MAX - text.length} caractères.</span>` : ""}</p>
      </div>
      <footer class="sheet__foot">
        ${saved ? `<button class="btn btn--danger btn--start" type="button">Retirer la note</button>` : `<button class="btn btn--outline" type="button">Annuler</button>`}
        <button class="btn btn--primary" type="button">Enregistrer</button>
      </footer>
    </section>`;

// Le repas déplacé dans les exemples : ses trois plats et sa note, le jeudi soir.
const MOVED = ["jeu-24", "diner"];
const slotContent = (d, slot) => [...(d.meals[slot] ?? []).map((x) => x.free ?? x.name), ...((d.meals[slot] ?? []).length ? [] : [d.notes?.[slot]].filter(Boolean).map((text) => `Note : ${text}`))].join(", ");
const moveCell = (d, [slot, label]) => {
  const content = slotContent(d, slot);
  const name = `${label} ${d.de} ${d.num}`;
  if (d.id === MOVED[0] && slot === MOVED[1]) return `<button class="movecell movecell--here" type="button" disabled aria-label="${name} : le repas est ici"><span class="movecell__what">Le repas est ici</span></button>`;
  if (!content) return `<button class="movecell movecell--free" type="button" aria-label="${name}, libre : déplacer ici"><span class="movecell__what">Libre</span></button>`;
  return `<button class="movecell" type="button" aria-label="${name} : échanger avec ${content}"><span class="movecell__swap">${icon("arrow-right-left")}Échanger avec</span><span class="movecell__what">${content}</span></button>`;
};
const moveSheet = ({ vues }) => `    <div class="scrim"${only(vues)}></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="deplacer-titre" aria-describedby="deplacer-aide"${only(vues)}>
      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="deplacer-titre">Déplacer le dîner de jeudi</h2>
          <p class="sheet__sub" id="deplacer-aide">Touchez un créneau, le repas y va tout de suite avec sa note. S'il est pris, les deux repas s'échangent.</p>
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer sans déplacer">${icon("x")}</button>
      </header>
      <div class="sheet__body">
        <div class="movegrid__cols" aria-hidden="true"><span></span>${SLOTS.map(([, l]) => `<span>${l}</span>`).join("")}</div>
        <ul class="movegrid" aria-label="Créneaux de la période">
${DAYS.map((d) => `          <li>
            <span class="movegrid__day">${d.today ? "Auj." : d.dow}<small>${d.num}</small></span>
            ${SLOTS.map((slot) => moveCell(d, slot)).join("\n            ")}
          </li>`).join("\n")}
        </ul>
        <p class="hint">Ce qui est déjà coché dans la liste de courses le reste.</p>
      </div>
    </section>`;

const WEEK_VUES = "semaine menu note note-modifier deplacer";

const semaine = () =>
  htmlPage({
    title: "Cette semaine",
    comment: `
Maquette statique de la vue semaine. Une seule page, responsive :
mobile jusqu'à 1023 px, desktop à partir de 1024 px.

Chaque jour a deux créneaux, déjeuner et dîner, chacun facultatif : la
semaine montre les quatre cas (les deux, déjeuner seul, dîner seul, aucun).

Ticket #177 : le bouton « … » d'un repas porte sa note et son déplacement.

  ?vue=semaine|menu|note|note-modifier|note-longue|note-retiree|deplacer|deplace|echange|glisser
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["semaine", "Semaine"],
      ["menu", "Menu « … »"],
      ["note", "Ajouter une note"],
      ["note-modifier", "Modifier la note"],
      ["note-longue", "Note longue"],
      ["note-retiree", "Note retirée"],
      ["deplacer", "Déplacer"],
      ["deplace", "Déplacé"],
      ["echange", "Échangé"],
      ["glisser", "Glisser (ordinateur)"],
    ],
    body: `${shell({
      page: "semaine",
      behind: "note note-modifier deplacer",
      main: weekMain([
        { vues: WEEK_VUES, menu: { day: "mer-23", slot: "diner", vues: "menu" } },
        { vues: "note-longue", suffix: "-longue", days: withNote("dim-20", "dejeuner", LONG_NOTE) },
        { vues: "note-retiree", suffix: "-retiree", days: withNote("jeu-24", "diner", "") },
        { vues: "deplace", suffix: "-deplace", days: swapped(MOVED, ["ven-25", "diner"]) },
        { vues: "echange", suffix: "-echange", days: swapped(MOVED, ["mer-23", "diner"]) },
        { vues: "glisser", suffix: "-glisser", drag: { from: MOVED, to: ["mer-23", "diner"] } },
      ]),
    })}

${noteSheet({ vues: "note", id: "note", title: "Note du dîner", sub: "Mercredi 23 décembre", text: "Alex rentre à 21 h" })}

${noteSheet({ vues: "note-modifier", id: "note-modifier", title: "Note du dîner", sub: "Jeudi 24 décembre", text: "6 personnes, invités", saved: true })}

${keyboard("note note-modifier", "terminé")}

${moveSheet({ vues: "deplacer" })}

${toast({ vues: "note-retiree", text: "Note retirée du dîner de jeudi.", action: "Annuler" })}

${toast({ vues: "deplace", text: "Repas déplacé au dîner de vendredi.", action: "Annuler" })}

${toast({ vues: "echange", text: "Dîner de jeudi échangé avec le dîner de mercredi.", action: "Annuler" })}`,
  });

/* -------------------------------------------------- Panneaux et dialogues */

// lead : ligne qui aide à reconnaître ce dont on parle, avant la conséquence.
const confirmDialog = ({ vues, id, title, lead = "", text, confirm }) => `    <div class="scrim scrim--top"${only(vues)}></div>
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="${id}-titre" aria-describedby="${lead ? `${id}-rappel ` : ""}${id}-texte"${only(vues)}>
      <h2 class="dialog__title" id="${id}-titre">${title}</h2>${lead ? `
      <p class="dialog__text" id="${id}-rappel">${lead}</p>` : ""}
      <p class="dialog__text" id="${id}-texte">${text}</p>
      <div class="dialog__actions">
        <button class="btn btn--outline" type="button">Annuler</button>
        <button class="btn btn--destructive" type="button">${confirm}</button>
      </div>
    </div>`;

const toast = ({ vues, text, action }) => `    <div class="toast" role="status"${only(vues)}>
      <span class="toast__text">${text}</span>
      <button class="toast__action" type="button">${action}</button>
    </div>`;

/* ------------------------------------------------------- Formulaire de plat */

const catChip = (key, pressed) => {
  const c = CATS[key];
  return `<button class="chip" type="button" aria-pressed="${pressed}">${icon(pressed ? "check" : c.icon)}${c.label}</button>`;
};
const storeButton = (label, store, open = false) =>
  `<button class="storebtn${store ? "" : " storebtn--none"}" type="button" aria-haspopup="dialog"${open ? ' aria-expanded="true"' : ""} aria-label="${label} : ${store ? STORES[store] : "aucun"}">${icon("store")}<span class="storebtn__name">${store ? STORES[store] : "Sans magasin"}</span>${icon("chevron-down")}</button>`;

// Choix du magasin d'une ligne : panneau du bas sur mobile, menu ancré à la ligne sur desktop.
const storePicker = (id, text, store) => `
                <div class="scrim scrim--local"></div>
                <div class="storepick" role="dialog" aria-modal="true" aria-labelledby="${id}-magasin">
                  <span class="sheet__grabber" aria-hidden="true"></span>
                  <div class="storepick__head">
                    <h3 class="sheet__title" id="${id}-magasin">Magasin</h3>
                    <p class="sheet__sub">${text}</p>
                  </div>
                  <div role="radiogroup" aria-labelledby="${id}-magasin">
                    <button class="menu__item" type="button" role="radio" aria-checked="${!store}">${icon("ban")}Sans magasin${store ? "" : icon("check", " menu__check")}</button>
                    ${Object.entries(STORES).map(([key, label]) => `<button class="menu__item" type="button" role="radio" aria-checked="${key === store}">${icon("store")}${label}${key === store ? icon("check", " menu__check") : ""}</button>`).join("\n                    ")}
                  </div>
                  <div class="inline-create storepick__new">
                    <input class="input" type="text" placeholder="Nouveau magasin" aria-label="Nom du nouveau magasin" autocomplete="off" enterkeyhint="done">
                    <button class="btn btn--outline" type="button">Ajouter</button>
                  </div>
                </div>`;

// state : "dragging" (ligne soulevée), "menu" (Monter / Descendre), "store" (choix du magasin ouvert).
const ingredientRow = ({ text, store, state }, index, id) => `              <li class="ingredient${state === "dragging" ? " ingredient--dragging" : ""}">
                <button class="iconbtn ingredient__grip" type="button" aria-label="Déplacer ${text}"${state === "menu" ? ' aria-haspopup="menu" aria-expanded="true"' : ""}>${icon("grip-vertical")}</button>
                <input class="input" type="text" value="${text}" aria-label="Ingrédient ${index + 1}" autocomplete="off">
                ${storeButton(`Magasin de ${text}`, store, state === "store")}
                <button class="iconbtn" type="button" aria-label="Supprimer ${text}">${icon("x")}</button>${state === "menu" ? `
                <div class="menu" role="menu" aria-label="Déplacer ${text}">
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-up")}Monter</button>
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-down")}Descendre</button>
                </div>` : ""}${state === "store" ? storePicker(id, text, store) : ""}
              </li>`;

// Variante écartée du ticket #177 : des lignes vides ajoutées d'avance par un bouton.
const blankRow = (index, store, focus) => `              <li class="ingredient">
                <button class="iconbtn ingredient__grip" type="button" aria-label="Déplacer l'ingrédient ${index + 1}">${icon("grip-vertical")}</button>
                <input class="input${focus ? " is-focus" : ""}" type="text" value="" placeholder="Ingrédient" aria-label="Ingrédient ${index + 1}" autocomplete="off">
                ${storeButton(`Magasin de l'ingrédient ${index + 1}`, store)}
                <button class="iconbtn" type="button" aria-label="Supprimer l'ingrédient ${index + 1}">${icon("x")}</button>
              </li>`;

/*
 * draft : texte en cours de saisie dans la ligne d'ajout ; typing : le curseur y est, clavier
 * du téléphone ouvert ; blanks : nombre de lignes vides (variante écartée du ticket #177).
 * variant : "categorie" (création d'une catégorie à la volée), "reordonner"
 * (ligne en cours de glissement), "deplacer" (menu Monter / Descendre),
 * "magasin" (choix du magasin d'une ligne).
 */
const dishForm = ({ vues, id, title, sub, name = "", cats = [], ingredients = [], stores = [], primary, variant, notice = "", removable = false, draft = "", typing = false, blanks = 0, draftStore }) => {
  const rows = ingredients.map((text, i) => ({ text, store: stores[i] ?? null, state: "" }));
  if (variant === "reordonner") {
    // « Ail » remonte de la quatrième à la troisième place : les autres lignes lui font déjà de la place.
    const [moved] = rows.splice(3, 1);
    rows.splice(2, 0, { ...moved, state: "dragging" });
  }
  if (variant === "deplacer") rows[3].state = "menu";
  if (variant === "magasin") rows[1].state = "store";
  // Une nouvelle ligne reprend le magasin de la précédente.
  const nextStore = rows.length ? rows[rows.length - 1].store : draftStore ?? null;
  return `    <div class="scrim"${only(vues)}></div>
    <section class="sheet sheet--full${typing ? " sheet--kbd" : ""}" role="dialog" aria-modal="true" aria-labelledby="${id}-titre"${only(vues)}>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="${id}-titre">${title}</h2>${sub ? `
          <p class="sheet__sub">${sub}</p>` : ""}
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer sans enregistrer">${icon("x")}</button>
      </header>
      <div class="sheet__body"${typing ? " data-scroll-end" : ""}>
        <form class="form" id="${id}-form">${notice}
          <div class="field">
            <label class="label" for="${id}-nom">Nom</label>
            <input class="input" id="${id}-nom" type="text" value="${name}" placeholder="Ex. Gratin dauphinois" autocomplete="off">
          </div>

          <div class="field" role="group" aria-labelledby="${id}-cats">
            <span class="label" id="${id}-cats">Catégories</span>
            <span class="hint">Autant que vous voulez, ou aucune.</span>
            <div class="chips">
              ${Object.keys(CATS).map((key) => catChip(key, cats.includes(key))).join("\n              ")}${variant === "categorie" ? "" : `
              <button class="chip chip--new" type="button">${icon("plus")}Nouvelle catégorie</button>`}
            </div>${variant === "categorie" ? `
            <div class="inline-create">
              <input class="input" type="text" value="Plat unique" aria-label="Nom de la nouvelle catégorie" autocomplete="off">
              <button class="btn btn--primary" type="button">Ajouter</button>
              <button class="iconbtn" type="button" aria-label="Annuler la nouvelle catégorie">${icon("x")}</button>
            </div>
            <span class="hint">Elle sera cochée pour ce plat et proposée pour tous les autres. Sa couleur et son pictogramme se règlent dans Plats › Catégories.</span>` : ""}
          </div>

          <div class="field" role="group" aria-labelledby="${id}-ingredients">
            <span class="label" id="${id}-ingredients">Ingrédients</span>
            <span class="hint">Un par ligne. Le magasin est facultatif&nbsp;: chaque nouvelle ligne reprend celui de la précédente.</span>
            <ul class="ingredients">
${rows.map((row, i) => ingredientRow(row, i, id)).join("\n")}
${blanks ? Array.from({ length: blanks }, (_, i) => blankRow(rows.length + i, nextStore, i === 0)).join("\n") : `              <li class="ingredient ingredient--new">
                <button class="iconbtn ingredient__add${draft ? " ingredient__add--ready" : ""}" type="button" aria-label="Ajouter l'ingrédient">${icon("plus")}</button>
                <input class="input${typing ? " is-focus" : ""}" type="text" value="${draft}" placeholder="Ajouter un ingrédient" aria-label="Nouvel ingrédient" autocomplete="off" enterkeyhint="next">
                ${storeButton("Magasin du nouvel ingrédient", nextStore)}
              </li>`}
            </ul>${blanks ? `
            <button class="btn btn--outline addline" type="button">${icon("plus")}Ajouter une ligne</button>` : ""}
          </div>${removable ? `

          <div class="dangerzone">
            <button class="btn btn--ghost-danger" type="button">${icon("trash-2")}Supprimer ce plat</button>
          </div>` : ""}
        </form>
      </div>
      <footer class="sheet__foot">
        <button class="btn btn--outline" type="button">Annuler</button>
        <button class="btn btn--primary" type="submit" form="${id}-form">${primary}</button>
      </footer>
    </section>`;
};

/* ------------------------------------------------------------- Liste des plats */

const filterChips = (pressed, pad) =>
  [`<button class="chip" type="button" aria-pressed="${pressed === "tous"}">Tous</button>`]
    .concat(
      Object.entries(CATS).map(([key, c]) => `<button class="chip" type="button" aria-pressed="${pressed === key}">${icon(c.icon)}${c.label}</button>`),
    )
    .join(`\n${" ".repeat(pad)}`);

const searchField = ({ id, value = "", label, pad }) =>
  indent(
    `<div class="search${value ? " search--filled" : ""}">
  ${icon("search")}
  <input class="input" id="${id}" type="search" value="${value}" placeholder="${label}" aria-label="${label}" autocomplete="off" enterkeyhint="search">${value ? `
  <button class="iconbtn" type="button" aria-label="Effacer la recherche">${icon("x")}</button>` : ""}
</div>`,
    pad,
  ).trimStart();

const dishToolbar = ({ vues, id, value, pressed }) => `          <div class="toolbar"${only(vues)}>
            <div class="toolbar__row">
              ${searchField({ id, value, label: "Rechercher un plat", pad: 14 })}
              <a class="iconbtn toolbar__manage" href="categories.html" aria-label="Gérer les catégories">${icon("tags")}</a>
            </div>
            <div class="chips chips--scroll" role="group" aria-label="Filtrer par catégorie">
              ${filterChips(pressed, 14)}
            </div>
          </div>`;

const dishRow = (d) => `            <li>
              <a class="dishrow${d.conflict ? " dishrow--conflict" : ""}" href="plat.html${d.conflict ? "?vue=conflit" : ""}">
                <span class="dishrow__main">
                  <span class="dishrow__name">${d.name}${d.pending ? pendingMark : ""}${d.conflict ? conflictFlag(d.conflict) : ""}</span>
                  <span class="dishrow__tags">${d.cats.map(tag).join("")}</span>
                  <span class="dishrow__count">${ingredientCount(d)}</span>
                </span>
                ${icon("chevron-right")}
              </a>
            </li>`;

const dishList = ({ vues, dishes }) => `          <ul class="dishlist"${only(vues)}>
            <li class="dishlist__cols" aria-hidden="true"><span>Plat</span><span>Catégories</span><span>Ingrédients</span></li>
${dishes.map(dishRow).join("\n")}
          </ul>`;

// Bascule Liste / Tableau (ticket #102) : à partir de 1024 px seulement, dans l'en-tête comme
// les autres actions de l'ordinateur. Dans l'application, deux boutons aria-pressed (même
// adresse /plats, choix mémorisé sur l'appareil) ; ici deux liens entre les deux maquettes.
const viewSwitch = (mode) => `<div class="viewswitch" role="group" aria-label="Affichage des plats">
              <a class="viewswitch__item" href="plats.html"${mode === "liste" ? ' aria-current="true"' : ""}>${icon("list")}Liste</a>
              <a class="viewswitch__item" href="tableau.html"${mode === "tableau" ? ' aria-current="true"' : ""}>${icon("table-2")}Tableau</a>
            </div>`;
const platsActions = (mode) => `            ${viewSwitch(mode)}
            <a class="btn btn--outline" href="categories.html">${icon("tags")}Catégories</a>
            <a class="btn btn--primary" href="plat.html?vue=nouveau">${icon("plus")}Nouveau plat</a>`;

const platsMain = () => `${topbar({
  title: "Plats",
  sub: [`<span${only("liste filtre aucun conflit")}>${DISHES.length} plats</span>`, `<span${only("liste filtre aucun conflit")}>${Object.keys(CATS).length} catégories</span>`, `<span${only("vide")}>Aucun plat pour l'instant</span>`],
  actionsComment: "affichage (liste ou tableau), catégories et création",
  actions: platsActions("liste"),
  conflicts: [["liste filtre aucun conflit", CONFLICT_COUNT]],
})}

        <main class="content">
${dishToolbar({ vues: "liste conflit", id: "recherche", value: "", pressed: "tous" })}
${dishToolbar({ vues: "filtre", id: "recherche-filtre", value: "po", pressed: "four" })}
${dishToolbar({ vues: "aucun", id: "recherche-aucun", value: "tajine", pressed: "tous" })}

          <!-- Liste complète. Le doublon né d'un conflit suit l'original et porte la mention. -->
${dishList({ vues: "liste conflit", dishes: DISHES })}

          <!-- Recherche « po » + catégorie Au four -->
          <p class="resultline" role="status"${only("filtre")}>${FILTERED.length} plats sur ${DISHES.length} <button class="btn btn--link" type="button">Tout afficher</button></p>
${dishList({ vues: "filtre", dishes: FILTERED })}

          <!-- Recherche sans résultat : on propose de créer le plat -->
          <div class="empty"${only("aucun")}>
            <span class="empty__mark">${icon("search")}</span>
            <h2 class="empty__title">Aucun plat nommé «&nbsp;tajine&nbsp;»</h2>
            <p class="empty__text">Vérifiez l'orthographe, ou ajoutez-le à vos plats.</p>
            <a class="btn btn--primary" href="plat.html?vue=nouveau">${icon("plus")}Créer «&nbsp;Tajine&nbsp;»</a>
          </div>

          <!-- Premier lancement : aucun plat -->
          <div class="empty"${only("vide")}>
            <span class="empty__mark">${icon("cooking-pot")}</span>
            <h2 class="empty__title">Votre carnet de plats est vide</h2>
            <p class="empty__text">Ajoutez les plats que vous cuisinez souvent&nbsp;: vous les retrouverez ici pour composer vos menus et vos listes de courses.</p>
            <a class="btn btn--primary" href="plat.html?vue=nouveau">${icon("plus")}Ajouter un premier plat</a>
          </div>
        </main>

        <!-- Mobile : création à portée de pouce -->
        <a class="btn btn--primary fab" href="plat.html?vue=nouveau"${only("liste filtre aucun conflit")}>${icon("plus")}Nouveau plat</a>`;

const plats = () =>
  htmlPage({
    title: "Plats",
    comment: `
Liste des plats du foyer : recherche, filtre par catégorie, états vides,
et doublon né d'un conflit de synchronisation.

  ?vue=liste|filtre|aucun|vide|conflit
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["filtre", "Filtre"],
      ["aucun", "Sans résultat"],
      ["vide", "Vide"],
      ["conflit", "Conflit signalé"],
    ],
    body: `${shell({ page: "plats", fab: true, conflicts: [["liste filtre aucun conflit", CONFLICT_COUNT]], main: platsMain() })}

${toast({ vues: "conflit", text: "Votre modification de «&nbsp;Gratin dauphinois&nbsp;» a été conservée à part.", action: "Voir" })}`,
  });

// Fond des panneaux de plat : la liste, sans ses variantes.
const platsMainBehind = () => `${topbar({
  title: "Plats",
  sub: [`<span>${DISHES.length} plats</span>`, `<span>${Object.keys(CATS).length} catégories</span>`],
  actionsComment: "affichage (liste ou tableau), catégories et création",
  actions: platsActions("liste"),
})}

        <main class="content">
${dishToolbar({ id: "recherche", value: "", pressed: "tous" })}

${dishList({ dishes: DISHES })}
        </main>`;

const conflictNotice = `
          <div class="banner banner--warning" role="note">
            ${icon("copy")}
            <div class="banner__body">
              <p><span class="banner__title">Version conservée à part.</span> Alex et vous avez renommé «&nbsp;Gratin dauphinois&nbsp;» en même temps, le 18/12 à 19:42. Rien n'a été écrasé&nbsp;: l'autre version garde les ingrédients et les repas prévus. Reportez ce nom sur l'autre fiche, ou supprimez celle-ci.</p>
              <a class="btn btn--outline" href="plat.html">Voir l'autre version</a>
            </div>
          </div>`;

// Trois ingrédients enchaînés avec le « + » ; la quatrième saisie est vide : prêt pour la suite.
const TART = { title: "Nouveau plat", name: "Tarte aux pommes", cats: ["four"], primary: "Créer le plat", draftStore: "supermarche" };
const TYPED = ["Pâte brisée", "Pommes", "Cannelle", ""];

const plat = () =>
  htmlPage({
    title: "Plat",
    comment: `
Formulaire de plat, par-dessus la liste des plats : plein écran sur mobile,
boîte de dialogue sur desktop. Nom, catégories (plusieurs possibles, création
à la volée), ingrédients en texte libre avec leur magasin par défaut (ajout,
modification, suppression, ordre, choix et création d'un magasin), suppression
du plat, fiche d'un doublon né d'un conflit.

Ticket #177 : le « + » de la ligne d'ajout est un bouton (écrans saisie-1 à
saisie-4, trois ingrédients enchaînés) ; « lignes » est une variante écartée.

  ?vue=modifier|nouveau|categorie|reordonner|deplacer|magasin|suppression|conflit
      |saisie-1|saisie-2|saisie-3|saisie-4|lignes
  ?theme=light|dark`,
    vues: [
      ["modifier", "Modifier"],
      ["nouveau", "Nouveau"],
      ["categorie", "Nouvelle catégorie"],
      ["reordonner", "Glisser"],
      ["deplacer", "Menu déplacer"],
      ["magasin", "Magasin"],
      ["suppression", "Supprimer"],
      ["conflit", "Doublon"],
      ["saisie-1", "« + » : 1er"],
      ["saisie-2", "« + » : 2e"],
      ["saisie-3", "« + » : 3e"],
      ["saisie-4", "« + » : suite"],
      ["lignes", "Variante : lignes"],
    ],
    body: `${shell({ page: "plats", behind: true, fab: true, main: platsMainBehind() })}

${dishForm({ vues: "modifier suppression", id: "modifier", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true })}

${dishForm({ vues: "nouveau", id: "nouveau", title: "Nouveau plat", primary: "Créer le plat" })}

${dishForm({ vues: "categorie", id: "categorie", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "categorie" })}

${dishForm({ vues: "reordonner", id: "reordonner", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "reordonner" })}

${dishForm({ vues: "magasin", id: "magasin", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "magasin" })}

${dishForm({ vues: "deplacer", id: "deplacer", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "deplacer" })}

${TYPED.map((draft, i) => dishForm({ ...TART, vues: `saisie-${i + 1}`, id: `saisie-${i + 1}`, ingredients: TYPED.slice(0, i), stores: TYPED.slice(0, i).map(() => "supermarche"), draft, typing: true })).join("\n\n")}

${dishForm({ ...TART, vues: "lignes", id: "lignes", ingredients: TYPED.slice(0, 1), stores: ["supermarche"], typing: true, blanks: 3 })}

${keyboard("saisie-1 saisie-2 saisie-3 saisie-4 lignes", "suivant")}

${dishForm({ vues: "conflit", id: "conflit", title: "Modifier le plat", sub: conflictFlag(GRATIN_COPY.conflict), name: GRATIN_COPY.name, primary: "Enregistrer", removable: true, notice: conflictNotice })}

${confirmDialog({ vues: "suppression", id: "suppression", title: "Supprimer «&nbsp;Gratin dauphinois&nbsp;»&nbsp;?", text: "Ce plat est prévu au déjeuner de dimanche 20&nbsp;: il sera retiré de ce repas. Les repas déjà passés gardent sa trace dans l'historique.", confirm: "Supprimer" })}`,
  });

/* ----------------------------------------------------------------- Catégories */

const catCount = (key) => DISHES.filter((d) => d.cats.includes(key)).length;

const catRow = (key, vues) => {
  const c = CATS[key];
  return `            <li${only(vues)}>
              <div class="catrow">
                <span class="catrow__name">${tag(key)}<span class="catrow__count">${plural(catCount(key), "plat", "plats", "Aucun plat")}</span></span>
                <button class="iconbtn" type="button" aria-label="Modifier ${c.label}">${icon("pencil")}</button>
                <button class="iconbtn" type="button" aria-label="Supprimer ${c.label}">${icon("trash-2")}</button>
              </div>
            </li>`;
};

const catEditor = (key, vues) => {
  const c = CATS[key];
  return `            <li${only(vues)}>
              <form class="cateditor" aria-label="Modifier la catégorie ${c.label}">
                <div class="field">
                  <label class="label" for="cat-nom">Nom</label>
                  <input class="input" id="cat-nom" type="text" value="${c.label}" autocomplete="off">
                </div>
                <div class="field" role="radiogroup" aria-labelledby="cat-couleur">
                  <span class="label" id="cat-couleur">Couleur</span>
                  <div class="optgroup">
                    ${HUES.map(([hue, label]) => `<button class="opt opt--hue opt--${hue}" type="button" role="radio" aria-checked="${hue === c.hue}" aria-label="${label}">${hue === c.hue ? icon("check") : ""}</button>`).join("\n                    ")}
                  </div>
                </div>
                <div class="field" role="radiogroup" aria-labelledby="cat-picto">
                  <span class="label" id="cat-picto">Pictogramme</span>
                  <div class="optgroup">
                    <button class="opt" type="button" role="radio" aria-checked="false" aria-label="Aucun pictogramme">${icon("ban")}</button>
                    ${PICTOS.map((p) => `<button class="opt" type="button" role="radio" aria-checked="${p === c.icon}" aria-label="${PICTO_LABELS[p]}">${icon(p)}</button>`).join("\n                    ")}
                  </div>
                </div>
                <div class="cateditor__foot">
                  <span class="cateditor__preview">Aperçu ${tag(key)}</span>
                  <span class="cateditor__actions">
                    <button class="btn btn--outline" type="button">Annuler</button>
                    <button class="btn btn--primary" type="submit">Enregistrer</button>
                  </span>
                </div>
              </form>
            </li>`;
};

const categoriesMain = () => `${topbar({
  title: "Catégories",
  back: `
            <a class="backlink" href="plats.html">${icon("arrow-left")}Plats</a>`,
  sub: ["<span>Pour trier vos plats et choisir plus vite. Un plat peut en porter plusieurs.</span>"],
  actionsComment: "aucune action d'en-tête",
  actions: "",
})}

        <main class="content narrow">
          <ul class="catlist">
${Object.keys(CATS).map((key) => (key === "vege" ? `${catRow(key, "liste suppression")}\n${catEditor(key, "edition")}` : catRow(key))).join("\n")}
          </ul>

          <form class="catadd">
            <div class="field">
              <label class="label" for="cat-nouvelle">Nouvelle catégorie</label>
              <input class="input" id="cat-nouvelle" type="text" placeholder="Ex. Plat du dimanche" autocomplete="off">
            </div>
            <button class="btn btn--primary" type="submit">${icon("plus")}Ajouter</button>
          </form>
          <p class="hint catadd__hint">Une couleur lui est attribuée automatiquement&nbsp;; vous pourrez la changer et choisir un pictogramme.</p>
        </main>`;

const categories = () =>
  htmlPage({
    title: "Catégories",
    comment: `
Gestion des catégories par le foyer : liste, création, renommage (avec couleur
et pictogramme), suppression avec confirmation. Jeu de départ : Rapide et Froid ;
« Au four », « Mijoté » et « Végé » sont des catégories créées par le foyer.

  ?vue=liste|edition|suppression
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["edition", "Modifier"],
      ["suppression", "Supprimer"],
    ],
    body: `${shell({ page: "plats", main: categoriesMain() })}

${confirmDialog({ vues: "suppression", id: "suppression", title: "Supprimer la catégorie «&nbsp;Végé&nbsp;»&nbsp;?", text: `Elle sera retirée des ${catCount("vege")} plats qui la portent. Les plats eux-mêmes ne sont pas supprimés.`, confirm: "Supprimer" })}`,
  });

/* ------------------------------------------------------- Repas déjà passés */

const MONTH_SHORT = { novembre: "nov.", décembre: "déc." };
const H = (dow, num, month, meals, notes = {}) => ({ dow, num, month, meals, notes });
// Les repas déjà passés, de la semaine la plus récente à la plus ancienne.
// « Tajine d'agneau » a été supprimé depuis : l'historique garde son nom.
const HISTORY = [
  { title: "Du 14 au 18 décembre", note: "Semaine en cours, jusqu'à hier", days: [
    H("lun.", 14, "décembre", { diner: ["Soupe de potimarron"] }),
    H("mar.", 15, "décembre", { dejeuner: ["Salade de lentilles"], diner: ["Pâtes au pesto", "Salade verte"] }, { diner: "6 personnes, invités" }),
    H("mer.", 16, "décembre", { dejeuner: [F("Restaurant")], diner: ["Omelette aux champignons"] }),
    H("jeu.", 17, "décembre", { dejeuner: ["Croque-monsieur"], diner: ["Poulet rôti", "Gratin dauphinois"] }),
    H("ven.", 18, "décembre", { diner: ["Quiche lorraine", "Salade verte"] }),
  ] },
  { title: "Du 7 au 13 décembre", days: [
    H("lun.", 7, "décembre", { diner: ["Pâtes au pesto"] }),
    H("mar.", 8, "décembre", { diner: ["Tajine d'agneau"] }),
    H("mer.", 9, "décembre", { dejeuner: ["Salade verte"], diner: ["Soupe de potimarron"] }),
    H("jeu.", 10, "décembre", {}, { diner: "Rentrés trop tard pour cuisiner" }),
    H("ven.", 11, "décembre", { diner: ["Croque-monsieur", F("Restes de soupe")] }),
    H("sam.", 12, "décembre", { dejeuner: ["Omelette aux champignons"], diner: ["Bœuf bourguignon"] }),
    H("dim.", 13, "décembre", { dejeuner: ["Poulet rôti", "Gratin dauphinois"], diner: [F("Chez les parents")] }),
  ] },
  { title: "Du 30 novembre au 6 décembre", days: [
    H("lun.", 30, "novembre", { diner: ["Quiche lorraine"] }),
    H("mer.", 2, "décembre", { diner: ["Salade de lentilles"] }),
    H("ven.", 4, "décembre", { diner: ["Pâtes au pesto", "Salade verte"] }),
    H("sam.", 5, "décembre", { dejeuner: [F("Restaurant")], diner: ["Tajine d'agneau"] }),
    H("dim.", 6, "décembre", { dejeuner: ["Poulet rôti"] }),
  ] },
];
const mealsIn = (week) => week.days.reduce((n, d) => n + Object.keys(d.meals).length, 0);
// Dernière fois qu'un plat a été préparé (« jeu. 17 déc. »), ou qu'un texte libre a été noté.
const LAST_COOKED = {};
const LAST_NOTED = {};
for (const week of HISTORY) {
  for (const day of [...week.days].reverse()) {
    for (const names of Object.values(day.meals)) {
      for (const name of names) {
        const when = `${day.dow} ${day.num} ${MONTH_SHORT[day.month]}`;
        if (typeof name === "string") LAST_COOKED[name] ??= when;
        else LAST_NOTED[name.free] ??= when;
      }
    }
  }
}
// Textes libres déjà notés qui contiennent la saisie : seule mémoire, aucune liste à tenir.
const notedMatching = (typed) => Object.keys(LAST_NOTED).filter((text) => text.toLowerCase().includes(typed.toLowerCase()));
/* ------------------------------------------------ Ajout d'un plat à un repas */

// last : montre quand le plat a été préparé pour la dernière fois (proposition, écran « derniere »).
const pickRow = (d, checked, last) => `          <li>
            <button class="pickrow" type="button" role="checkbox" aria-checked="${checked}">
              <span class="pickrow__box">${icon("check")}</span>
              <span class="pickrow__main">
                <span class="pickrow__name">${d.name}</span>${d.conflict ? `
                ${conflictFlag(d.conflict)}` : ""}
                <span class="pickrow__tags">${d.cats.map(tag).join("")}</span>${last && LAST_COOKED[d.name] ? `
                <span class="pickrow__last">Dernière fois&nbsp;: ${LAST_COOKED[d.name]}</span>` : ""}
              </span>
            </button>
          </li>`;

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const addLabel = (dishes, notes) => {
  const parts = [dishes && plural(dishes, "plat", "plats"), notes && plural(notes, "texte libre", "textes libres")].filter(Boolean);
  return parts.length ? `Ajouter ${parts.join(" et ")}` : "Choisissez un plat";
};

// Texte libre déjà noté, proposé quand la saisie le contient.
const notedRow = (text, checked) => `          <li>
            <button class="pickrow" type="button" role="checkbox" aria-checked="${checked}">
              <span class="pickrow__box">${icon("check")}</span>
              <span class="pickrow__main">
                <span class="pickrow__name pickrow__name--free">${icon("sticky-note")}${text}</span>
                <span class="pickrow__note">Déjà noté, sans plat · dernière fois ${LAST_NOTED[text]}</span>
              </span>
            </button>
          </li>`;

// Dès qu'on a tapé quelque chose : deux gestes distincts, chacun dit ce qu'il fait.
const typedChoices = (typed, noteChecked) => `
        <h3 class="sectionlabel">Avec «&nbsp;${typed}&nbsp;»</h3>
        <ul class="pick">
          <li>
            <button class="pickrow pickrow--create" type="button">${icon("plus")}<span class="pickrow__main"><span class="pickrow__name">Créer le plat «&nbsp;${capitalize(typed)}&nbsp;»</span><span class="pickrow__note">Avec ses ingrédients, pour la liste de courses</span></span></button>
          </li>
          <li>
            <button class="pickrow" type="button" role="checkbox" aria-checked="${noteChecked}">
              <span class="pickrow__box">${icon("check")}</span>
              <span class="pickrow__main">
                <span class="pickrow__name pickrow__name--free">${icon("sticky-note")}Noter «&nbsp;${typed}&nbsp;» tel quel</span>
                <span class="pickrow__note">Sans plat&nbsp;: rien n'est ajouté à la liste de courses</span>
              </span>
            </button>
          </li>
        </ul>`;

// typed : texte saisi (propose « Créer le plat » et « Noter tel quel ») ; noted : textes libres cochés.
const picker = ({ vues, id, value, pressed, dishes, checked, count, notes = 0, typed, noted = [], empty, last = false }) => {
  const suggestions = typed ? notedMatching(typed) : [];
  return `    <div class="scrim"${only(vues)}></div>
    <section class="sheet sheet--tall" role="dialog" aria-modal="true" aria-labelledby="${id}-titre"${only(vues)}>
      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="${id}-titre">Ajouter au dîner</h2>
          <p class="sheet__sub">Lundi 21 décembre</p>
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer">${icon("x")}</button>
      </header>
      <div class="sheet__fixed">
        ${searchField({ id: `${id}-recherche`, value, label: "Rechercher un plat", pad: 8 })}
        <div class="chips chips--scroll" role="group" aria-label="Filtrer par catégorie">
          ${filterChips(pressed, 10)}
        </div>
      </div>
      <div class="sheet__body">${dishes.length ? `
        <ul class="pick" aria-label="Plats">
${dishes.map((d) => pickRow(d, checked.includes(d.name), last)).join("\n")}
        </ul>` : ""}${empty ? `
        <div class="empty empty--plain">
          <span class="empty__mark">${icon("search")}</span>
          <h3 class="empty__title">Aucun plat nommé «&nbsp;${typed}&nbsp;»</h3>
          <p class="empty__text">Créez-le pour l'ajouter à vos plats, ou notez-le tel quel pour ce seul repas.</p>
        </div>` : ""}${!dishes.length && !empty && typed ? `
        <p class="resultline">Aucun plat ne contient «&nbsp;${typed}&nbsp;».</p>` : ""}${suggestions.length ? `
        <h3 class="sectionlabel">Déjà noté</h3>
        <ul class="pick" aria-label="Textes libres déjà notés">
${suggestions.map((text) => notedRow(text, noted.includes(text))).join("\n")}
        </ul>` : ""}${typed ? typedChoices(typed, noted.includes(typed)) : ""}
      </div>
      <footer class="sheet__foot">
        <button class="btn btn--primary btn--wide" type="button"${count + notes ? "" : ' aria-disabled="true"'}>${addLabel(count, notes)}</button>
      </footer>
    </section>`;
};

const dishDetail = ({ vues }) => `    <div class="scrim"${only(vues)}></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="detail-titre"${only(vues)}>
      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="detail-titre">${GRATIN.name}</h2>
          <p class="sheet__sub">Déjeuner de dimanche 20 décembre</p>
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer">${icon("x")}</button>
      </header>
      <div class="sheet__body">
        <div class="tagline">${GRATIN.cats.map(tag).join("")}</div>
        <h3 class="sectionlabel">Ingrédients</h3>
        <ul class="plainlist">
          ${GRATIN.ingredients.map((text, i) => `<li><span>${text}</span>${GRATIN.stores[i] ? `<span class="plainlist__meta">${STORES[GRATIN.stores[i]]}</span>` : ""}</li>`).join("\n          ")}
        </ul>
      </div>
      <footer class="sheet__foot sheet__foot--stack">
        <a class="btn btn--outline" href="plat.html">${icon("pencil")}Modifier le plat</a>
        <button class="btn btn--danger btn--start" type="button">Retirer du déjeuner</button>
      </footer>
    </section>`;

const PICK_VUES = "choix recherche aucun libre creation detail derniere";
const AJOUT_VUES = ["choix", "recherche", "aucun", "libre", "creation", "detail", "retire", "texte", "texte-retire", "derniere"];

const ajoutPlat = () =>
  htmlPage({
    title: "Ajouter un plat à un repas",
    comment: `
Depuis la vue semaine : « + » sur un repas ouvre le choix des plats (panneau
qui monte du bas sur mobile, boîte de dialogue sur desktop) ; toucher un plat
d'un repas ouvre sa fiche, d'où on le retire du repas.

  ?vue=choix|recherche|aucun|libre|creation|detail|retire|texte|texte-retire|derniere
  ?theme=light|dark`,
    vues: [
      ["choix", "Choisir"],
      ["recherche", "Recherche"],
      ["aucun", "Sans résultat"],
      ["libre", "Noter tel quel"],
      ["creation", "Créer"],
      ["detail", "Fiche"],
      ["retire", "Retiré"],
      ["texte", "Texte libre : menu"],
      ["texte-retire", "Texte libre retiré"],
      ["derniere", "Dernière fois"],
    ],
    body: `    <!-- La semaine, en fond. Dans l'écran « retire », le gratin a quitté le déjeuner de dimanche. -->
${shell({ page: "semaine", behind: PICK_VUES, main: weekMain([{ removed: { day: "dim-20", name: GRATIN.name, vues: PICK_VUES, menu: "Restes du bourguignon", menuVues: "texte" } }]) })}

${picker({ vues: "choix", id: "choix", value: "", pressed: "tous", dishes: DISHES, checked: ["Omelette aux champignons", "Soupe de potimarron"], count: 2 })}

${picker({ vues: "recherche", id: "recherche", value: "po", pressed: "four", dishes: FILTERED, checked: ["Poulet rôti"], count: 2, typed: "po" })}

${picker({ vues: "aucun", id: "aucun", value: "tajine de poulet", pressed: "tous", dishes: [], checked: [], count: 0, typed: "tajine de poulet", empty: true })}

${picker({ vues: "libre", id: "libre", value: "restau", pressed: "tous", dishes: [], checked: [], count: 0, notes: 1, typed: "restau", noted: ["Restaurant"] })}

${dishForm({ vues: "creation", id: "creation", title: "Nouveau plat", sub: "Il sera ajouté au dîner de lundi 21 décembre.", name: "Tajine de poulet", primary: "Créer et ajouter" })}

${dishDetail({ vues: "detail" })}

${picker({ vues: "derniere", id: "derniere", value: "", pressed: "tous", dishes: DISHES, checked: [], count: 0, last: true })}

${toast({ vues: "retire", text: "Gratin dauphinois retiré du déjeuner de dimanche.", action: "Annuler" })}

${toast({ vues: "texte-retire", text: "«&nbsp;Restes du bourguignon&nbsp;» retiré du dîner de dimanche.", action: "Annuler" })}`,
  });

/* ------------------------------------------------------------------ Connexion */

const EMAIL = "camille@example.com";

const otp = ({ id, digits = "", state = "" }) => `<div class="otp${state ? ` otp--${state}` : ""}" role="group" aria-labelledby="${id}-label">
            ${[0, 1, 2, 3, 4, 5].map((i) => `<input class="otp__box${state === "" && i === digits.length ? " otp__box--focus" : ""}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" value="${digits[i] ?? ""}" aria-label="Chiffre ${i + 1} sur 6"${i === 0 ? ' autocomplete="one-time-code"' : ""}${state === "off" ? " disabled" : ""}>`).join("\n            ")}
          </div>`;

const authBrand = `<div class="brand">
          <span class="brand__mark">${icon("soup")}</span>
          <span class="brand__name">Menus &amp; courses</span>
        </div>`;

const HOUSEHOLD_NOTE = "Application privée, réservée aux deux adresses du foyer. Pas de mot de passe, pas d'inscription.";
const emailStep = ({ vues, id, title, text, value = "", error = "", notice = "", later = false, note = HOUSEHOLD_NOTE }) => `      <section class="auth__card"${only(vues)} aria-labelledby="${id}-titre">
        ${authBrand}
        <div>
          <h1 class="auth__title" id="${id}-titre">${title}</h1>
          <p class="auth__text">${text}</p>
        </div>${notice}
        <form class="form">
          <div class="field">
            <label class="label" for="${id}-email">Adresse e-mail</label>
            <input class="input${error ? " input--error" : ""}" id="${id}-email" type="email" value="${value}" placeholder="prenom@exemple.fr" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false"${error ? ` aria-invalid="true" aria-describedby="${id}-erreur"` : ""}>${error ? `
            <p class="field-error" id="${id}-erreur" role="alert">${icon("triangle-alert")}<span>${error}</span></p>` : ""}
          </div>
          <button class="btn btn--primary btn--block" type="submit">${icon("mail")}Recevoir mon code</button>${later ? `
          <a class="btn btn--ghost btn--block" href="semaine.html?etat=reconnexion">Plus tard, continuer sans synchroniser</a>` : ""}
        </form>
        <p class="auth__note">${note}</p>
      </section>`;

const codeStep = ({ vues, id, digits, state, error = "", expired = false }) => `      <section class="auth__card"${only(vues)} aria-labelledby="${id}-titre">
        ${authBrand}
        <div>
          <h1 class="auth__title" id="${id}-titre">Consultez votre messagerie</h1>
          <p class="auth__text">Nous avons envoyé un code à 6&nbsp;chiffres à <strong>${EMAIL}</strong>. Il est valable 10&nbsp;minutes.</p>
        </div>
        <form class="form">
          <div class="field">
            <span class="label" id="${id}-label">Code de connexion</span>
            ${otp({ id, digits, state })}${error ? `
            <p class="field-error" role="alert">${icon("triangle-alert")}<span>${error}</span></p>` : ""}
          </div>
          ${expired ? `<button class="btn btn--primary btn--block" type="button">${icon("mail")}Recevoir un nouveau code</button>` : `<button class="btn btn--primary btn--block" type="submit"${digits.length < 6 ? ' aria-disabled="true"' : ""}>Se connecter</button>`}
        </form>
        <div class="note">
          ${icon("info")}
          <p>Sur iPhone, le lien reçu par e-mail s'ouvre dans Safari, pas dans l'application installée. Pour vous connecter ici, saisissez le code.</p>
        </div>
        <div class="auth__links">
          ${expired ? "" : `<button class="btn btn--link" type="button"${state === "error" ? "" : ' aria-disabled="true"'}>${state === "error" ? "Renvoyer un code" : "Renvoyer un code (0:42)"}</button>`}
          <a class="btn btn--link" href="connexion.html">Changer d'adresse</a>
        </div>
      </section>`;

const sessionNotice = `
        <div class="banner banner--warning" role="status">
          ${icon("cloud-upload")}
          <div class="banner__body">
            <p><span class="banner__title">Rien n'est perdu.</span> Vos 2 modifications restent enregistrées sur cet appareil et partiront dès votre reconnexion.</p>
          </div>
        </div>`;

// Appareil déconnecté depuis un autre (ticket #220) : vidé, le dire et dire pourquoi.
const remoteNotice = (lost) => `
        <div class="banner banner--warning" role="status">
          ${icon("log-out")}
          <div class="banner__body">
            <p><span class="banner__title">Cet appareil a été déconnecté depuis un autre.</span> Les menus, plats et listes en ont été effacés. Ils reviendront à la prochaine connexion.${lost ? ` ${lost}` : ""}</p>
          </div>
        </div>`;
const remoteStep = (vues, lost) => emailStep({ vues, id: vues, title: "Connexion", text: "Saisissez votre adresse e-mail&nbsp;: vous recevrez un lien et un code de connexion.", notice: remoteNotice(lost), note: "Application privée. Pas de mot de passe, pas d'inscription." });

const connexion = () =>
  htmlPage({
    title: "Connexion",
    etat: false,
    comment: `
Connexion par e-mail : lien magique et code à usage unique. Le code est
indispensable sur iPhone, où le lien s'ouvre dans Safari et non dans
l'application installée sur l'écran d'accueil. Deux adresses autorisées, pas
d'inscription, pas de mot de passe.

  ?vue=email|refusee|code|incorrect|expire|session
       |a-distance|a-distance-perdues (ticket #220)
  ?theme=light|dark`,
    vues: [
      ["email", "E-mail"],
      ["refusee", "Adresse refusée"],
      ["code", "Code"],
      ["incorrect", "Code incorrect"],
      ["expire", "Code expiré"],
      ["session", "Session expirée"],
      ["a-distance", "Déconnecté à distance"],
      ["a-distance-perdues", "À distance, modifications perdues"],
    ],
    body: `    <main class="auth">
${emailStep({ vues: "email", id: "email", title: "Connexion", text: "Saisissez votre adresse e-mail&nbsp;: vous recevrez un lien et un code de connexion." })}

${emailStep({ vues: "refusee", id: "refusee", title: "Connexion", text: "Saisissez votre adresse e-mail&nbsp;: vous recevrez un lien et un code de connexion.", value: "camile@example.com", error: "Cette adresse n'est pas autorisée. Vérifiez qu'il s'agit bien de l'une des deux adresses du foyer." })}

${codeStep({ vues: "code", id: "code", digits: "482", state: "" })}

${codeStep({ vues: "incorrect", id: "incorrect", digits: "482915", state: "error", error: "Code incorrect. Vérifiez les six chiffres&nbsp;: il vous reste 2&nbsp;essais." })}

${codeStep({ vues: "expire", id: "expire", digits: "", state: "off", error: "Ce code a expiré. Demandez-en un nouveau&nbsp;: il arrive en quelques secondes.", expired: true })}

${emailStep({ vues: "session", id: "session", title: "Reconnectez-vous", text: "Votre session a expiré. Recevez un nouveau code pour reprendre la synchronisation.", value: EMAIL, notice: sessionNotice, later: true })}

${remoteStep("a-distance")}

${remoteStep("a-distance-perdues", "2&nbsp;modifications qui n'avaient pas pu être envoyées sont perdues.")}
    </main>`,
  });

/* ------------------------------------------- Compte et appareils connectés (#220) */

// La page Compte existe dans l'application (/connexion, une fois connecté) : seule
// l'entrée « Appareils connectés » est nouvelle.
const SIGN_OUT_NOTE = "Se déconnecter efface de cet appareil les menus, plats et listes&nbsp;: ils restent sur le serveur et reviendront à la prochaine connexion. Les modifications en attente sont envoyées avant.";

// Sessions du membre connecté, de la plus récemment active à la plus ancienne.
const DEVICES = {
  app: { name: "Application sur iPhone", icon: "smartphone", since: "14 septembre", seen: "aujourd'hui à 8:12" },
  mac: { name: "Chrome sur Mac", icon: "monitor", since: "2 novembre", seen: "aujourd'hui à 11:47" },
  safari: { name: "Safari sur iPhone", icon: "smartphone", since: "14 novembre", seen: "le 16 novembre" },
  windows: { name: "Chrome sur Windows", icon: "monitor", since: "3 août", seen: "le 12 octobre" },
};
const shortMonth = (text) => text.replace("septembre", "sept.").replace("octobre", "oct.").replace("novembre", "nov.");
// pending : le bouton grisé pendant l'envoi garde son libellé, donc sa largeur.
const deviceRow = (key, { here = false, vues, pending } = {}) => {
  const d = DEVICES[key];
  const action = (busy, actionVues) => `
                <button class="btn btn--outline" type="button"${busy ? ' aria-disabled="true"' : ""}${only(actionVues)} aria-label="${busy ? "Déconnexion en cours de" : "Déconnecter"} ${d.name}, connecté le ${d.since}">Déconnecter</button>`;
  return `            <li${only(vues)}>
              <div class="catrow devicerow">
                ${icon(d.icon)}
                <span class="devicerow__main">
                  <span class="catrow__label">${d.name}</span>
                  <span class="devicerow__meta">${here ? "Actif en ce moment" : `Actif ${shortMonth(d.seen)}`}</span>
                  <span class="devicerow__meta">Connecté le ${shortMonth(d.since)}</span>
                </span>${here ? "" : pending ? action(false, pending.idle) + action(true, pending.busy) : action(false)}
              </div>
            </li>`;
};

// La maquette montre l'écran depuis le téléphone (application installée) et depuis
// l'ordinateur (Chrome sur Mac) : « Cet appareil » change donc avec la largeur.
const hereList = (cls, key) => `          <ul class="catlist ${cls}" aria-labelledby="ici-titre">
${deviceRow(key, { here: true })}
          </ul>`;
const FULL_DEVICES = "liste confirmer confirmer-tous en-cours echec";
const DEVICE_LIST_VUES = `${FULL_DEVICES} deconnecte tous-deconnectes seul`;
const otherList = (cls, first) => `          <ul class="catlist ${cls}" aria-labelledby="autres-titre"${only(`${FULL_DEVICES} deconnecte`)}>
${deviceRow(first)}
${deviceRow("safari")}
${deviceRow("windows", { vues: FULL_DEVICES, pending: { idle: "liste confirmer confirmer-tous echec", busy: "en-cours" } })}
          </ul>`;

const deviceNote = (vues, text) => `          <div class="note devicenote" role="status"${only(vues)}>
            ${icon("check")}
            <p>${text}</p>
          </div>`;

const appareilsMain = () => `${topbar({
  title: "Appareils connectés",
  back: `
            <a class="backlink" href="compte.html">${icon("arrow-left")}Compte</a>`,
  sub: ["<span>Là où votre compte est ouvert.</span>"],
  actionsComment: "aucune action d'en-tête",
  actions: "",
  banners: false,
})}

        <main class="content narrow">
          <!-- Résultat du dernier geste : reste affiché tant qu'on ne quitte pas l'écran -->
${deviceNote("deconnecte", "<strong>Chrome sur Windows est déconnecté.</strong> Il sera vidé à sa prochaine ouverture en ligne.")}
${deviceNote("tous-deconnectes", "<strong>Vos autres appareils sont déconnectés.</strong> Chacun sera vidé à sa prochaine ouverture en ligne.")}
          <div class="banner banner--error" role="alert"${only("echec")}>
            ${icon("triangle-alert")}
            <div class="banner__body">
              <p><span class="banner__title">Déconnexion impossible pour le moment.</span> Chrome sur Windows reste dans la liste. Vérifiez votre réseau, puis réessayez.</p>
            </div>
          </div>

          <section${only(DEVICE_LIST_VUES)} aria-labelledby="ici-titre">
            <h2 class="sectionlabel" id="ici-titre">Cet appareil</h2>
${hereList("sm-only", "app")}
${hereList("lg-only", "mac")}
            <p class="hint devicehint">Pour le déconnecter, revenez à Compte, puis «&nbsp;Se déconnecter&nbsp;».</p>
          </section>

          <section${only(DEVICE_LIST_VUES)} aria-labelledby="autres-titre">
            <h2 class="sectionlabel" id="autres-titre">Autres appareils</h2>
${otherList("sm-only", "mac")}
${otherList("lg-only", "app")}
            <!-- Un seul appareil : une phrase, ni liste ni bouton -->
            <p class="devicenone"${only("tous-deconnectes seul")}>Aucun autre appareil n'est connecté à votre compte.</p>
            <!-- À partir de deux autres appareils -->
            <button class="btn btn--danger deviceall" type="button"${only(`${FULL_DEVICES} deconnecte`)}>${icon("log-out")}Déconnecter tous les autres appareils</button>
            <p class="hint devicehint">Un appareil resté trois mois sans servir, ou connecté depuis six mois, redemande un code et quitte cette liste. Il n'est pas vidé pour autant.</p>
          </section>

          <p class="devicenone" role="status"${only("chargement")}>Chargement de vos appareils…</p>

          <!-- Sans réseau : la liste vient du serveur, elle n'est pas gardée sur l'appareil -->
          <div class="empty" role="status"${only("hors-ligne")}>
            <span class="empty__mark">${icon("cloud-off")}</span>
            <h2 class="empty__title">Liste indisponible hors ligne</h2>
            <p class="empty__text">Vos appareils connectés s'afficheront ici dès le retour du réseau.</p>
          </div>
          <div class="empty" role="alert"${only("indisponible")}>
            <span class="empty__mark">${icon("triangle-alert")}</span>
            <h2 class="empty__title">Liste indisponible pour le moment</h2>
            <p class="empty__text">Le serveur n'a pas répondu. Vérifiez votre réseau, puis réessayez.</p>
            <button class="btn btn--outline" type="button">${icon("refresh-cw")}Réessayer</button>
          </div>
        </main>`;

const appareils = () =>
  htmlPage({
    title: "Appareils connectés",
    comment: `
Appareils connectés au compte (ticket #220), ouverts depuis la page Compte :
cet appareil, les autres, et de quoi déconnecter ces derniers. La liste vient du
serveur : elle n'est pas disponible sans réseau. Ni adresse IP ni localisation.

  ?vue=liste|confirmer|confirmer-tous|en-cours|deconnecte|tous-deconnectes
       |echec|seul|chargement|hors-ligne|indisponible
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["confirmer", "Déconnecter un appareil"],
      ["confirmer-tous", "Déconnecter les autres"],
      ["en-cours", "En cours"],
      ["deconnecte", "Déconnecté"],
      ["tous-deconnectes", "Tous déconnectés"],
      ["echec", "Échec"],
      ["seul", "Un seul appareil"],
      ["chargement", "Chargement"],
      ["hors-ligne", "Hors ligne"],
      ["indisponible", "Serveur injoignable"],
    ],
    body: `${shell({ page: "compte", behind: "confirmer confirmer-tous", main: appareilsMain() })}

${confirmDialog({ vues: "confirmer", id: "confirmer", title: "Déconnecter Chrome sur Windows&nbsp;?", lead: "Connecté le 3 août, actif le 12 octobre.", text: "À sa prochaine ouverture en ligne, il sera vidé de ses menus, plats et listes. Ses modifications pas encore synchronisées seront perdues.", confirm: "Déconnecter" })}

${confirmDialog({ vues: "confirmer-tous", id: "confirmer-tous", title: "Déconnecter tous les autres appareils&nbsp;?", text: "À leur prochaine ouverture en ligne, vos 3 autres appareils seront vidés de leurs menus, plats et listes. Leurs modifications pas encore synchronisées seront perdues. Cet appareil reste connecté.", confirm: "Déconnecter" })}`,
  });

const compteCard = ({ vues, id, middle, after = "" }) => `      <section class="auth__card"${only(vues)} aria-labelledby="${id}-titre">
        ${authBrand}
        <div>
          <h1 class="auth__title" id="${id}-titre">Bonjour Camille</h1>
          <p class="auth__text">Vous êtes connecté avec <strong>${EMAIL}</strong>.</p>
        </div>
        <div class="accountactions">
          <a class="btn btn--primary btn--block" href="semaine.html">Retour à l'application</a>${middle}
          <button class="btn btn--outline btn--block" type="button">${icon("log-out")}Se déconnecter</button>
        </div>
        <p class="auth__note">${SIGN_OUT_NOTE}</p>${after}
      </section>`;

const compte = () =>
  htmlPage({
    title: "Compte",
    etat: false,
    comment: `
Page du compte, ouverte par l'avatar : celle de l'application (/connexion, une
fois connecté), avec une entrée de plus, « Appareils connectés » (ticket #220).
La vue « integre » est la variante écartée : la liste dans cette page.

  ?vue=compte|integre
  ?theme=light|dark`,
    vues: [
      ["compte", "Compte"],
      ["integre", "Variante : liste intégrée"],
    ],
    body: `    <main class="auth">
${compteCard({ vues: "compte", id: "compte", middle: `
          <a class="btn btn--outline btn--block" href="appareils.html">${icon("monitor-smartphone")}Appareils connectés</a>` })}

${compteCard({ vues: "integre", id: "integre", middle: "", after: `
        <div>
          <h2 class="sectionlabel" id="integre-autres">Mes autres appareils</h2>
          <ul class="catlist" aria-labelledby="integre-autres">
${["mac", "safari", "windows"].map((key) => deviceRow(key)).join("\n")}
          </ul>
          <button class="btn btn--danger deviceall" type="button">${icon("log-out")}Déconnecter tous les autres appareils</button>
        </div>` })}
    </main>`,
  });

/* ------------------------------------------------------------ Liste de courses */

// La liste n'est pas stockée : elle se calcule à partir des repas des sept jours
// (docs/data-model.md). Un article est coché pour un plat d'un repas précis : une
// ligne qui regroupe plusieurs plats peut donc n'être cochée qu'en partie.
const SHOP_TAKEN = {
  marche: true,
  supermarche: ["Beurre", "Lait", "Crème fraîche", "Farine", "Pain de mie", "Jambon blanc", "Emmental râpé", "Lardons"],
  boucherie: ["Bœuf à braiser"],
};
// Œufs : cochés pour la quiche, avant que l'omelette ne soit ajoutée au menu.
const SHOP_PARTIAL = { Œufs: ["Quiche lorraine"] };
const SHOP_MANUAL = [
  { label: "Sacs poubelle", store: "supermarche" },
  { label: "Papier cadeau", store: null },
];
// Gestes faits hors ligne, pas encore envoyés.
const SHOP_PENDING = ["Lardons", "Sacs poubelle"];
const SHOP_MOVED = { label: "Œufs", from: "bio", to: "marche" };
const SHOP_CONFLICT = { label: "Papier cadeau doré", store: null, conflict: CONFLICT };
const SECTION_KEYS = [...Object.keys(STORES), null];
const storeName = (key) => (key ? STORES[key] : "Sans magasin");

// added : lignes dans l'ordre d'ajout, comme dans l'application depuis le ticket #158 ; sinon, de A à Z.
const buildShop = ({ moved, extra = [], takeAll = false, added = false } = {}) => {
  const lines = new Map();
  const add = (store, label, patch, source) => {
    const key = `${store}|${label.toLowerCase()}`;
    const line = lines.get(key) ?? { label, store, sources: [], ...patch };
    line.sources.push(source);
    lines.set(key, line);
  };
  for (const day of DAYS) {
    for (const slot of SLOTS) {
      for (const meal of day.meals[slot[0]] ?? []) {
        if (meal.free) continue;
        const dish = dishNamed(meal.name);
        storesOf(dish).forEach((home, i) => {
          const label = dish.ingredients[i];
          const taken = takeAll || SHOP_TAKEN[home] === true || (SHOP_TAKEN[home] ?? []).includes(label) || (SHOP_PARTIAL[label] ?? []).includes(dish.name);
          const isMoved = Boolean(moved) && moved.label === label && moved.from === home;
          add(isMoved ? moved.to : home, label, isMoved ? { movedFrom: home } : {}, { dish: dish.name, day, slot, taken });
        });
      }
    }
  }
  for (const item of [...SHOP_MANUAL, ...extra]) {
    add(item.store, item.label, { manual: true, conflict: item.conflict }, { taken: takeAll });
  }
  const all = [...lines.values()];
  if (!added) all.sort((a, b) => a.label.localeCompare(b.label, "fr"));
  const sections = SECTION_KEYS.map((key) => {
    const mine = all.filter((line) => line.store === key);
    return { key, todo: mine.filter((line) => lineState(line) !== "true"), done: mine.filter((line) => lineState(line) === "true") };
  }).filter((section) => section.todo.length + section.done.length);
  return {
    added,
    sections,
    left: sections.reduce((n, s) => n + s.todo.length, 0),
    taken: sections.reduce((n, s) => n + s.done.length, 0),
  };
};

const lineState = (line) => {
  const taken = line.sources.filter((s) => s.taken).length;
  if (taken === line.sources.length) return "true";
  return taken ? "mixed" : "false";
};

const uniqueDishes = (sources) => [...new Set(sources.map((s) => s.dish))];
const shopMeta = (line) => {
  if (line.manual) return "Ajouté à la main";
  const names = uniqueDishes(line.sources);
  const left = uniqueDishes(line.sources.filter((s) => !s.taken));
  const had = uniqueDishes(line.sources.filter((s) => s.taken));
  if (left.length && had.length) return `Reste pour ${left.join(", ")} · déjà pris pour ${had.join(", ")}`;
  if (names.length === 1) return line.sources.length > 1 ? `${names[0]} · ${line.sources.length} repas` : names[0];
  return `${names.length} plats · ${names.join(", ")}`;
};

const shopRow = (line) => {
  const state = lineState(line);
  return `              <li class="shoprow${state === "true" ? " shoprow--done" : ""}">
                <button class="shopcheck" type="button" role="checkbox" aria-checked="${state}">
                  <span class="pickrow__box">${icon(state === "mixed" ? "minus" : "check")}</span>
                  <span class="shopcheck__main">
                    <span class="shopcheck__label">${line.label}${SHOP_PENDING.includes(line.label) ? pendingMark : ""}${line.conflict ? conflictFlag(line.conflict) : ""}</span>
                    <span class="shopcheck__meta">${shopMeta(line)}</span>${line.movedFrom ? `
                    <span class="shopcheck__meta">Déplacé depuis ${STORES[line.movedFrom]}</span>` : ""}
                  </span>
                </button>
                <button class="iconbtn" type="button" aria-haspopup="dialog" aria-label="Options pour ${line.label}">${icon("ellipsis")}</button>
              </li>`;
};

// takenVues : les écrans où les articles pris restent affichés (tous sauf « masque »).
const shopSection = ({ key, todo, done }, id, takenVues) => {
  const name = storeName(key);
  if (!todo.length) {
    return `          <section class="shopsection shopsection--done">
            <h2 class="shopsection__title">
              <button class="shopsection__toggle" type="button" aria-expanded="false">
                <span class="shopsection__name">${icon("check")}${name}</span>
                <span class="shopsection__count">Tout est pris · ${done.length}</span>
                ${icon("chevron-down")}
              </button>
            </h2>
          </section>`;
  }
  return `          <section class="shopsection" aria-labelledby="${id}">
            <h2 class="shopsection__title" id="${id}">
              <span class="shopsection__name">${icon(key ? "store" : "ban")}${name}</span>
              <span class="shopsection__count">${todo.length} à acheter</span>
            </h2>
            <ul class="shoplist">
${todo.map(shopRow).join("\n")}
            </ul>${done.length ? `
            <div class="shoptaken"${only(takenVues)}>
              <h3 class="sectionlabel">Pris · ${done.length}</h3>
              <ul class="shoplist">
${done.map(shopRow).join("\n")}
              </ul>
            </div>` : ""}
          </section>`;
};

const SHOP_LIST_VUES = "liste masque article ajout";
const SHOP_TAKEN_VUES = "liste article ajout deplace conflit";
const SHOP_FULL_VUES = `${SHOP_LIST_VUES} deplace conflit`;

const shopGrid = (shop, vues, prefix) => `          <div class="shopgrid"${only(vues)}>
${shop.sections.map((section) => shopSection(section, `${prefix}-${section.key ?? "sans"}`, SHOP_TAKEN_VUES)).join("\n")}
          </div>`;

const shopAdd = ({ vues, value = "", store = null }) => `          <form class="shopadd${value ? " shopadd--filled" : ""}" aria-label="Ajouter un article"${only(vues)}>
            <div class="ingredient ingredient--new">
              ${icon("plus")}
              <input class="input" type="text" value="${value}" placeholder="Ajouter un article" aria-label="Nouvel article" autocomplete="off" enterkeyhint="done">
              ${storeButton("Magasin du nouvel article", store)}${value ? `
              <button class="iconbtn iconbtn--add" type="submit" aria-label="Ajouter ${value}">${icon("check")}</button>` : ""}
            </div>
          </form>`;

const SHOP = buildShop();
const SHOP_AFTER_MOVE = buildShop({ moved: SHOP_MOVED });
const SHOP_WITH_CONFLICT = buildShop({ extra: [SHOP_CONFLICT] });
const SHOP_ALL_TAKEN = buildShop({ takeAll: true });
// La pastille « articles à acheter » de toutes les pages vient de ce calcul.
if (SHOP.left !== SHOP_LEFT) throw new Error(`La liste d'exemple compte ${SHOP.left} articles à acheter, la pastille en annonce ${SHOP_LEFT}.`);

const EGGS = SHOP.sections.flatMap((s) => [...s.todo, ...s.done]).find((line) => line.label === SHOP_MOVED.label);

// Fiche d'un article : pour quels plats, et dans quel magasin cette fois-ci.
const articleSheet = ({ vues }) => `    <div class="scrim"${only(vues)}></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="article-titre"${only(vues)}>
      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="article-titre">${EGGS.label}</h2>
          <p class="sheet__sub">${storeName(EGGS.store)} · ${plural(uniqueDishes(EGGS.sources).length, "plat", "plats")}</p>
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer">${icon("x")}</button>
      </header>
      <div class="sheet__body">
        <h3 class="sectionlabel">Pour</h3>
        <ul class="plainlist">
          ${EGGS.sources.map((s) => `<li><span>${s.dish}<small class="plainlist__sub">${s.slot[1]} ${s.day.de} ${s.day.num}</small></span><span class="plainlist__meta">${s.taken ? "Déjà pris" : "À acheter"}</span></li>`).join("\n          ")}
        </ul>
        <h3 class="sectionlabel" id="article-magasin">Magasin, pour cette fois</h3>
        <div class="optionlist" role="radiogroup" aria-labelledby="article-magasin">
          ${Object.entries(STORES).map(([key, label]) => `<button class="menu__item" type="button" role="radio" aria-checked="${key === EGGS.store}">${icon("store")}${label}${key === EGGS.store ? `<span class="menu__note">habituel</span>${icon("check", " menu__check")}` : ""}</button>`).join("\n          ")}
          <button class="menu__item" type="button" role="radio" aria-checked="false">${icon("ban")}Sans magasin</button>
        </div>
        <p class="hint">Le déplacement vaut pour cette liste seulement. Pour changer le magasin habituel, modifiez l'ingrédient dans le plat.</p>
      </div>
    </section>`;

/* ------------------------- Pas urgent et ordre des articles (ticket #137) */

/*
 * Chaque magasin a trois parts : à acheter (dans l'ordre retenu pour ce magasin), « Pas urgent »
 * (pour cette liste seulement), puis « Pris ». Deux récits de démonstration :
 *  - vues « ordre… » : le foyer ordonne le Supermarché pour la première fois ;
 *  - vues « pasurgent… » : cinq articles attendent, dont le thym, dans un magasin où tout le reste
 *    est pris, et le papier cadeau, dans « Sans magasin », à côté d'un doublon né d'un conflit.
 */
const LATER = [["supermarche", "Moutarde"], ["supermarche", "Sacs poubelle"], ["supermarche", "Vinaigre de vin"], ["marche", "Thym"], [null, "Papier cadeau"]];
const NEW_ITEM = { label: "Piles AAA", store: "supermarche" };

// later : [magasin, libellé][] mis en « Pas urgent » (et donc pas encore pris) ;
// order : par magasin, une fonction qui range les lignes dans l'ordre retenu.
const arrange = (shop, { later = [], order = {} } = {}) => {
  const isLater = (line) => later.some(([store, label]) => store === line.store && label === line.label);
  const sections = shop.sections.map(({ key, todo, done }) => {
    const all = [...todo, ...done]
      .sort((a, b) => (shop.added ? 0 : a.label.localeCompare(b.label, "fr")))
      .map((line) => (isLater(line) ? { ...line, later: true, sources: line.sources.map((s) => ({ ...s, taken: false })) } : line));
    const lines = order[key] ? order[key](all) : all;
    return {
      key,
      urgent: lines.filter((l) => !l.later && lineState(l) !== "true"),
      later: lines.filter((l) => l.later),
      done: lines.filter((l) => !l.later && lineState(l) === "true"),
    };
  });
  const sum = (part) => sections.reduce((n, s) => n + s[part].length, 0);
  return { sections, left: sum("urgent"), later: sum("later"), taken: sum("done") };
};
const toFront = (label) => (lines) => [...lines.filter((l) => l.label === label), ...lines.filter((l) => l.label !== label)];
const toBack = (label) => (lines) => [...lines.filter((l) => l.label !== label), ...lines.filter((l) => l.label === label)];

const SHOP_ORDER = arrange(SHOP);
const SHOP_ORDER_KEY = arrange(SHOP, { later: [["supermarche", "Vinaigre de vin"]], order: { supermarche: toFront("Pâtes") } });
const SHOP_LATER = arrange(SHOP_WITH_CONFLICT, { later: LATER });
const SHOP_PUT_BACK = arrange(SHOP_WITH_CONFLICT, { later: LATER.filter(([, label]) => label !== "Moutarde") });
// Après l'ordre retenu : un article jamais vu se place en fin de « à acheter », au-dessus de « Pas urgent ».
const SHOP_ADDED = arrange(buildShop({ extra: [NEW_ITEM] }), { later: [["supermarche", "Vinaigre de vin"]], order: { supermarche: (lines) => toBack(NEW_ITEM.label)(toFront("Pâtes")(lines)) } });

// Chaque compte reste d'un seul tenant : la ligne ne se coupe qu'entre deux comptes.
const listCount = (shop) => [`${shop.left} à acheter`, shop.later && plural(shop.later, "pas urgent", "pas urgents"), `${shop.taken} pris`].filter(Boolean).map((part) => part.replaceAll(" ", "&nbsp;")).join(" · ");
const shopLine = (line) => `<span class="shopcheck__main">
                    <span class="shopcheck__label">${line.label}${SHOP_PENDING.includes(line.label) ? pendingMark : ""}${line.conflict ? conflictFlag(line.conflict) : ""}</span>
                    <span class="shopcheck__meta">${shopMeta(line)}</span>
                  </span>`;

// Ligne ordinaire : toute la ligne coche ; une ligne « Pas urgent » a en plus « Remettre à acheter ».
const laterRow = (line, { fresh = false } = {}) => {
  const state = lineState(line);
  return `              <li class="shoprow${state === "true" ? " shoprow--done" : ""}${fresh ? " shoprow--new" : ""}">
                <button class="shopcheck" type="button" role="checkbox" aria-checked="${state}">
                  <span class="pickrow__box">${icon(state === "mixed" ? "minus" : "check")}</span>
                  ${shopLine(line)}
                </button>${line.later ? `
                <button class="iconbtn" type="button" aria-label="Remettre ${line.label} à acheter">${icon("arrow-up-to-line")}</button>` : ""}
                <button class="iconbtn" type="button" aria-haspopup="dialog" aria-label="Options pour ${line.label}">${icon("ellipsis")}</button>
              </li>`;
};

// Sans glisser : un appui sur la poignée ouvre ce menu (même geste que pour un ingrédient).
const gripMenu = (line) => `
                <div class="menu shopmenu" role="menu" aria-label="Déplacer ${line.label}">
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-up")}Monter</button>
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-down")}Descendre</button>
                  <button class="menu__item" type="button" role="menuitem">${line.later ? `${icon("arrow-up-to-line")}Remettre à acheter` : `${icon("arrow-down-to-line")}Passer en pas urgent`}</button>
                </div>`;

// Ligne en mode « Ordonner » : elle ne coche plus ; la poignée, à droite, est la seule prise.
// state : "lifted" (au doigt ou à la souris), "key" (saisie au clavier), "menu" (menu ouvert).
const orderRow = (line, hint, state = "") => `              <li class="shoprow shoprow--order${state === "lifted" ? " shoprow--lifted" : ""}${state === "key" ? " shoprow--key" : ""}">
                ${shopLine(line).replace('class="shopcheck__main"', 'class="shopcheck__main shoprow__body"')}
                <button class="iconbtn shoprow__grip" type="button" aria-haspopup="menu" aria-label="Déplacer ${line.label}" aria-describedby="${hint}"${state === "menu" ? ' aria-expanded="true"' : ""}${state === "key" ? ' aria-pressed="true"' : ""}>${icon("grip-vertical")}</button>${state === "menu" ? gripMenu(line) : ""}
              </li>`;

const takenBlock = (done, name) => `
            <div class="shoptaken">
              <h3 class="sectionlabel">Pris · ${done.length}</h3>
              <ul class="shoplist" aria-label="Pris · ${name}">
${done.map(laterRow).join("\n")}
              </ul>
            </div>`;

// « Pas urgent », hors du mode Ordonner : replié par défaut, avec les noms en aperçu.
const laterBlock = (later, id, open) => `
            <div class="shoplater${open ? " shoplater--open" : ""}">
              <h3 class="shoplater__head">
                <button class="shoplater__toggle" type="button" aria-expanded="${open}" aria-controls="${id}-pasurgent">
                  <span class="shoplater__title">${icon("arrow-down-to-line")}Pas urgent · ${later.length}</span>
                  <span class="shoplater__preview">${later.map((l) => l.label).join(", ")}</span>
                  ${icon("chevron-down")}
                </button>
              </h3>${open ? `
              <ul class="shoplist" id="${id}-pasurgent" aria-label="Pas urgent">
${later.map((line) => laterRow(line)).join("\n")}
              </ul>` : ""}
            </div>`;

/*
 * Une section de magasin, avec ses trois parts. o.laterOpen : « Pas urgent » déplié ;
 * o.fresh : libellé(s) tout juste ajouté(s) ou remis ; o.ordering : mode Ordonner, avec
 * { drag : libellé en cours de glissement vers « Pas urgent », menu : libellé dont le menu est
 * ouvert, key : libellé saisi au clavier, status : texte annoncé }.
 */
const section137 = ({ key, urgent, later, done }, id, o = {}) => {
  const name = storeName(key);
  const ord = o.ordering;
  if (!urgent.length && !ord) {
    const count = later.length ? plural(later.length, "pas urgent", "pas urgents") : `Tout est pris · ${done.length}`;
    return `          <section class="shopsection shopsection--done">
            <h2 class="shopsection__title">
              <button class="shopsection__toggle" type="button" aria-expanded="false">
                <span class="shopsection__name">${icon("check")}${name}</span>
                <span class="shopsection__count">${count}</span>
                ${icon("chevron-down")}
              </button>
            </h2>
          </section>`;
  }
  const head = ord
    ? `            <div class="shopsection__title">
              <h2 class="shopsection__heading" id="${id}"><span class="shopsection__name">${icon("arrow-up-down")}Ordre · ${name}</span></h2>
              <button class="btn btn--primary shopsection__done" type="button">Terminé</button>
            </div>`
    : `            <div class="shopsection__title">
              <h2 class="shopsection__heading" id="${id}">
                <span class="shopsection__name">${icon(key ? "store" : "ban")}${name}</span>
                <span class="shopsection__count">${urgent.length} à acheter</span>
              </h2>
              <button class="btn btn--ghost shopsection__order" type="button" aria-label="Ordonner les articles, ${name}">${icon("arrow-up-down")}<span class="shopsection__orderlabel">Ordonner</span></button>
            </div>`;
  if (!ord) {
    return `          <section class="shopsection" aria-labelledby="${id}">
${head}
            <ul class="shoplist" aria-label="À acheter · ${name}">
${urgent.map((line) => laterRow(line, { fresh: [o.fresh].flat().includes(line.label) })).join("\n")}
            </ul>${later.length ? laterBlock(later, id, o.laterOpen) : ""}${done.length ? takenBlock(done, name) : ""}
          </section>`;
  }
  const hint = `${id}-aide`;
  const stateOf = (line) => (line.label === ord.menu ? "menu" : line.label === ord.key ? "key" : "");
  const dragged = ord.drag ? [...urgent, ...later].find((l) => l.label === ord.drag) : null;
  const laterRows = later.filter((l) => l !== dragged);
  return `          <section class="shopsection shopsection--ordering" aria-labelledby="${id}">
${head}
            <p class="shophint" id="${hint}"${ord.status ? ' hidden' : ""}>Glissez un article par sa poignée, ou touchez-la pour le monter ou le descendre. Cet ordre sera repris à vos prochaines courses dans ce magasin.</p>${ord.status ? `
            <p class="shophint shophint--live" role="status">${ord.status}</p>` : ""}
            <ul class="shoplist" aria-label="À acheter · ${name}">
${urgent.filter((l) => l !== dragged).map((line) => orderRow(line, hint, stateOf(line))).join("\n")}
            </ul>
            <h3 class="sectionlabel shoplater__label">${icon("arrow-down-to-line")}Pas urgent${laterRows.length ? ` · ${laterRows.length}` : ""}</h3>${laterRows.length ? `
            <ul class="shoplist" aria-label="Pas urgent · ${name}">
${laterRows.map((line) => orderRow(line, hint, stateOf(line))).join("\n")}
            </ul>` : ""}${dragged ? `
            <div class="dropzone dropzone--over">
              <ul class="shoplist">
${orderRow(dragged, hint, "lifted")}
              </ul>
              <p class="dropzone__text">Lâchez : «&nbsp;${dragged.label}&nbsp;» passe en pas urgent</p>
            </div>` : laterRows.length ? "" : `
            <p class="dropzone">${icon("arrow-down-to-line")}Glissez ici ce qui peut attendre</p>`}${done.length ? `
            <p class="shophint">Pris · ${done.length} : cachés pendant le rangement, ils gardent leur place.</p>` : ""}
            <button class="btn btn--link shopsection__reset" type="button">Revenir à l'ordre alphabétique</button>
          </section>`;
};

const grid137 = (shop, vue, prefix, o = {}) => `          <div class="shopgrid"${only(vue)}>
${shop.sections.map((s) => section137(s, `${prefix}-${s.key ?? "sans"}`, s.key === "supermarche" ? o : { laterOpen: o.laterOpen, fresh: o.fresh })).join("\n")}
          </div>`;

// Fiche d'un article : « Passer en pas urgent » ou « Remettre à acheter » vient en premier,
// au-dessus de ce qui existe (pour quels plats, magasin pour cette fois).
const sheetLine = (shop, label) => shop.sections.flatMap((s) => [...s.urgent, ...s.later, ...s.done]).find((l) => l.label === label);
const sheet137 = ({ vues, line, id, extra = "" }) => `    <div class="scrim"${only(vues)}></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="${id}-titre"${only(vues)}>
      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="${id}-titre">${line.label}</h2>
          <p class="sheet__sub">${storeName(line.store)}${line.later ? " · pas urgent" : line.manual ? " · Ajouté à la main" : ` · ${plural(uniqueDishes(line.sources).length, "plat", "plats")}`}</p>
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer">${icon("x")}</button>
      </header>
      <div class="sheet__body">
        ${line.later
          ? `<button class="btn btn--outline btn--block" type="button">${icon("arrow-up-to-line")}Remettre à acheter</button>`
          : `<button class="btn btn--outline btn--block" type="button">${icon("arrow-down-to-line")}Passer en pas urgent</button>`}
        <p class="hint sheet__note">${line.later ? "Pas urgent pour cette liste seulement : la prochaine fois, l'article reviendra à acheter." : "L'article attend en bas du magasin, sans compter dans « à acheter ». Pour cette liste seulement."}</p>
        ${line.manual ? `<label class="sectionlabel sheet__label" for="${id}-nom">Nom de l'article</label>
        <div class="inline-create">
          <input class="input" id="${id}-nom" type="text" value="${line.label}" autocomplete="off" enterkeyhint="done">
          <button class="btn btn--outline" type="button" aria-disabled="true">Renommer</button>
        </div>
        <p class="hint">Ajouté à la main.</p>` : `<h3 class="sectionlabel">Pour</h3>
        <ul class="plainlist">
          ${line.sources.map((s) => `<li><span>${s.dish}<small class="plainlist__sub">${s.slot[1]} ${s.day.de} ${s.day.num}</small></span><span class="plainlist__meta">${line.later ? "Pas urgent" : s.taken ? "Déjà pris" : "À acheter"}</span></li>`).join("\n          ")}
        </ul>`}
        <h3 class="sectionlabel" id="${id}-magasin">Magasin${line.manual ? "" : ", pour cette fois"}</h3>
        <div class="optionlist" role="radiogroup" aria-labelledby="${id}-magasin">
          ${Object.entries(STORES).map(([key, label]) => `<button class="menu__item" type="button" role="radio" aria-checked="${key === line.store}">${icon("store")}${label}${key === line.store ? `${line.manual ? "" : `<span class="menu__note">habituel</span>`}${icon("check", " menu__check")}` : ""}</button>`).join("\n          ")}
          <button class="menu__item" type="button" role="radio" aria-checked="false">${icon("ban")}Sans magasin</button>
        </div>
        ${line.manual ? "" : `<p class="hint">Le déplacement vaut pour cette liste seulement. Pour changer le magasin habituel, modifiez l'ingrédient dans le plat.</p>`}${extra}${line.manual ? `
        <button class="btn btn--danger btn--block sheet__delete" type="button">Supprimer l'article</button>` : ""}
      </div>
    </section>`;

const VUES_137 = [
  ["article-urgent", "Article à acheter"],
  ["pasurgent", "Pas urgent"],
  ["pasurgent-ouvert", "Pas urgent ouvert"],
  ["article-pasurgent", "Article pas urgent"],
  ["remis", "Remis à acheter"],
  ["ordre", "Ordonner"],
  ["ordre-glisser", "Glisser"],
  ["ordre-menu", "Sans glisser"],
  ["ordre-clavier", "Clavier"],
  ["ordre-retenu", "Ordre retenu"],
  ["ajoute", "Article ajouté"],
];
const LATER_VUES = "pasurgent pasurgent-ouvert article-pasurgent";
const VUES_137_ALL = VUES_137.map(([v]) => v).join(" ");
// Pour chaque vue : la liste affichée (compteur du titre, pastille de l'onglet).
const SHOP_137 = [
  ["article-urgent ordre ordre-glisser ordre-menu", SHOP_ORDER],
  [`${LATER_VUES}`, SHOP_LATER],
  ["remis", SHOP_PUT_BACK],
  ["ordre-clavier ordre-retenu", SHOP_ORDER_KEY],
  ["ajoute", SHOP_ADDED],
];

const main137 = () => `
          <!-- Ticket #137 : la fiche d'un article à acheter, avec « Passer en pas urgent » -->
${grid137(SHOP_ORDER, "article-urgent", "aru")}

          <!-- Ticket #137 : « Pas urgent », replié par défaut, avec les noms en aperçu -->
${grid137(SHOP_LATER, "pasurgent article-pasurgent", "pu")}
${grid137(SHOP_LATER, "pasurgent-ouvert", "puo", { laterOpen: true })}
${grid137(SHOP_PUT_BACK, "remis", "rem", { laterOpen: true, fresh: "Moutarde" })}

          <!-- Ticket #137 : mode Ordonner, un magasin à la fois -->
${grid137(SHOP_ORDER, "ordre", "ord", { ordering: {} })}
${grid137(SHOP_ORDER, "ordre-glisser", "gli", { ordering: { drag: "Vinaigre de vin" } })}
${grid137(SHOP_ORDER, "ordre-menu", "men", { ordering: { menu: "Sacs poubelle" } })}
${grid137(SHOP_ORDER_KEY, "ordre-clavier", "cla", { ordering: { key: "Pâtes", status: "«&nbsp;Pâtes&nbsp;» saisi, première place sur 11. Flèches pour déplacer, Espace pour poser, Échap pour annuler." } })}
${grid137(SHOP_ORDER_KEY, "ordre-retenu", "ret")}

          <!-- Ticket #137 : un article jamais vu arrive en fin de « à acheter » -->
${grid137(SHOP_ADDED, "ajoute", "add", { fresh: NEW_ITEM.label })}`;

/* ------------------------------------------------- Articles réguliers (ticket #163) */

/*
 * Ce que le foyer rachète souvent, chacun avec son magasin, dans l'ordre choisi par le foyer
 * (celui du tour de la maison). Le panneau « Articles réguliers » s'ouvre sur la liste de courses :
 * on coche ce qui manque, puis « Ajouter 4 articles ». La gestion est un écran à part, reguliers.html.
 * La liste de démonstration montre les trois cas d'un article déjà présent : à acheter (Œufs, Pâtes),
 * pas urgent (Moutarde), déjà pris (Lait).
 */
const REGULARS = [
  ["Lait", "supermarche"],
  ["Yaourts nature", "supermarche"],
  ["Œufs", "bio"],
  ["Compotes", "bio"],
  ["Céréales", "supermarche"],
  ["Pâtes", "supermarche"],
  ["Café", "bio"],
  ["Thé", null],
  ["Moutarde", "supermarche"],
  ["Papier toilette", "supermarche"],
  ["Savon", "supermarche"],
  ["Lessive", "supermarche"],
].map(([label, store]) => ({ label, store }));
const REG_CHECKED = ["Yaourts nature", "Céréales", "Café", "Moutarde"];
const REG_LATER = [["supermarche", "Moutarde"]];

const SHOP_REG = arrange(buildShop({ added: true }), { later: REG_LATER });
// Après l'ajout : trois lignes nouvelles, à la fin de leur magasin ; la moutarde, déjà là, revient à acheter.
const SHOP_REG_ADDED = arrange(buildShop({ added: true, extra: REGULARS.filter((r) => REG_CHECKED.includes(r.label) && r.label !== "Moutarde") }));

// Où en est l'article dans la liste de courses, quel que soit son magasin : "todo", "later", "taken" ou null.
const regularState = ({ label }) => {
  const line = sheetLine(SHOP_REG, label);
  if (!line) return [null];
  return [line.later ? "later" : lineState(line) === "true" ? "taken" : "todo", line];
};

const REG_STATE_TEXT = { later: "pas urgent dans la liste", taken: "déjà pris" };
const regularRow = (item, { checked, withStore }) => {
  const [state, line] = regularState(item);
  // Déjà à acheter : rien à cocher, la ligne le dit et n'est pas une case.
  if (state === "todo") {
    return `          <li class="pickrow pickrow--listed">
            <span class="pickrow__listed">${icon("shopping-basket")}</span>
            <span class="pickrow__main pickrow__main--stack">
              <span class="pickrow__name">${item.label}</span>
              <span class="pickrow__note">Déjà à acheter${withStore || line.store !== item.store ? ` · ${storeName(line.store)}` : ""}</span>
            </span>
          </li>`;
  }
  const note = [withStore && storeName(item.store), state && (checked ? "reviendra à acheter" : REG_STATE_TEXT[state])].filter(Boolean).join(" · ");
  return `          <li>
            <button class="pickrow" type="button" role="checkbox" aria-checked="${checked}">
              <span class="pickrow__box">${icon("check")}</span>
              <span class="pickrow__main pickrow__main--stack">
                <span class="pickrow__name">${item.label}</span>${note ? `
                <span class="pickrow__note">${capitalize(note)}</span>` : ""}
              </span>
            </button>
          </li>`;
};

const regularsHead = (id, manage) => `      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="${id}-titre">Articles réguliers</h2>
          <p class="sheet__sub">Cochez ce qui manque à la maison.</p>
        </div>${manage ? `
        <a class="btn btn--ghost sheet__manage" href="reguliers.html" aria-label="Gérer les articles réguliers">Gérer</a>` : ""}
        <button class="iconbtn" type="button" aria-label="Fermer">${icon("x")}</button>
      </header>`;

// byStore : variante groupée par magasin (choix 2), dans l'ordre des magasins du foyer.
const regularsPanel = ({ vues, id, checked = [], byStore = false }) => {
  const rows = (items) => items.map((item) => regularRow(item, { checked: checked.includes(item.label), withStore: !byStore })).join("\n");
  return `    <div class="scrim"${only(vues)}></div>
    <section class="sheet sheet--tall" role="dialog" aria-modal="true" aria-labelledby="${id}-titre"${only(vues)}>
${regularsHead(id, true)}
      <div class="sheet__body">${byStore
    ? SECTION_KEYS.map((key) => [key, REGULARS.filter((r) => r.store === key)]).filter(([, items]) => items.length).map(([key, items]) => `
        <h3 class="sectionlabel" id="${id}-${key ?? "sans"}">${storeName(key)}</h3>
        <ul class="pick" aria-labelledby="${id}-${key ?? "sans"}">
${rows(items)}
        </ul>`).join("")
    : `
        <ul class="pick" aria-label="Articles réguliers">
${rows(REGULARS)}
        </ul>`}
      </div>
      <footer class="sheet__foot">
        <button class="btn btn--primary btn--wide" type="button"${checked.length ? "" : ' aria-disabled="true"'}>${checked.length ? `Ajouter ${plural(checked.length, "article", "articles")}` : "Ajouter"}</button>
      </footer>
    </section>`;
};

const regularsEmpty = ({ vues }) => `    <div class="scrim"${only(vues)}></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="reg-vide-titre"${only(vues)}>
${regularsHead("reg-vide", false).replace("Cochez ce qui manque à la maison.", "Ce que vous rachetez souvent.")}
      <div class="sheet__body">
        <div class="empty empty--plain">
          <span class="empty__mark">${icon("repeat")}</span>
          <h3 class="empty__title">Pas encore d'article régulier</h3>
          <p class="empty__text">Notez une fois ce que vous rachetez souvent&nbsp;: lait, yaourts, céréales… Avant les courses, vous n'aurez plus qu'à cocher ce qui manque.</p>
          <a class="btn btn--primary" href="reguliers.html?vue=vide">${icon("plus")}Créer ma liste</a>
        </div>
      </div>
    </section>`;

// Fiche d'un article : le rendre régulier, ou dire qu'il l'est déjà.
const makeRegular = (line) => `
        <h3 class="sectionlabel">Article régulier</h3>
        <button class="btn btn--outline btn--block" type="button">${icon("repeat")}Ajouter aux articles réguliers</button>
        <p class="hint sheet__note">Pour le retrouver chaque fois que vous faites le point, rangé à ${storeName(line.store)}. Cette liste ne change pas.</p>`;
const alreadyRegular = `
        <h3 class="sectionlabel">Article régulier</h3>
        <div class="regularline">${icon("repeat")}<span>Déjà dans vos articles réguliers</span><a class="btn btn--ghost" href="reguliers.html" aria-label="Gérer les articles réguliers">Gérer</a></div>`;

// Les deux commandes sous le champ d'ajout. « Importer une liste » existe déjà dans l'application (#140).
const shopActions = (vues) => `          <div class="shopactions"${only(vues)}>
            <button class="btn btn--ghost" type="button" aria-haspopup="dialog">${icon("repeat")}Articles réguliers</button>
            <button class="btn btn--ghost" type="button" aria-haspopup="dialog">${icon("list-plus")}Importer une liste</button>
          </div>`;

const VUES_163 = [
  ["reguliers-entree", "Réguliers : l'entrée"],
  ["reguliers", "Réguliers"],
  ["reguliers-coches", "Réguliers cochés"],
  ["reguliers-magasins", "Variante par magasin"],
  ["reguliers-ajoutes", "Réguliers ajoutés"],
  ["reguliers-vide", "Aucun régulier"],
  ["article-regulier", "Rendre régulier"],
  ["article-rendu", "Rendu régulier"],
  ["article-deja-regulier", "Déjà régulier"],
];
const VUES_163_ALL = VUES_163.map(([v]) => v).join(" ");
const REG_BEHIND = "reguliers reguliers-coches reguliers-magasins reguliers-vide article-regulier article-deja-regulier";
const SHOP_163 = [
  [VUES_163_ALL.replace(" reguliers-ajoutes", ""), SHOP_REG],
  ["reguliers-ajoutes", SHOP_REG_ADDED],
];

const main163 = () => `
          <!-- Ticket #163 : articles réguliers ; la liste est dans l'ordre d'ajout (#158) -->
${grid137(SHOP_REG, SHOP_163[0][0], "reg")}
${grid137(SHOP_REG_ADDED, "reguliers-ajoutes", "rega", { fresh: REG_CHECKED })}`;

/* --------------------------------- Accès rapide à un magasin (ticket #276) */

/*
 * Trois variantes, sur la même liste : quatre magasins et « Sans magasin ». Le marché est tout pris,
 * le supermarché a trois articles pas urgents, la boulangerie n'a aucun article dans la liste.
 *  - A, « barre » : une pastille par magasin, sous le pouce ; un appui y saute, la liste reste entière ;
 *  - B, « filtre… » : la même barre, mais un appui n'affiche que ce magasin ;
 *  - C, « replie… » : chaque magasin se replie en une ligne.
 */
const EMPTY_STORE = "Boulangerie";
const LATER_276 = LATER.filter(([store]) => store === "supermarche");
const SHOP_276 = arrange(buildShop({ added: true }), { later: LATER_276 });
// Une liste réduite à certaines lignes, avec ses comptes.
const pickLines = (shop, keep) => {
  const parts = ["urgent", "later", "done"];
  const sections = shop.sections
    .map((s) => ({ key: s.key, ...Object.fromEntries(parts.map((part) => [part, s[part].filter((line) => keep(line, s))])) }))
    .filter((s) => parts.some((part) => s[part].length));
  const sum = (part) => sections.reduce((n, s) => n + s[part].length, 0);
  return { sections, left: sum("urgent"), later: sum("later"), taken: sum("done") };
};
const SHOP_ONE = pickLines(SHOP_276, (line, s) => s.key === "supermarche");
const SEARCHED = "pa";
const plain = (text) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const SHOP_SEARCHED = pickLines(SHOP_276, (line) => plain(line.label).includes(SEARCHED));
// La boucherie finie : tout y est pris.
const SHOP_BUTCHER = (() => {
  const sections = SHOP_276.sections.map((s) => (s.key !== "boucherie" ? s : {
    ...s, urgent: [], done: [...s.urgent, ...s.done].map((line) => ({ ...line, sources: line.sources.map((x) => ({ ...x, taken: true })) })),
  }));
  const moved = SHOP_276.sections.find((s) => s.key === "boucherie").urgent.length;
  return { sections, left: SHOP_276.left - moved, later: SHOP_276.later, taken: SHOP_276.taken + moved };
})();

const slug = (key) => key ?? "sans";
const FILTER_VUES = ["filtre", ...SHOP_276.sections.map((s) => `filtre-${slug(s.key)}`)];
const FILTER_ALL = FILTER_VUES.join(" ");
const FOLD_VUES = "replie replie-tout";
const VUES_276 = [
  ["barre", "A · Barre des magasins"],
  ["filtre", "B · Tous"],
  ...SHOP_276.sections.map((s) => [`filtre-${slug(s.key)}`, `B · ${storeName(s.key)}`]),
  ["filtre-fini", "B · Magasin fini"],
  ["replie", "C · Magasins repliés"],
  ["replie-tout", "C · Tout replié"],
  ["cherche", "Recherche"],
  ["seul", "Un seul magasin"],
];
const VUES_276_ALL = VUES_276.map(([v]) => v).join(" ");
const SHOP_276_COUNTS = [
  [`barre ${FILTER_ALL} ${FOLD_VUES} cherche`, SHOP_276],
  ["filtre-fini", SHOP_BUTCHER],
  ["seul", SHOP_ONE],
];

// Le champ de recherche (#274) partage le haut de l'écran : il prend la ligne du bouton Magasins,
// comme dans Plats. Le même emplacement dans les trois variantes.
const shopTop276 = `
          <!-- Ticket #276 : la recherche d'un article (#274), puis les réglages de la liste -->
          <div class="shopsearch"${only(VUES_276_ALL)}>
            <div class="toolbar__row">${[[VUES_276_ALL.replace(" cherche", ""), ""], ["cherche", SEARCHED]].map(([vues, value]) => `
              <div class="shopsearch__field"${only(vues)}>
                ${searchField({ id: value ? "article-cherche" : "article-recherche", value, label: "Rechercher un article", pad: 16 })}
              </div>`).join("")}
              <a class="iconbtn toolbar__manage" href="magasins.html" aria-label="Gérer les magasins">${icon("store")}</a>
            </div>
            <div class="shoptools">
              <button class="chip" type="button" aria-pressed="false">Masquer les articles pris</button>
              <button class="btn btn--ghost shopfoldall" type="button" data-plier="tout"${only(FOLD_VUES)}>Tout replier</button>
            </div>
          </div>`;

const pillText276 = (s) => (s.urgent.length
  ? `${storeName(s.key)}<span class="storepill__count">${s.urgent.length}<span class="sr-only"> à acheter</span></span>`
  : `${icon("check")}${storeName(s.key)}<span class="sr-only">, ${s.later.length ? "rien d'urgent" : "tout est pris"}</span>`);
const pillClass = (s) => `chip storepill${s.urgent.length ? "" : " storepill--done"}`;

// A : des liens vers la section ; le magasin à l'écran porte aria-current.
const jumpBar = () => `          <nav class="storebar" aria-label="Aller à un magasin"${only("barre")}>
            <div class="storebar__pills">
${SHOP_276.sections.map((s) => `              <a class="${pillClass(s)}" href="#barre-${slug(s.key)}-magasin">${pillText276(s)}</a>`).join("\n")}
            </div>
          </nav>`;
// B : des boutons à bascule, un seul actif, « Tous » en premier.
const filterBar = (shop, vues, pressed) => `          <div class="storebar" role="group" aria-label="Afficher un magasin"${only(vues)}>
            <div class="storebar__pills">
              <button class="chip storepill" type="button" data-vers="filtre" aria-pressed="${pressed === "filtre"}">Tous<span class="storepill__count">${shop.left}<span class="sr-only"> à acheter</span></span></button>
${shop.sections.map((s) => `              <button class="${pillClass(s)}" type="button" data-vers="filtre-${slug(s.key)}" aria-pressed="${pressed === `filtre-${slug(s.key)}`}">${pillText276(s)}</button>`).join("\n")}
            </div>
          </div>`;

const taken276 = (done, name, search) => `
            <div class="shoptaken">
              <div class="shoptaken__head">
                <h3 class="sectionlabel">Pris · ${done.length}</h3>${search ? "" : `
                <button class="btn btn--ghost" type="button" aria-label="Vider les articles pris, ${name}">Vider</button>`}
              </div>
              <ul class="shoplist" aria-label="Pris · ${name}">
${done.map(laterRow).join("\n")}
              </ul>
            </div>`;
const rows276 = ({ urgent, later, done }, id, name, laterOpen, search) => `${urgent.length ? `
            <ul class="shoplist" aria-label="À acheter · ${name}">
${urgent.map((line) => laterRow(line)).join("\n")}
            </ul>` : ""}${later.length ? laterBlock(later, id, laterOpen) : ""}${done.length ? taken276(done, name, search) : ""}`;
const orderButton = (name, short) => `<button class="btn btn--ghost shopsection__order${short ? " shopsection__order--icon" : ""}" type="button" aria-label="Ordonner les articles, ${name}">${icon("arrow-up-down")}${short ? "" : `<span class="shopsection__orderlabel">Ordonner</span>`}</button>`;

// Une section telle qu'elle est dans l'application. o.open : le magasin fini est rouvert ;
// o.vues : la section ne s'affiche que dans ces vues ; o.plain : pas de repli (un seul magasin, recherche).
const section276 = (s, id, o = {}) => {
  const name = storeName(s.key);
  if (!s.urgent.length && !o.plain) {
    return `          <section class="shopsection shopsection--done" id="${id}-magasin"${only(o.vues)}>
            <h2 class="shopsection__title">
              <button class="shopsection__toggle" type="button" aria-expanded="${Boolean(o.open)}">
                <span class="shopsection__name">${icon("check")}${name}</span>
                <span class="shopsection__count">Tout est pris · ${s.done.length}</span>
                ${icon("chevron-down")}
              </button>
            </h2>${o.open ? taken276(s.done, name) : ""}
          </section>`;
  }
  return `          <section class="shopsection" id="${id}-magasin" aria-labelledby="${id}"${only(o.vues)}>
            <div class="shopsection__title">
              <h2 class="shopsection__heading" id="${id}">
                <span class="shopsection__name">${icon(s.key ? "store" : "ban")}${name}</span>
                <span class="shopsection__count">${s.urgent.length ? `${s.urgent.length} à acheter` : "Tout est pris"}</span>
              </h2>
              ${s.urgent.length + s.later.length > 1 && !o.search ? orderButton(name) : ""}
            </div>${rows276(s, id, name, o.laterOpen, o.search)}
          </section>`;
};

// C : tout l'en-tête replie et déplie ; replié, il montre les premiers articles.
const foldSection = (s, id, open) => {
  const name = storeName(s.key);
  const count = s.urgent.length ? `${s.urgent.length} à acheter` : `Tout est pris · ${s.done.length}`;
  return `          <section class="shopsection shopsection--fold${s.urgent.length ? "" : " shopsection--done"}" aria-labelledby="${id}">
            <div class="shopsection__title">
              <h2 class="shopsection__heading" id="${id}">
                <button class="shopfold" type="button" aria-expanded="${open}" aria-controls="${id}-articles" data-plier="un">
                  ${icon("chevron-down")}
                  <span class="shopfold__main">
                    <span class="shopfold__name">${name}</span>${s.urgent.length ? `
                    <span class="shopfold__preview" aria-hidden="true">${s.urgent.map((l) => l.label).join(", ")}</span>` : ""}
                  </span>
                  <span class="shopsection__count">${count}</span>
                </button>
              </h2>
              ${s.urgent.length + s.later.length > 1 ? orderButton(name, true) : ""}
            </div>
            <div class="shopfold__body" id="${id}-articles"${open ? "" : " hidden"}>${rows276(s, id, name, false)}
            </div>
          </section>`;
};

const emptyStores = (vues) => `          <p class="shopnone"${only(vues)}>${icon("store")}<span>Aucun article pour ${EMPTY_STORE}.</span></p>`;
// B, sous la liste d'un seul magasin : ce qui reste ailleurs, et la suite.
const elsewhere = (shop) => shop.sections.filter((s) => s.urgent.length).map((s) => {
  const rest = shop.left - s.urgent.length;
  return `          <p class="shopelse"${only(`filtre-${slug(s.key)}`)}><span>${rest} à acheter dans les autres magasins</span><button class="btn btn--outline" type="button" data-vers="filtre">Tout voir</button></p>`;
}).join("\n");
// Magasin fini, qu'on vienne d'y cocher le dernier article ou qu'on l'ouvre : ce qui reste, et la suite.
const finished = (shop, key, vue) => {
  const at = shop.sections.findIndex((s) => s.key === key);
  const next = shop.sections.slice(at + 1).find((s) => s.urgent.length);
  return `          <div class="empty shopfinished"${only(vue)}>
            <span class="empty__mark">${icon("check")}</span>
            <h2 class="empty__title">${storeName(key)}&nbsp;: tout est pris</h2>
            <p class="empty__text">Il reste ${shop.left} articles à acheter dans les autres magasins.</p>
            <button class="btn btn--primary" type="button" data-vers="filtre-${slug(next.key)}">${storeName(next.key)} · ${next.urgent.length} à acheter</button>
            <button class="btn btn--link" type="button" data-vers="filtre">Voir tous les magasins</button>
          </div>`;
};

const main276 = () => `
          <!-- Ticket #276, variante A : la barre des magasins, sous le pouce ; un appui saute au magasin -->
${jumpBar()}
          <div class="shopgrid"${only("barre")}>
${SHOP_276.sections.map((s) => section276(s, `barre-${slug(s.key)}`)).join("\n")}
          </div>

          <!-- Ticket #276, variante B : la même barre n'affiche que le magasin choisi -->
${filterBar(SHOP_276, FILTER_ALL, "filtre")}
${filterBar(SHOP_BUTCHER, "filtre-fini", "filtre-boucherie")}
          <div class="shopgrid shopgrid--filter"${only(FILTER_ALL)}>
${SHOP_276.sections.map((s) => section276(s, `filtre-${slug(s.key)}-titre`, { vues: `filtre filtre-${slug(s.key)}` })).join("\n")}
          </div>
${elsewhere(SHOP_276)}
${finished(SHOP_276, "marche", "filtre-marche")}
${finished(SHOP_BUTCHER, "boucherie", "filtre-fini")}
          <div class="shopgrid shopgrid--one"${only("filtre-fini")}>
${section276(SHOP_BUTCHER.sections.find((s) => s.key === "boucherie"), "fini-boucherie")}
          </div>

          <!-- Ticket #276, variante C : chaque magasin se replie ; ici, la boucherie seule est ouverte -->
          <div class="shopgrid"${only("replie")}>
${SHOP_276.sections.map((s) => foldSection(s, `replie-${slug(s.key)}`, s.key === "boucherie")).join("\n")}
          </div>
          <div class="shopgrid"${only("replie-tout")}>
${SHOP_276.sections.map((s) => foldSection(s, `toutreplie-${slug(s.key)}`, false)).join("\n")}
          </div>
${emptyStores(`barre filtre ${FOLD_VUES}`)}

          <!-- Tickets #274 et #276 : pendant une recherche, tous les magasins, sans barre ni repli -->
          <div class="shopgrid"${only("cherche")}>
${SHOP_SEARCHED.sections.map((s) => section276(s, `cherche-${slug(s.key)}`, { plain: true, search: true, laterOpen: true })).join("\n")}
          </div>

          <!-- Ticket #276 : un seul magasin dans la liste, rien à choisir : les trois variantes sont pareilles -->
          <div class="shopgrid shopgrid--one"${only("seul")}>
${SHOP_ONE.sections.map((s) => section276(s, `seul-${slug(s.key)}`, { plain: true })).join("\n")}
          </div>
          <div class="storebar__space" aria-hidden="true"${only(`barre ${FILTER_ALL} filtre-fini`)}></div>`;

const shopCounts = [
  [`${SHOP_LIST_VUES} deplace`, SHOP.left],
  ["conflit", SHOP_WITH_CONFLICT.left],
  ...[...SHOP_137, ...SHOP_163, ...SHOP_276_COUNTS].map(([vues, shop]) => [vues, shop.left]),
];

const coursesMain = () => `${topbar({
  title: "Liste de courses",
  sub: [
    "<span>Du sam. 19 au ven. 25 décembre</span>",
    `<span${only(`${SHOP_LIST_VUES} deplace`)}>${SHOP.left} à acheter · ${SHOP.taken} pris</span>`,
    `<span${only("conflit")}>${SHOP_WITH_CONFLICT.left} à acheter · ${SHOP_WITH_CONFLICT.taken} pris</span>`,
    `<span${only("vide")}>Rien à acheter</span>`,
    `<span${only("termine")}>${SHOP_ALL_TAKEN.taken} articles, tous pris</span>`,
    ...[...SHOP_137, ...SHOP_163, ...SHOP_276_COUNTS].map(([vues, shop]) => `<span${only(vues)}>${listCount(shop)}</span>`),
  ],
  actionsComment: "gestion des magasins",
  actions: `            <a class="btn btn--outline" href="magasins.html">${icon("store")}Magasins</a>`,
  conflicts: [[`conflit ${LATER_VUES} remis`, CONFLICT_COUNT]],
})}

        <main class="content">
          <!-- Ajout à la main : un libellé, un magasin facultatif (même geste que pour un ingrédient) -->
${shopAdd({ vues: `${SHOP_FULL_VUES.replace(" ajout", "")} vide termine ${VUES_137_ALL} ${VUES_163_ALL} barre filtre filtre-sans ${FOLD_VUES} cherche` })}
          <!-- Ticket #276, variante B : l'article ajouté va dans le magasin affiché ; seul magasin de la liste : le même -->
${SHOP_276.sections.filter((s) => s.key).map((s) => shopAdd({ vues: `filtre-${s.key}${s.key === "boucherie" ? " filtre-fini" : ""}${s.key === "supermarche" ? " seul" : ""}`, store: s.key })).join("\n")}
${shopAdd({ vues: "ajout", value: "Piles AAA", store: "supermarche" })}
${shopActions(`${VUES_163_ALL} ${VUES_276_ALL}`)}
${shopTop276}

          <div class="shoptools"${only(`${SHOP_FULL_VUES} ${VUES_137_ALL} ${VUES_163_ALL}`)}>
            <button class="chip" type="button" aria-pressed="false"${only(`${SHOP_TAKEN_VUES} ${VUES_137_ALL} ${VUES_163_ALL}`)}>Masquer les articles pris</button>
            <button class="chip" type="button" aria-pressed="true"${only("masque")}>${icon("check")}Masquer les articles pris</button>
            <a class="iconbtn toolbar__manage" href="magasins.html" aria-label="Gérer les magasins">${icon("store")}</a>
          </div>

          <!-- Une section par magasin, dans l'ordre choisi par le foyer ; « Sans magasin » en dernier.
               Une section où tout est pris se replie d'elle-même. -->
${shopGrid(SHOP, SHOP_LIST_VUES, "liste")}

          <!-- Œufs déplacés vers le marché, pour cette fois : la section Marché se rouvre -->
${shopGrid(SHOP_AFTER_MOVE, "deplace", "deplace")}

          <!-- Un article ajouté à la main, modifié des deux côtés : le doublon porte la mention de conflit -->
${shopGrid(SHOP_WITH_CONFLICT, "conflit", "conflit")}
${main137()}
${main163()}
${main276()}

          <!-- Aucun repas prévu, aucun article ajouté -->
          <div class="empty"${only("vide")}>
            <span class="empty__mark">${icon("shopping-basket")}</span>
            <h2 class="empty__title">Rien à acheter pour l'instant</h2>
            <p class="empty__text">La liste se remplit toute seule avec les ingrédients des repas des sept prochains jours. Vous pouvez aussi y ajouter un article à la main.</p>
            <a class="btn btn--primary" href="semaine.html">${icon("calendar-days")}Prévoir un repas</a>
          </div>

          <!-- Tout est coché -->
          <div class="empty"${only("termine")}>
            <span class="empty__mark">${icon("check")}</span>
            <h2 class="empty__title">Tout est pris</h2>
            <p class="empty__text">Les ${SHOP_ALL_TAKEN.taken} articles de la semaine sont cochés. La liste se complétera si le menu change.</p>
            <button class="btn btn--outline" type="button">Revoir les articles pris</button>
          </div>
        </main>`;

const courses = () =>
  htmlPage({
    title: "Liste de courses",
    comment: `
Liste de courses des sept jours affichés, calculée à partir des repas. Une
section par magasin, dans l'ordre choisi par le foyer ; « Sans magasin » à la
fin. Une ligne par libellé et par magasin, avec les plats concernés. Articles
à cocher, ajout à la main, déplacement vers un autre magasin pour cette fois.

  ?vue=liste|masque|article|deplace|ajout|conflit|vide|termine

Ticket #137 : « Pas urgent » et ordre des articles, magasin par magasin.

  ?vue=article-urgent|pasurgent|pasurgent-ouvert|article-pasurgent|remis
       |ordre|ordre-glisser|ordre-menu|ordre-clavier|ordre-retenu|ajoute

Ticket #163 : articles réguliers, cochés quand ils manquent à la maison. Leur
gestion est dans reguliers.html.

  ?vue=reguliers-entree|reguliers|reguliers-coches|reguliers-magasins
       |reguliers-ajoutes|reguliers-vide|article-regulier|article-rendu
       |article-deja-regulier

Ticket #276 : accès rapide à un magasin, trois variantes à choisir, avec la
recherche d'un article (#274). A : barre ; B : filtre… ; C : replie…

  ?vue=barre|filtre|filtre-marche|filtre-supermarche|filtre-boucherie
       |filtre-bio|filtre-sans|filtre-fini|replie|replie-tout|cherche|seul
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["masque", "Pris masqués"],
      ["article", "Article"],
      ["deplace", "Déplacé"],
      ["ajout", "Ajout"],
      ["conflit", "Conflit"],
      ["vide", "Vide"],
      ["termine", "Tout est pris"],
      ...VUES_137,
      ...VUES_163,
      ...VUES_276,
    ],
    body: `${shell({ page: "courses", behind: `article article-urgent article-pasurgent ${REG_BEHIND}`, counts: shopCounts, conflicts: [[`conflit ${LATER_VUES} remis`, CONFLICT_COUNT]], main: coursesMain() })}

${articleSheet({ vues: "article" })}

${sheet137({ vues: "article-urgent", line: sheetLine(SHOP_ORDER, "Moutarde"), id: "urgent" })}

${sheet137({ vues: "article-pasurgent", line: sheetLine(SHOP_LATER, "Moutarde"), id: "pasurgent" })}

${regularsPanel({ vues: "reguliers", id: "reg" })}

${regularsPanel({ vues: "reguliers-coches", id: "reg-coches", checked: REG_CHECKED })}

${regularsPanel({ vues: "reguliers-magasins", id: "reg-magasins", checked: REG_CHECKED, byStore: true })}

${regularsEmpty({ vues: "reguliers-vide" })}

${sheet137({ vues: "article-regulier", line: sheetLine(SHOP_REG, "Sacs poubelle"), id: "rendre", extra: makeRegular(sheetLine(SHOP_REG, "Sacs poubelle")) })}

${sheet137({ vues: "article-deja-regulier", line: sheetLine(SHOP_REG, "Pâtes"), id: "deja", extra: alreadyRegular })}

${toast({ vues: "reguliers-ajoutes", text: `${REG_CHECKED.length} articles ajoutés à la liste.`, action: "Annuler" })}

${toast({ vues: "article-rendu", text: "«&nbsp;Sacs poubelle&nbsp;» ajouté aux articles réguliers.", action: "Annuler" })}

${toast({ vues: "pasurgent", text: "Moutarde passe en pas urgent, pour cette liste.", action: "Annuler" })}

${toast({ vues: "ordre-retenu", text: "Ordre retenu pour Supermarché.", action: "Annuler" })}

${toast({ vues: "deplace", text: "Œufs déplacés vers Marché, pour cette fois.", action: "Annuler" })}`,
  });

/* -------------------------------------------------------------------- Magasins */

const storeCount = (key) => DISHES.reduce((n, d) => n + storesOf(d).filter((s) => s === key).length, 0);
const ingredientsIn = (key) => plural(storeCount(key), "ingrédient", "ingrédients", "Aucun ingrédient");

// state : "dragging" (ligne soulevée), "menu" (Monter / Descendre).
const storeRow = (key, { vues, state } = {}) => {
  const name = STORES[key];
  return `            <li${only(vues)}>
              <div class="catrow catrow--sortable${state === "dragging" ? " catrow--dragging" : ""}">
                <button class="iconbtn ingredient__grip" type="button" aria-label="Déplacer ${name}"${state === "menu" ? ' aria-haspopup="menu" aria-expanded="true"' : ""}>${icon("grip-vertical")}</button>
                <span class="catrow__name"><span class="catrow__label">${name}</span><span class="catrow__count">${ingredientsIn(key)}</span></span>
                <button class="iconbtn" type="button" aria-label="Renommer ${name}">${icon("pencil")}</button>
                <button class="iconbtn" type="button" aria-label="Supprimer ${name}">${icon("trash-2")}</button>${state === "menu" ? `
                <div class="menu" role="menu" aria-label="Déplacer ${name}">
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-up")}Monter</button>
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-down")}Descendre</button>
                </div>` : ""}
              </div>
            </li>`;
};

const storeEditor = (key, vues) => `            <li${only(vues)}>
              <form class="cateditor" aria-label="Renommer le magasin ${STORES[key]}">
                <div class="field">
                  <label class="label" for="magasin-nom">Nom</label>
                  <input class="input" id="magasin-nom" type="text" value="${STORES[key]}" autocomplete="off" enterkeyhint="done">
                </div>
                <div class="cateditor__foot">
                  <span class="cateditor__actions">
                    <button class="btn btn--outline" type="button">Annuler</button>
                    <button class="btn btn--primary" type="submit">Enregistrer</button>
                  </span>
                </div>
              </form>
            </li>`;

// Toujours en fin de liste, ni déplaçable ni supprimable.
const noStoreRow = `            <li>
              <div class="catrow catrow--fixed">
                <span class="catrow__name"><span class="catrow__label">Sans magasin</span><span class="catrow__count">${ingredientsIn(null)}</span></span>
                <span class="catrow__fixed">Toujours en dernier</span>
              </div>
            </li>`;

const STORE_LIST_VUES = "liste renommer deplacer suppression suppression-reguliers";

const magasinsMain = () => {
  const keys = Object.keys(STORES);
  // Écran « reordonner » : la boucherie remonte avant le supermarché.
  const dragged = ["marche", "boucherie", "supermarche", "bio"];
  return `${topbar({
    title: "Magasins",
    back: `
            <a class="backlink" href="courses.html">${icon("arrow-left")}Liste de courses</a>`,
    sub: ["<span>La liste de courses suit cet ordre&nbsp;: rangez vos magasins dans celui de votre tournée.</span>"],
    actionsComment: "aucune action d'en-tête",
    actions: "",
  })}

        <main class="content narrow">
          <ul class="catlist catlist--sortable" aria-label="Magasins, dans l'ordre de la liste de courses"${only(STORE_LIST_VUES)}>
${keys
  .map((key) => {
    if (key === "bio") return `${storeRow(key, { vues: "liste deplacer suppression suppression-reguliers" })}\n${storeEditor(key, "renommer")}`;
    if (key === "boucherie") return `${storeRow(key, { vues: "liste renommer suppression suppression-reguliers" })}\n${storeRow(key, { vues: "deplacer", state: "menu" })}`;
    return storeRow(key);
  })
  .join("\n")}
${noStoreRow}
          </ul>

          <!-- Glissement en cours : la boucherie a quitté la troisième place -->
          <ul class="catlist catlist--sortable" aria-label="Magasins, dans l'ordre de la liste de courses"${only("reordonner")}>
${dragged.map((key) => storeRow(key, { state: key === "boucherie" ? "dragging" : "" })).join("\n")}
${noStoreRow}
          </ul>

          <!-- Aucun magasin : rien n'est prérempli -->
          <div class="empty"${only("vide")}>
            <span class="empty__mark">${icon("store")}</span>
            <h2 class="empty__title">Pas encore de magasin</h2>
            <p class="empty__text">Créez les magasins où vous faites vos courses&nbsp;: la liste sera rangée par magasin. Sans magasin, tous les articles restent dans une seule liste.</p>
          </div>

          <form class="catadd">
            <div class="field">
              <label class="label" for="magasin-nouveau">Nouveau magasin</label>
              <input class="input" id="magasin-nouveau" type="text" placeholder="Ex. Fromager" autocomplete="off" enterkeyhint="done">
            </div>
            <button class="btn btn--primary" type="submit">${icon("plus")}Ajouter</button>
          </form>
          <p class="hint catadd__hint"${only(`${STORE_LIST_VUES} reordonner`)}>Il s'ajoute en fin de liste, avant «&nbsp;Sans magasin&nbsp;». Glissez la poignée pour le déplacer, ou touchez-la pour «&nbsp;Monter / Descendre&nbsp;».</p>
        </main>`;
};

const magasins = () =>
  htmlPage({
    title: "Magasins",
    comment: `
Gestion des magasins du foyer : liste dans l'ordre de la tournée (c'est l'ordre
des sections de la liste de courses), création, renommage, réordonnancement,
suppression avec confirmation chiffrée. Aucun magasin prérempli.

  ?vue=liste|renommer|reordonner|deplacer|suppression|suppression-reguliers|vide
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["renommer", "Renommer"],
      ["reordonner", "Glisser"],
      ["deplacer", "Menu déplacer"],
      ["suppression", "Supprimer"],
      ["suppression-reguliers", "Supprimer, avec réguliers"],
      ["vide", "Aucun magasin"],
    ],
    body: `${shell({ page: "courses", main: magasinsMain() })}

${confirmDialog({ vues: "suppression", id: "suppression", title: "Supprimer le magasin «&nbsp;Magasin bio&nbsp;»&nbsp;?", text: `Ses ${ingredientsIn("bio")} passeront «&nbsp;Sans magasin&nbsp;», dans vos plats comme dans la liste de courses. Aucun plat ni ingrédient n'est supprimé.`, confirm: "Supprimer" })}

${confirmDialog({ vues: "suppression-reguliers", id: "suppression-reg", title: "Supprimer le magasin «&nbsp;Magasin bio&nbsp;»&nbsp;?", text: `Ses ${ingredientsIn("bio")} et ses ${REGULARS.filter((r) => r.store === "bio").length} articles réguliers passeront «&nbsp;Sans magasin&nbsp;», dans vos plats comme dans la liste de courses. Aucun plat, ingrédient ni article régulier n'est supprimé.`, confirm: "Supprimer" })}`,
  });

/* ------------------------------------------- Gestion des articles réguliers (#163) */

const NEW_REGULAR = { label: "Miel", store: "bio" };

// state : "dragging", "menu", "new" (tout juste ajouté) ; même ligne que celle d'un magasin.
const regularManageRow = ({ label, store }, { vues, state } = {}) => `            <li${only(vues)}>
              <div class="catrow catrow--sortable${state === "dragging" ? " catrow--dragging" : ""}${state === "new" ? " catrow--new" : ""}">
                <button class="iconbtn ingredient__grip" type="button" aria-haspopup="menu" aria-label="Déplacer ${label}"${state === "menu" ? ' aria-expanded="true"' : ""}>${icon("grip-vertical")}</button>
                <span class="catrow__name"><span class="catrow__label">${label}</span><span class="catrow__count">${storeName(store)}</span></span>
                <button class="iconbtn" type="button" aria-label="Modifier ${label}">${icon("pencil")}</button>
                <button class="iconbtn" type="button" aria-label="Supprimer ${label}">${icon("trash-2")}</button>${state === "menu" ? `
                <div class="menu" role="menu" aria-label="Déplacer ${label}">
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-up")}Monter</button>
                  <button class="menu__item" type="button" role="menuitem">${icon("arrow-down")}Descendre</button>
                </div>` : ""}
              </div>
            </li>`;

// Nom et magasin se changent ensemble, sur place. open : choix du magasin ouvert.
const regularEditor = ({ label, store }, { vues, id, open = false }) => `            <li${only(vues)}>
              <form class="cateditor" aria-label="Modifier ${label}">
                <div class="field">
                  <label class="label" for="${id}-nom">Nom</label>
                  <input class="input" id="${id}-nom" type="text" value="${label}" autocomplete="off" enterkeyhint="done">
                </div>
                <div class="field regularstore">
                  <span class="label" aria-hidden="true">Magasin</span>
                  <button class="input regularstore__btn" type="button" aria-haspopup="dialog"${open ? ' aria-expanded="true"' : ""} aria-label="Magasin de ${label} : ${store ? STORES[store] : "aucun"}">${icon("store")}<span>${storeName(store)}</span>${icon("chevron-down")}</button>${open ? storePicker(id, label, store) : ""}
                </div>
                <div class="cateditor__foot">
                  <span class="cateditor__actions">
                    <button class="btn btn--outline" type="button">Annuler</button>
                    <button class="btn btn--primary" type="submit">Enregistrer</button>
                  </span>
                </div>
              </form>
            </li>`;

const regularAdd = ({ vues, value = "", store = null, error = "", done = "" }) => `          <form class="shopadd${value ? " shopadd--filled" : ""}" aria-label="Ajouter un article régulier"${only(vues)}>
            <div class="ingredient ingredient--new">
              ${icon("plus")}
              <input class="input" type="text" value="${value}" placeholder="Ajouter un article régulier" aria-label="Nouvel article régulier" autocomplete="off" enterkeyhint="done"${error ? ' aria-invalid="true" aria-describedby="regulier-erreur"' : ""}>
              ${storeButton("Magasin du nouvel article régulier", store)}${value ? `
              <button class="iconbtn iconbtn--add" type="submit" aria-label="Ajouter ${value}">${icon("check")}</button>` : ""}
            </div>${error ? `
            <p class="field-error shopadd__note" id="regulier-erreur" role="alert">${icon("circle-alert")}<span>${error}</span></p>` : ""}${done ? `
            <p class="hint shopadd__note" role="status">${done}</p>` : ""}
          </form>`;

const REG_LABEL = "Articles réguliers, dans l'ordre du foyer";
const REG_SAME = "liste ajout doublon";
const reguliersMain = () => {
  const list = (vues, rows) => `          <ul class="catlist catlist--sortable" aria-label="${REG_LABEL}"${only(vues)}>
${rows.join("\n")}
          </ul>`;
  const rowsBut = (label, special) => REGULARS.map((r) => (r.label === label ? special(r) : regularManageRow(r)));
  // « reordonner » : le café remonte juste après les yaourts.
  const coffee = REGULARS.find((r) => r.label === "Café");
  const dragged = REGULARS.filter((r) => r !== coffee);
  dragged.splice(2, 0, coffee);
  return `${topbar({
    title: "Articles réguliers",
    back: `
            <a class="backlink" href="courses.html?vue=reguliers-entree">${icon("arrow-left")}Liste de courses</a>`,
    sub: ["<span>Ce que vous rachetez souvent. Rangez&#8209;les dans l'ordre où vous faites le tour de la maison.</span>"],
    actionsComment: "aucune action d'en-tête",
    actions: "",
  })}

        <main class="content narrow">
          <!-- Même champ que dans la liste de courses : Entrée ajoute et garde le curseur, pour enchaîner -->
${regularAdd({ vues: "liste modifier magasin reordonner deplacer supprime sans-magasin vide" })}
${regularAdd({ vues: "ajout", value: NEW_REGULAR.label, store: NEW_REGULAR.store })}
${regularAdd({ vues: "ajoute", store: NEW_REGULAR.store, done: "«&nbsp;Miel&nbsp;» ajouté à la fin de la liste." })}
${regularAdd({ vues: "doublon", value: "lait", store: "supermarche", error: "«&nbsp;Lait&nbsp;» est déjà dans vos articles réguliers." })}

${list(REG_SAME, REGULARS.map((r) => regularManageRow(r)))}

          <!-- Nouvel article : à la fin -->
${list("ajoute", [...REGULARS.map((r) => regularManageRow(r)), regularManageRow(NEW_REGULAR, { state: "new" })])}

          <!-- Nom et magasin modifiés sur place -->
${list("modifier", rowsBut("Céréales", (r) => regularEditor(r, { id: "regulier" })))}
${list("magasin", rowsBut("Céréales", (r) => regularEditor(r, { id: "regulier-mag", open: true })))}

          <!-- Ordre : glisser la poignée, ou la toucher pour « Monter / Descendre » -->
${list("reordonner", dragged.map((r) => regularManageRow(r, { state: r === coffee ? "dragging" : "" })))}
${list("deplacer", rowsBut("Yaourts nature", (r) => regularManageRow(r, { state: "menu" })))}

          <!-- Lessive supprimée : tout de suite, avec « Annuler » -->
${list("supprime", REGULARS.filter((r) => r.label !== "Lessive").map((r) => regularManageRow(r)))}

          <!-- Magasin bio supprimé : ses trois articles restent, « Sans magasin » -->
${list("sans-magasin", REGULARS.map((r) => regularManageRow(r.store === "bio" ? { ...r, store: null } : r)))}

          <div class="empty"${only("vide")}>
            <span class="empty__mark">${icon("repeat")}</span>
            <h2 class="empty__title">Pas encore d'article régulier</h2>
            <p class="empty__text">Ajoutez ce que vous rachetez souvent&nbsp;: lait, yaourts, céréales… Choisissez le magasin de chacun, une fois pour toutes.</p>
          </div>
        </main>`;
};

const reguliers = () =>
  htmlPage({
    title: "Articles réguliers",
    comment: `
Gestion des articles réguliers du foyer (ticket #163), ouverte depuis le panneau
« Articles réguliers » de la liste de courses : ajout, nom, magasin, ordre et
suppression. Modifier cet écran ne change rien à la liste de courses en cours.

  ?vue=liste|ajout|ajoute|doublon|modifier|magasin|reordonner|deplacer
       |supprime|sans-magasin|vide
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["ajout", "Ajout"],
      ["ajoute", "Ajouté"],
      ["doublon", "Déjà dans la liste"],
      ["modifier", "Modifier"],
      ["magasin", "Choix du magasin"],
      ["reordonner", "Glisser"],
      ["deplacer", "Menu déplacer"],
      ["supprime", "Supprimé"],
      ["sans-magasin", "Magasin supprimé"],
      ["vide", "Aucun article"],
    ],
    body: `${shell({ page: "courses", counts: [[null, SHOP_REG.left]], main: reguliersMain() })}

${toast({ vues: "supprime", text: "«&nbsp;Lessive&nbsp;» supprimé des articles réguliers.", action: "Annuler" })}`,
  });

/* ------------------------------------------------------------------ Historique */

const pastDish = (name) => {
  if (typeof name !== "string") return `<span class="hmeal__free">${icon("sticky-note")}${name.free}<span class="sr-only"> (texte libre)</span></span>`;
  return dishNamed(name) ? name : `${name} <span class="hmeal__gone">(plat supprimé)</span>`;
};

const pastMeal = (day, [slot, label]) => {
  const names = day.meals[slot] ?? [];
  const note = day.notes[slot];
  if (!names.length && !note) return `                  <span class="hmeal hmeal--none" aria-hidden="true"></span>`;
  return `                  <button class="hmeal" type="button" aria-haspopup="dialog">
                    <span class="hmeal__slot">${label}</span>
                    <span class="hmeal__dishes">${names.length ? names.map(pastDish).join(", ") : `<span class="hmeal__gone">Rien de prévu</span>`}${note ? `<span class="hmeal__note">${icon("message-square-text")}<span><span class="sr-only">Note : </span>${note}</span></span>` : ""}</span>
                  </button>`;
};

const pastWeek = (week, index) => `          <section class="hweek" aria-labelledby="semaine-${index}">
            <header class="hweek__head">
              <h2 class="hweek__title" id="semaine-${index}">${week.title}</h2>
              <p class="hweek__sub">${week.note ? `${week.note} · ` : ""}${plural(mealsIn(week), "repas", "repas")}</p>
            </header>
            <ul class="hdays">
${week.days.map((day) => `              <li class="hday">
                <span class="hday__date">${day.dow} ${day.num}<span class="sr-only"> ${day.month}</span></span>
                <div class="hday__meals">
${SLOTS.map((slot) => pastMeal(day, slot)).join("\n")}
                </div>
              </li>`).join("\n")}
            </ul>
          </section>`;

// Proposition : reprendre un repas passé dans un créneau des sept jours affichés.
const REPRISE = { title: "Dîner de mardi 15 décembre", dishes: ["Pâtes au pesto", "Salade verte"], note: "6 personnes, invités", day: "lun-21", slot: "diner" };
const dayLabel = (d) => (d.today ? "Aujourd'hui" : d.tomorrow ? "Demain" : `${d.name} ${d.num}`);
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const repriseSheet = ({ vues }) => `    <div class="scrim"${only(vues)}></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="reprise-titre"${only(vues)}>
      <span class="sheet__grabber" aria-hidden="true"></span>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="reprise-titre">${REPRISE.title}</h2>
          <p class="sheet__sub">${REPRISE.dishes.join(", ")}</p>
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer">${icon("x")}</button>
      </header>
      <div class="sheet__body">
        <p class="mealnote mealnote--read">${icon("message-square-text")}<span><span class="sr-only">Note : </span>${REPRISE.note}</span></p>
        <h3 class="sectionlabel" id="reprise-ou">Reprendre ce repas</h3>
        <ul class="slotpick" aria-labelledby="reprise-ou">
${DAYS.map((d) => `          <li>
            <span class="slotpick__day">${dayLabel(d)}<small>${sentence(pillText(d))}</small></span>
            <span class="chips">
              ${SLOTS.map(([slot, label, au]) => {
                const chosen = d.id === REPRISE.day && slot === REPRISE.slot;
                return `<button class="chip" type="button" aria-pressed="${chosen}" aria-label="Reprendre ${au} ${d.de} ${d.num}">${chosen ? icon("check") : ""}${label === "Déjeuner" ? "Déj." : label}</button>`;
              }).join("\n              ")}
            </span>
          </li>`).join("\n")}
        </ul>
        <p class="hint">Les plats s'ajoutent à ceux déjà prévus&nbsp;; un plat déjà présent n'est pas ajouté deux fois. La note, elle, reste au repas passé.</p>
      </div>
      <footer class="sheet__foot">
        <button class="btn btn--primary btn--wide" type="button">Ajouter au dîner de lundi 21</button>
      </footer>
    </section>`;

const historiqueMain = () => `${topbar({
  title: "Historique",
  sub: [`<span${only("liste reprise repris")}>Les repas déjà passés, du plus récent au plus ancien</span>`, `<span${only("vide")}>Aucun repas passé pour l'instant</span>`],
  actionsComment: "aucune action d'en-tête",
  actions: "",
})}

        <main class="content">
          <div class="hweeks"${only("liste reprise repris")}>
${HISTORY.map(pastWeek).join("\n")}
            <p class="hmore"><button class="btn btn--outline" type="button">Afficher les semaines précédentes</button></p>
          </div>

          <!-- Premiers jours d'utilisation -->
          <div class="empty"${only("vide")}>
            <span class="empty__mark">${icon("history")}</span>
            <h2 class="empty__title">L'historique se remplira tout seul</h2>
            <p class="empty__text">Chaque repas prévu y passe une fois sa journée terminée. Vous y retrouverez ce que vous avez cuisiné, semaine après semaine.</p>
            <a class="btn btn--outline" href="semaine.html">${icon("calendar-days")}Voir la semaine</a>
          </div>
        </main>`;

const historique = () =>
  htmlPage({
    title: "Historique",
    comment: `
Historique en lecture : les repas passés, regroupés par semaine du lundi au
dimanche, de la plus récente à la plus ancienne. Un plat supprimé depuis garde
son nom. Proposition à valider : toucher un repas permet de le reprendre dans
un créneau des sept jours affichés (écrans « reprise » et « repris »).

  ?vue=liste|reprise|repris|vide
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["reprise", "Reprendre"],
      ["repris", "Repris"],
      ["vide", "Vide"],
    ],
    body: `${shell({ page: "historique", behind: "reprise", main: historiqueMain() })}

${repriseSheet({ vues: "reprise" })}

${toast({ vues: "repris", text: "2 plats ajoutés au dîner de lundi 21.", action: "Voir" })}`,
  });

/* ------------------------------------------------------------ Conflits à trier */

// Trois cas : deux modifications du même élément, une suppression pendant une
// modification, un article de la liste de courses (ADR 0001, § 6.2).
const version = ({ label, value, meta, keep }) => `                <div class="version">
                  <span class="version__label">${label}</span>
                  <span class="version__value">${value}</span>
                  <span class="version__meta">${meta}</span>
                  <button class="btn btn--outline" type="button">${keep}</button>
                </div>`;

const noteValue = (text) => `<span class="noteline">${icon("message-square-text")}${text}</span>`;

const conflictCard = ({ vues, id, kind, title, text, versions, foot }) => `            <li class="conflict"${only(vues)} aria-labelledby="${id}">
              <div class="conflict__head">
                <span class="conflict__kind">${kind}</span>
                ${conflictFlag(CONFLICT)}
              </div>
              <h2 class="conflict__title" id="${id}">${title}</h2>
              <p class="conflict__text">${text}</p>
              <div class="versions">
${versions.map(version).join("\n")}
              </div>${foot ? `
              <div class="conflict__foot">
                ${foot}
              </div>` : ""}
            </li>`;

const CONFLICT_VUES = [["liste", CONFLICT_COUNT], ["resolu", CONFLICT_COUNT - 1], ["note", 2]];

const conflitsMain = () => `${topbar({
  title: "Conflits à trier",
  sub: [
    `<span${only("liste resolu note")}>Deux modifications faites en même temps&nbsp;: rien n'a été écrasé. Choisissez ce que vous gardez, quand vous voulez.</span>`,
    `<span${only("vide")}>Rien à trier</span>`,
  ],
  actionsComment: "aucune action d'en-tête",
  actions: "",
  conflicts: CONFLICT_VUES,
})}

        <main class="content narrow">
          <ul class="conflicts"${only("liste resolu")}>
${conflictCard({
  vues: "liste",
  id: "conflit-plat",
  kind: "Plat",
  title: "Gratin dauphinois",
  text: "Alex et vous avez renommé ce plat en même temps.",
  versions: [
    { label: "Version en place", value: "Gratin dauphinois", meta: "6 ingrédients · prévu au déjeuner de dimanche", keep: "Garder cette version" },
    { label: "Version d'Alex, mise de côté", value: "Gratin dauphinois de mamie", meta: "Le nom seul : ingrédients et repas restent sur l'autre version", keep: "Garder ce nom" },
  ],
  foot: `<button class="btn btn--link" type="button">Garder les deux plats</button>
                <a class="btn btn--link" href="plat.html?vue=conflit">Ouvrir la fiche</a>`,
})}
${conflictCard({
  id: "conflit-suppression",
  kind: "Plat",
  title: "Salade de lentilles",
  text: "Alex a supprimé ce plat pendant que vous y ajoutiez un ingrédient. Il a été conservé.",
  versions: [
    { label: "Votre version, conservée", value: "Salade de lentilles", meta: "7 ingrédients · prévu au déjeuner de lundi", keep: "Garder le plat" },
    { label: "Choix d'Alex", value: "Supprimer le plat", meta: "Il sera retiré du déjeuner de lundi", keep: "Supprimer le plat" },
  ],
})}
${conflictCard({
  id: "conflit-article",
  kind: "Liste de courses",
  title: "Papier cadeau",
  text: "Alex et vous avez modifié cet article en même temps.",
  versions: [
    { label: "Version en place", value: "Papier cadeau", meta: "Sans magasin · à acheter", keep: "Garder cette version" },
    { label: "Version d'Alex, mise de côté", value: "Papier cadeau doré", meta: "Sans magasin · à acheter", keep: "Garder cette version" },
  ],
  foot: `<button class="btn btn--link" type="button">Garder les deux articles</button>`,
})}
          </ul>

          <!-- Ticket #177 : la note d'un repas. Une seule par repas : pas de « Garder les deux ». -->
          <ul class="conflicts"${only("note")}>
${conflictCard({
  id: "conflit-note",
  kind: "Note d'un repas",
  title: "Dîner de jeudi 24 décembre",
  text: "Alex et vous avez modifié la note de ce repas en même temps.",
  versions: [
    { label: "Version en place", value: noteValue("6 personnes, invités"), meta: "Affichée dans Menus", keep: "Garder cette version" },
    { label: "Version d'Alex, mise de côté", value: noteValue("8 personnes, dont deux enfants"), meta: "Elle remplacera l'autre note", keep: "Garder cette version" },
  ],
  foot: `<a class="btn btn--link" href="semaine.html#jeu-24">Voir le repas</a>`,
})}
${conflictCard({
  id: "conflit-note-retiree",
  kind: "Note d'un repas",
  title: "Déjeuner de vendredi 25 décembre",
  text: "Alex a retiré la note de ce repas pendant que vous la modifiiez. Elle a été conservée.",
  versions: [
    { label: "Votre version, conservée", value: noteValue("8 personnes, menu à décider"), meta: "Affichée dans Menus", keep: "Garder la note" },
    { label: "Choix d'Alex", value: "Retirer la note", meta: "Les plats du repas ne changent pas", keep: "Retirer la note" },
  ],
  foot: `<a class="btn btn--link" href="semaine.html#ven-25">Voir le repas</a>`,
})}
          </ul>

          <div class="empty"${only("vide")}>
            <span class="empty__mark">${icon("check")}</span>
            <h2 class="empty__title">Aucun conflit à trier</h2>
            <p class="empty__text">Quand deux modifications se croisent, aucune n'est perdue&nbsp;: les deux versions apparaissent ici, et vous choisissez.</p>
          </div>
        </main>`;

const conflits = () =>
  htmlPage({
    title: "Conflits à trier",
    comment: `
Proposition pour l'écran vers lequel mène le compteur « conflits à trier » :
tous les conflits de synchronisation au même endroit, chacun avec ses deux
versions et les choix possibles. Rien n'est écrasé ni supprimé sans ce choix.

  ?vue=liste|resolu|note|vide
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: [
      ["liste", "Liste"],
      ["resolu", "Un conflit réglé"],
      ["note", "Note d'un repas"],
      ["vide", "Aucun conflit"],
    ],
    body: `${shell({ page: "conflits", conflicts: CONFLICT_VUES, main: conflitsMain() })}

${toast({ vues: "resolu", text: "«&nbsp;Gratin dauphinois&nbsp;» gardé, le doublon est supprimé.", action: "Annuler" })}`,
  });

/* ------------------------------------------------ Plats : mode Tableau (#102) */

// Utilisation de chaque plat : ses repas passés (historique) et prévus (semaine affichée).
const MONTH_NUM = { novembre: 11, décembre: 12 };
const USAGE = Object.fromEntries(DISHES.map((d) => [d.name, { count: 0, last: null, lastKey: 0, next: null }]));
for (const week of HISTORY) {
  for (const day of week.days) {
    for (const names of Object.values(day.meals)) {
      for (const name of names) {
        const u = typeof name === "string" ? USAGE[name] : undefined;
        if (!u) continue; // texte libre, ou plat supprimé depuis (« Tajine d'agneau »)
        u.count += 1;
        const key = MONTH_NUM[day.month] * 100 + day.num;
        if (key > u.lastKey) {
          u.lastKey = key;
          u.last = `${day.num} ${MONTH_SHORT[day.month]}`;
        }
      }
    }
  }
}
for (const day of DAYS) {
  for (const items of Object.values(day.meals)) {
    for (const item of items) {
      const u = item.name ? USAGE[item.name] : undefined;
      if (!u) continue;
      u.count += 1;
      u.next ??= `${day.num} déc.`;
    }
  }
}

// Noms proches : l'un prolonge l'autre (« Gratin dauphinois » / « … de mamie »). La règle
// exacte (casse, accents, distance d'édition) reste à fixer avec les développeurs.
const norm = (name) => name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const NEAR = new Set(
  DISHES.flatMap((a) => DISHES.filter((b) => a !== b && norm(b.name).startsWith(`${norm(a.name)} `)).flatMap((b) => [a.name, b.name])),
);

// Filtres de nettoyage, propres au mode Tableau. Un seul à la fois ; ils s'ajoutent à la recherche
// et aux autres filtres. Le nombre est celui des plats concernés parmi ceux affichés.
const CLEAN = [
  ["sans-categorie", "Sans catégorie", (d) => d.cats.length === 0],
  ["sans-ingredient", "Sans ingrédient", (d) => d.ingredients.length === 0],
  ["jamais", "Jamais planifié", (d) => USAGE[d.name].count === 0],
  ["proches", "Noms proches", (d) => NEAR.has(d.name)],
];
const cleanDishes = (key) => DISHES.filter(CLEAN.find(([k]) => k === key)[2]);

const TCOLS = ["nom", "type", "categories", "ingredients", "recette", "repas", "dernier"];
const THEAD = { nom: "Nom", type: "Type", categories: "Catégories", ingredients: "Ingrédients", recette: "Recette", repas: "Repas", dernier: "Dernier" };
const READONLY = ["repas", "dernier"];
const SORTS = {
  nom: (a, b) => a.name.localeCompare(b.name, "fr"),
  repas: (a, b) => USAGE[b.name].count - USAGE[a.name].count || a.name.localeCompare(b.name, "fr"),
};

const muted = (text) => `<span class="dcell__muted">${text}</span>`;
// Étiquette du tableau : le nom reste lu par les lecteurs d'écran quand il est masqué (1024 px).
const dtag = (key) => {
  const c = CATS[key];
  return `<span class="tag tag--${c.hue}" title="${c.label}">${icon(c.icon)}<span class="tag__label">${c.label}</span></span>`;
};
const conflictMark = (mention) => `<span class="dflag" title="Conflit · ${mention}">${icon("copy")}<span class="sr-only">Conflit · ${mention}</span></span>`;
const recipeHost = (url) => new URL(url).host;
const recipeLink = (url) => `<span class="dlink" title="${url}">${icon("external-link")}<span class="dlink__host">${recipeHost(url)}</span><span class="dlink__short" aria-hidden="true">Lien</span></span>`;
const cellError = (id, text) => `<p class="dcell__error" id="${id}" role="alert">${icon("circle-alert")}${text}</p>`;

// Contenu d'une cellule au repos.
const cellRest = (d, col, st) => {
  const cats = st.cats ?? d.cats;
  const u = USAGE[d.name];
  const url = RECIPE_OF[d.name];
  switch (col) {
    case "nom":
      return `<span class="dcell__text" title="${d.name}">${d.name}</span>${d.pending ? pendingMark : ""}${d.conflict ? conflictMark(d.conflict) : ""}`;
    case "type": {
      const k = courseOf(d);
      return `<span class="dcell__text${k === "plat" ? " dcell__text--default" : ""}">${COURSES[k]}</span>`;
    }
    case "categories":
      return cats.length ? `<span class="dtags">${cats.map(dtag).join("")}</span>` : muted("Aucune");
    case "ingredients":
      return `${d.ingredients.length ? `<span class="dcell__num">${d.ingredients.length}</span>` : muted("Aucun")}${icon("panel-right-open", " dcell__open")}`;
    case "recette":
      if (url) return recipeLink(url);
      return st.cell?.state === "hover" ? `<span class="dcell__add">${icon("plus")}Ajouter un lien</span>` : `<span class="dcell__muted"><span aria-hidden="true">—</span><span class="sr-only">Aucun lien</span></span>`;
    case "repas":
      return u.count ? `<span class="dcell__num">${u.count}</span>` : muted("0");
    default:
      if (u.last) return u.last;
      return u.next ? `<span class="dnext">${icon("calendar-days")}<span class="sr-only">Prévu le </span>${u.next}</span>` : muted("Jamais");
  }
};

// Contenu d'une cellule en cours d'édition (texte, choix unique, pastilles à bascule).
const cellEdit = (d, col, st, id) => {
  const c = st.cell;
  const error = c.state === "error";
  const errId = `${id}-erreur`;
  const invalid = error ? ` aria-invalid="true" aria-describedby="${errId}"` : "";
  if (col === "nom") {
    return `<input class="dcell__input" type="text" value="${c.value}" placeholder="Nom du plat" aria-label="Nom" autocomplete="off"${invalid}>${error ? cellError(errId, c.error) : ""}`;
  }
  if (col === "recette") {
    return `<input class="dcell__input" type="url" value="${c.value}" placeholder="https://…" aria-label="Lien de la recette" autocomplete="off" inputmode="url"${invalid}>${error ? cellError(errId, c.error) : ""}`;
  }
  if (col === "type") {
    const current = courseOf(d);
    return `${cellRest(d, col, st)}${icon("chevron-down", " dcell__caret")}
                  <div class="dpop" role="listbox" aria-label="Type de ${d.name}" aria-activedescendant="${id}-${current}">
                    ${Object.entries(COURSES).map(([k, label]) => `<div class="menu__item${k === current ? " is-focus" : ""}" id="${id}-${k}" role="option" aria-selected="${k === current}">${label}${k === current ? icon("check", " menu__check") : ""}</div>`).join("\n                    ")}
                  </div>`;
  }
  // Catégories : pastilles à bascule, enregistrées à la fermeture.
  const cats = st.cats ?? d.cats;
  return `${cellRest(d, col, st)}
                  <div class="dpop dpop--cats" role="group" aria-label="Catégories de ${d.name}">
                    <div class="chips">
                      ${Object.keys(CATS).map((key) => catChip(key, cats.includes(key))).join("\n                      ")}
                    </div>
                    <p class="dpop__keys"><kbd>Espace</kbd> coche ou décoche · <kbd>Entrée</kbd> enregistre · <kbd>Échap</kbd> annule</p>
                  </div>`;
};

// st : selected (ligne cochée), hover (ligne survolée), cats (catégories après une action en lot),
// cell : { col, state: hover | active | edit | error, value, error } — une cellule au plus par ligne.
const tableRow = (d, st, index, prefix) => {
  const id = `${prefix}-${index}`;
  const cls = ["drow", st.selected && "is-selected", st.hover && "is-hover", d.conflict && "drow--conflict"].filter(Boolean).join(" ");
  const cells = TCOLS.map((col) => {
    const c = st.cell?.col === col ? st.cell : null;
    const editing = c && (c.state === "edit" || c.state === "error");
    const classes = ["dcell", `dcell--${col}`, c && `is-${c.state}`].filter(Boolean).join(" ");
    const tag = col === "nom" ? 'th scope="row"' : "td";
    const attrs = `${READONLY.includes(col) ? ' aria-readonly="true"' : ""} tabindex="${c?.state === "active" ? 0 : -1}"`;
    const body = editing ? cellEdit(d, col, st, `${id}-${col}`) : cellRest(d, col, st);
    return `<${tag} class="${classes}"${attrs}>${body}</${tag.split(" ")[0]}>`;
  });
  return `<tr class="${cls}" aria-selected="${Boolean(st.selected)}">
                <td class="dcell dcell--check" tabindex="-1"><button class="dcheck" type="button" role="checkbox" aria-checked="${Boolean(st.selected)}" aria-label="Sélectionner ${d.name}" tabindex="-1"><span class="dcheck__box">${icon("check")}</span></button></td>
                ${cells.join("\n                ")}
              </tr>`;
};

const headCheck = (state, count) => `<button class="dcheck" type="button" role="checkbox" aria-checked="${state}" aria-label="Sélectionner les ${count} plats affichés" tabindex="-1"><span class="dcheck__box">${icon(state === "mixed" ? "minus" : "check")}</span></button>`;

const tableHead = (sort, check, count) => {
  const [key, dir] = sort ?? [];
  return `<tr>
                <th class="dth dth--check" scope="col">${headCheck(check, count)}</th>
                ${TCOLS.map((col) => {
                  const sorted = col === key;
                  const aria = sort ? (sorted ? ` aria-sort="${dir === "asc" ? "ascending" : "descending"}"` : "") : "";
                  const mark = sorted ? icon(dir === "asc" ? "arrow-up" : "arrow-down", " dth__sort") : icon("arrow-up-down", " dth__sort dth__sort--idle");
                  // Noms proches : les groupes imposent l'ordre, les en-têtes ne trient plus.
                  return `<th class="dth dth--${col}" scope="col"${aria}>${sort ? `<button class="dth__btn" type="button" tabindex="-1">${THEAD[col]}${mark}</button>` : `<span class="dth__btn">${THEAD[col]}</span>`}</th>`;
                }).join("\n                ")}
              </tr>`;
};

/*
 * Un tableau pour plusieurs vues : chaque ligne n'est écrite qu'une fois par état distinct, et
 * porte data-vue-only quand son état change d'une vue à l'autre. stateOf(d, vue) → st (tableRow).
 * groups : [titre, plats][] pour les noms proches (une ligne d'intitulé par groupe).
 */
const dishTable = ({ vues, prefix, dishes, groups, sort = ["nom", "asc"], stateOf = () => ({}), checkOf = () => "false" }) => {
  const variants = (render) => {
    const byKey = new Map();
    for (const vue of vues) {
      const html = render(vue);
      byKey.set(html, [...(byKey.get(html) ?? []), vue]);
    }
    return [...byKey].map(([html, list]) => (byKey.size === 1 ? html : html.replace(/^<tr/, `<tr${only(list.join(" "))}`)));
  };
  const rows = (list, offset) => list.flatMap((d, i) => variants((vue) => tableRow(d, stateOf(d, vue), offset + i, prefix)));
  const count = groups ? groups.reduce((n, [, list]) => n + list.length, 0) : dishes.length;
  const body = groups
    ? groups.flatMap(([title, list], g) => [`<tr class="dgroup"><th colspan="8" scope="rowgroup">${icon("copy")}${title}</th></tr>`, ...rows(list, g * 100)])
    : rows([...dishes].sort(SORTS[sort[0]]), 0);
  return `          <table class="dtable" role="grid" aria-label="Plats" aria-multiselectable="true" aria-rowcount="${count + 1}"${only(vues.join(" "))}>
            <colgroup>
              <col class="dcol--check">${TCOLS.map((col) => `<col class="dcol--${col}">`).join("")}
            </colgroup>
            <thead>
${variants((vue) => tableHead(groups ? null : sort, checkOf(vue), count)).map((tr) => `              ${tr}`).join("\n")}
            </thead>
            <tbody>
${body.map((tr) => `              ${tr}`).join("\n")}
            </tbody>
          </table>`;
};

const TABLE_VUES = [
  ["repos", "Au repos"],
  ["tri", "Tri par repas"],
  ["nom", "Nom en cours"],
  ["erreur-nom", "Nom vide"],
  ["type", "Type"],
  ["categories", "Catégories"],
  ["recette", "Recette"],
  ["erreur-lien", "Lien refusé"],
  ["panneau", "Ingrédients"],
  ["selection", "Sélection"],
  ["menu", "Ajouter une catégorie"],
  ["annuler", "Annuler"],
  ["nettoyage", "Sans ingrédient"],
  ["suppression", "Supprimer"],
  ["proches", "Noms proches"],
  ["rien", "Rien à nettoyer"],
];
// Vues qui montrent tous les plats, triés par nom.
const FULL_VUES = ["repos", "nom", "erreur-nom", "type", "categories", "recette", "erreur-lien", "panneau", "selection", "menu", "annuler"];
const BULK_VUES = ["selection", "menu", "annuler"];
// Sélection d'exemple : trois plats froids, auxquels on ajoute « Rapide » en lot.
const SELECTED = ["Bûche glacée", "Huîtres", "Salade verte"];
const NO_INGREDIENT = cleanDishes("sans-ingredient");

const fullState = (d, vue) => {
  const st = {};
  const at = (name, col, state, extra = {}) => {
    if (d.name === name) st.cell = { col, state, ...extra };
  };
  if (BULK_VUES.includes(vue) && SELECTED.includes(d.name)) st.selected = true;
  if (vue === "annuler" && SELECTED.includes(d.name)) st.cats = ["rapide", ...d.cats];
  if (vue === "repos") {
    if (d.name === "Croque-monsieur") st.hover = true;
    at("Croque-monsieur", "recette", "hover");
    at("Huîtres", "type", "active");
  }
  if (vue === "nom") at("Omelette aux champignons", "nom", "edit", { value: "Omelette aux cèpes" });
  if (vue === "erreur-nom") at("Quiche lorraine", "nom", "error", { value: "", error: "Donnez un nom au plat." });
  if (vue === "type") at("Huîtres", "type", "edit");
  if (vue === "categories") at("Pâtes au pesto", "categories", "edit");
  if (vue === "recette") at("Poulet rôti", "recette", "edit", { value: "https://carnet.example/poulet-roti" });
  if (vue === "erreur-lien") at("Tarte aux pommes", "recette", "error", { value: "ftp://recettes.example/tarte.pdf", error: "Seules les adresses web en http:// ou https:// sont acceptées." });
  if (vue === "panneau") at("Gratin dauphinois", "ingredients", "active");
  return st;
};

const tableToolbar = ({ vues, id, clean = null, counts = {} }) => `          <div class="toolbar toolbar--table"${only(vues)}>
            <div class="toolbar__row">
              ${searchField({ id, label: "Rechercher un plat", pad: 14 })}
              <a class="iconbtn toolbar__manage" href="categories.html" aria-label="Gérer les catégories">${icon("tags")}</a>
            </div>
            <div class="chips chips--scroll" role="group" aria-label="Filtrer par catégorie">
              ${filterChips("tous", 14)}
            </div>
            <div class="chips toolbar__line lg-only" role="group" aria-label="Filtrer par type">
              <button class="chip" type="button" aria-pressed="true">Tous</button>
              ${Object.values(COURSES).map((label) => `<button class="chip" type="button" aria-pressed="false">${label}s</button>`).join("\n              ")}
            </div>
            <div class="cleanrow lg-only" role="group" aria-labelledby="${id}-nettoyer">
              <span class="cleanrow__label" id="${id}-nettoyer">${icon("brush-cleaning")}À nettoyer</span>
              ${CLEAN.map(([key, label]) => {
                const n = counts[key] ?? cleanDishes(key).length;
                return `<button class="chip chip--clean" type="button" aria-pressed="${key === clean}">${label}<span class="chip__count">${n}<span class="sr-only"> ${n > 1 ? "plats" : "plat"}</span></span></button>`;
              }).join("\n              ")}
            </div>
          </div>`;

const resultLine = (vues, n, label) => `          <p class="resultline lg-only" role="status"${only(vues)}>${n} plats sur ${DISHES.length} · ${label} <button class="btn btn--link" type="button">Tout afficher</button></p>`;

// Ajouter une catégorie à la sélection : celles que portent déjà tous les plats choisis sont grisées.
const bulkCatMenu = (names) => {
  const picked = names.map(dishNamed);
  return `
                <div class="menu bulkmenu" role="menu" aria-label="Ajouter une catégorie">
                  ${Object.entries(CATS).map(([key, c]) => {
                    const n = picked.filter((d) => d.cats.includes(key)).length;
                    const all = n === picked.length;
                    return `<button class="menu__item" type="button" role="menuitem"${all ? ' aria-disabled="true"' : ""}>${icon(c.icon)}${c.label}${n ? `<span class="menu__note">${all ? `Déjà sur les ${n}` : `Déjà sur ${n}`}</span>` : ""}</button>`;
                  }).join("\n                  ")}
                </div>`;
};

const bulkBar = ({ vues, count, menuVues }) => `          <div class="bulkbar lg-only" role="toolbar" aria-label="Actions sur les ${count} plats sélectionnés"${only(vues)}>
            <button class="iconbtn" type="button" aria-label="Vider la sélection">${icon("x")}</button>
            <p class="bulkbar__count" aria-live="polite">${count} plats sélectionnés</p>
            <div class="bulkbar__actions">
              <div class="bulkbar__anchor">
${menuVues ? `                <button class="btn btn--outline" type="button" aria-haspopup="menu"${only(vues.split(" ").filter((v) => v !== menuVues).join(" "))}>Ajouter une catégorie</button>
                <button class="btn btn--outline" type="button" aria-haspopup="menu" aria-expanded="true"${only(menuVues)}>Ajouter une catégorie</button>
                <div${only(menuVues)}>${bulkCatMenu(SELECTED)}</div>` : `                <button class="btn btn--outline" type="button" aria-haspopup="menu">Ajouter une catégorie</button>`}
              </div>
              <button class="btn btn--outline" type="button" aria-haspopup="menu">Retirer une catégorie</button>
              <button class="btn btn--outline" type="button" aria-haspopup="menu">Définir le type</button>
              <!-- Place réservée à « Fusionner » (lot 2, hors de ce ticket) : à ne pas développer. -->
              <span class="bulkbar__slot" aria-hidden="true" title="Lot 2 : pas dans ce ticket">${icon("merge")}Fusionner</span>
              <button class="btn btn--ghost-danger" type="button">${icon("trash-2")}Supprimer</button>
            </div>
          </div>`;

const tableauMain = () => `${topbar({
  title: "Plats",
  sub: [`<span>${DISHES.length} plats</span>`, `<span>${Object.keys(CATS).length} catégories</span>`],
  actionsComment: "affichage (liste ou tableau), catégories et création",
  actions: platsActions("tableau"),
  conflicts: [[null, CONFLICT_COUNT]],
})}

        <main class="content">
${tableToolbar({ vues: [...FULL_VUES, "tri"].join(" "), id: "recherche" })}
${tableToolbar({ vues: "nettoyage suppression", id: "recherche-nettoyage", clean: "sans-ingredient" })}
${tableToolbar({ vues: "proches", id: "recherche-proches", clean: "proches" })}
${tableToolbar({ vues: "rien", id: "recherche-rien", clean: "sans-categorie", counts: { "sans-categorie": 0 } })}

          <!-- Sous 1024 px : pas de bascule, la liste habituelle -->
${dishList({ dishes: DISHES }).replace('class="dishlist"', 'class="dishlist sm-only"')}

          <!-- Tous les plats, triés par nom : repos, édition dans la cellule, panneau, sélection -->
${dishTable({ vues: FULL_VUES, prefix: "t", dishes: DISHES, stateOf: fullState, checkOf: (vue) => (BULK_VUES.includes(vue) ? "mixed" : "false") })}

          <!-- Tri par nombre de repas, du plus servi au moins servi -->
${dishTable({ vues: ["tri"], prefix: "tri", dishes: DISHES, sort: ["repas", "desc"] })}

          <!-- Filtre de nettoyage « Sans ingrédient » : tout le résultat est coché -->
${resultLine("nettoyage suppression", NO_INGREDIENT.length, "Sans ingrédient")}
${dishTable({ vues: ["nettoyage", "suppression"], prefix: "net", dishes: NO_INGREDIENT, stateOf: () => ({ selected: true }), checkOf: () => "true" })}

          <!-- Noms proches : regroupés, pour repérer les doublons (la fusion viendra au lot 2) -->
${resultLine("proches", cleanDishes("proches").length, "Noms proches")}
${dishTable({ vues: ["proches"], prefix: "pro", groups: [["Noms proches de «&nbsp;Gratin dauphinois&nbsp;»", cleanDishes("proches")]] })}

          <!-- Filtre de nettoyage sans résultat -->
          <div class="empty dempty lg-only"${only("rien")}>
            <span class="empty__mark">${icon("brush-cleaning")}</span>
            <h2 class="empty__title">Rien à nettoyer</h2>
            <p class="empty__text">Tous vos plats ont au moins une catégorie.</p>
            <button class="btn btn--outline" type="button">Voir tous les plats</button>
          </div>

          <!-- Dès qu'une ligne est cochée : collée en bas de l'écran pendant le défilement -->
${bulkBar({ vues: BULK_VUES.join(" "), count: SELECTED.length, menuVues: "menu" })}
${bulkBar({ vues: "nettoyage suppression", count: NO_INGREDIENT.length })}
        </main>

        <!-- Mobile : création à portée de pouce -->
        <a class="btn btn--primary fab" href="plat.html?vue=nouveau">${icon("plus")}Nouveau plat</a>`;

const tableau = () =>
  htmlPage({
    title: "Plats — Tableau",
    comment: `
Mode Tableau de l'écran Plats (ticket #102), à partir de 1024 px : un plat par
ligne, édition dans la cellule, sélection multiple et actions en lot, filtres
de nettoyage. Sous 1024 px, la bascule disparaît et la liste habituelle
s'affiche. Les états de survol et de focus sont figés pour la revue.

  ?vue=${TABLE_VUES.map(([k]) => k).join("|")}
  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    vues: TABLE_VUES,
    body: `${shell({ page: "plats", behind: "panneau suppression", fab: true, conflicts: [[null, CONFLICT_COUNT]], main: tableauMain() }).replace('<div class="main main--fab">', '<div class="main main--fab main--table">')}

${dishForm({ vues: "panneau", id: "panneau", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true }).replace('class="sheet sheet--full"', 'class="sheet sheet--full sheet--side"')}

${confirmDialog({ vues: "suppression", id: "suppression", title: `Supprimer ${NO_INGREDIENT.length} plats&nbsp;?`, text: `${NO_INGREDIENT.map((d) => `«&nbsp;${d.name}&nbsp;»`).join(" et ")} ne sont prévus dans aucun repas. Les repas déjà passés gardent leur nom dans l'historique.`, confirm: `Supprimer les ${NO_INGREDIENT.length} plats` }).replace('class="scrim scrim--top"', 'class="scrim scrim--top lg-only"').replace('class="dialog"', 'class="dialog lg-only"')}

${toast({ vues: "annuler", text: `«&nbsp;Rapide&nbsp;» ajoutée à ${SELECTED.length} plats.`, action: "Annuler" }).replace('class="toast"', 'class="toast toast--bulk"')}`,
  });

/* ------------------------------------------------------------------- Planche */

const frame = (kind, caption, src, label) => {
  const href = src.replace(/&/g, "&amp;");
  return `      <figure class="${kind}">
        <figcaption>${caption} <a href="${href}">Ouvrir</a></figcaption>
        <iframe src="${href}" title="${label}" loading="lazy"></iframe>
      </figure>`;
};
const row = (frames) => `    <div class="row">
${frames.map((f) => frame(...f)).join("\n")}
    </div>`;
const phone = (caption, src, label) => ["phone", caption, src, label];
const desktop = (caption, src, label) => ["desktop", caption, src, label];
const laptop = (caption, src, label) => ["laptop", caption, src, label];

const BOARD = [
  {
    id: "semaine",
    title: "Vue semaine — mobile, 375&nbsp;px",
    text: "Sept jours à partir d'aujourd'hui. Le ruban du haut reste visible au défilement : deux points par jour, déjeuner puis dîner, pleins quand le repas est prévu.",
    rows: [
      [
        phone("Thème clair", "semaine.html?theme=light", "Vue semaine, mobile, thème clair"),
        phone("Thème sombre", "semaine.html?theme=dark", "Vue semaine, mobile, thème sombre"),
      ],
    ],
  },
  {
    title: "Vue semaine — desktop, 1280&nbsp;px",
    text: "La semaine devient une table : un jour par ligne, déjeuner et dîner en colonnes. La navigation passe dans une barre latérale.",
    rows: [
      [desktop("Thème clair", "semaine.html?theme=light", "Vue semaine, desktop, thème clair")],
      [desktop("Thème sombre", "semaine.html?theme=dark", "Vue semaine, desktop, thème sombre")],
    ],
  },
  {
    title: "États de synchronisation",
    text: "En nominal, un simple nuage coché. Pendant une synchro, l'icône tourne sans rien déplacer. Hors ligne et en erreur, un bandeau explique ce qu'il advient des modifications, et les plats modifiés portent une petite flèche «&nbsp;en attente d'envoi&nbsp;». Quand la session a expiré, l'application reste utilisable : un bandeau propose de se reconnecter.",
    rows: [
      [
        phone("Synchro en cours", "semaine.html?theme=light&etat=synchro", "Vue semaine, synchronisation en cours"),
        phone("Hors ligne", "semaine.html?theme=light&etat=hors-ligne", "Vue semaine, hors ligne"),
        phone("Erreur (sombre)", "semaine.html?theme=dark&etat=erreur", "Vue semaine, erreur de synchronisation, thème sombre"),
        phone("Reconnexion requise", "semaine.html?theme=light&etat=reconnexion", "Vue semaine, reconnexion requise"),
      ],
      [desktop("Hors ligne — desktop", "semaine.html?theme=light&etat=hors-ligne", "Vue semaine, desktop, hors ligne")],
    ],
  },
  {
    title: "Deux repas, un seul, aucun",
    text: "Chaque jour peut avoir un déjeuner, un dîner, les deux ou aucun. Un créneau sans repas est un état normal : il est dit sobrement («&nbsp;Rien de prévu&nbsp;»), sans appel à l'action, et le «&nbsp;+&nbsp;» reste disponible en retrait. La semaine d'exemple contient les quatre cas ; sur desktop, ils sont tous visibles dans le cadre plus haut.",
    rows: [
      [
        phone("Déjeuner seul, dîner seul", "semaine.html?theme=light#lun-21", "Vue semaine, mobile, jours avec un seul repas"),
        phone("Aucun repas (vendredi)", "semaine.html?theme=light#jeu-24", "Vue semaine, mobile, jour sans repas"),
        phone("Thème sombre", "semaine.html?theme=dark#lun-21", "Vue semaine, mobile, jours avec un seul repas, thème sombre"),
      ],
    ],
  },
  {
    id: "repas",
    title: "Note et déplacement d'un repas (ticket #177)",
    text: "Le bouton «&nbsp;…&nbsp;» de chaque créneau ouvre un menu : la note et le déplacement. La note se place sous les plats, dans un encart ; elle peut aussi précéder le menu (vendredi midi). Pour déplacer, chaque case dit d'avance ce qui se passera : «&nbsp;Libre&nbsp;» ou «&nbsp;Échanger avec…&nbsp;».",
    rows: [
      [
        phone("Une note, un créneau à note seule", "semaine.html?theme=light#jeu-24", "Menus, notes de repas, mobile"),
        phone("Menu « … »", "semaine.html?theme=light&vue=menu#mer-23", "Menus, menu d'un repas"),
        phone("Ajouter une note", "semaine.html?theme=light&vue=note#mer-23", "Menus, ajout d'une note"),
        phone("Modifier ou retirer (sombre)", "semaine.html?theme=dark&vue=note-modifier#jeu-24", "Menus, modification d'une note, thème sombre"),
        phone("Note retirée", "semaine.html?theme=light&vue=note-retiree#jeu-24-retiree", "Menus, note retirée"),
        phone("Note longue", "semaine.html?theme=light&vue=note-longue#dim-20-longue", "Menus, note longue"),
      ],
      [
        phone("Déplacer : choisir le créneau", "semaine.html?theme=light&vue=deplacer#jeu-24", "Menus, choix du créneau"),
        phone("Déplacer (sombre)", "semaine.html?theme=dark&vue=deplacer#jeu-24", "Menus, choix du créneau, thème sombre"),
        phone("Déplacé", "semaine.html?theme=light&vue=deplace#jeu-24-deplace", "Menus, repas déplacé"),
        phone("Échangé", "semaine.html?theme=light&vue=echange#mer-23-echange", "Menus, repas échangés"),
      ],
      [desktop("Menu « … » — desktop", "semaine.html?theme=light&vue=menu", "Menus, desktop, menu d'un repas")],
      [desktop("Déplacer — desktop, sombre", "semaine.html?theme=dark&vue=deplacer", "Menus, desktop, choix du créneau, thème sombre")],
      [desktop("Glisser un repas — desktop", "semaine.html?theme=light&vue=glisser", "Menus, desktop, glissement d'un repas")],
    ],
  },
  {
    id: "plats",
    title: "Plats — la liste",
    text: "Le carnet de plats du foyer, par ordre alphabétique. Recherche par nom, filtre par catégorie, et deux états vides : aucun résultat (on propose de créer le plat cherché) et premier lancement. Sur mobile, la création est un bouton flottant à portée de pouce ; sur desktop, elle est dans l'en-tête.",
    rows: [
      [
        phone("Liste", "plats.html?theme=light", "Plats, mobile, thème clair"),
        phone("Liste (sombre)", "plats.html?theme=dark", "Plats, mobile, thème sombre"),
        phone("Recherche et filtre", "plats.html?theme=light&vue=filtre", "Plats, recherche et filtre par catégorie"),
        phone("Aucun résultat", "plats.html?theme=light&vue=aucun", "Plats, recherche sans résultat"),
        phone("Aucun plat", "plats.html?theme=dark&vue=vide", "Plats, état vide, thème sombre"),
      ],
      [desktop("Liste — desktop", "plats.html?theme=light", "Plats, desktop, thème clair")],
      [desktop("Recherche et filtre — desktop, sombre", "plats.html?theme=dark&vue=filtre", "Plats, desktop, recherche et filtre, thème sombre")],
    ],
  },
  {
    id: "tableau",
    title: "Plats — mode Tableau (ordinateur, ticket #102)",
    text: "Pour tenir le carnet comme une base de données : un plat par ligne, modifié dans sa cellule, plusieurs plats modifiés d'un coup, et des filtres pour repérer ce qui est à nettoyer. La bascule Liste / Tableau n'existe qu'à partir de 1024&nbsp;px ; en dessous, la liste habituelle s'affiche. Comportement au clavier et choix de densité : voir design/README.md.",
    rows: [
      [desktop("Au repos : ligne survolée, cellule active au clavier", "tableau.html?theme=light&vue=repos", "Plats en tableau, au repos, thème clair")],
      [desktop("Au repos — sombre", "tableau.html?theme=dark&vue=repos", "Plats en tableau, au repos, thème sombre")],
      [desktop("Nom en cours d'édition", "tableau.html?theme=light&vue=nom", "Plats en tableau, nom en cours d'édition")],
      [desktop("Nom vide refusé — sombre", "tableau.html?theme=dark&vue=erreur-nom", "Plats en tableau, nom vide refusé, thème sombre")],
      [desktop("Type : choix unique", "tableau.html?theme=light&vue=type", "Plats en tableau, choix du type")],
      [desktop("Catégories : pastilles à bascule — sombre", "tableau.html?theme=dark&vue=categories", "Plats en tableau, choix des catégories, thème sombre")],
      [desktop("Lien de recette en cours d'édition", "tableau.html?theme=light&vue=recette", "Plats en tableau, lien de recette en cours d'édition")],
      [desktop("Ingrédients : le formulaire sur le côté", "tableau.html?theme=light&vue=panneau", "Plats en tableau, formulaire ouvert sur le côté")],
      [desktop("Sélection et barre d'actions", "tableau.html?theme=light&vue=selection", "Plats en tableau, sélection de trois plats")],
      [desktop("Ajouter une catégorie à la sélection — sombre", "tableau.html?theme=dark&vue=menu", "Plats en tableau, menu Ajouter une catégorie, thème sombre")],
      [desktop("Après l'action : « Annuler »", "tableau.html?theme=light&vue=annuler", "Plats en tableau, message Annuler")],
      [desktop("Nettoyage « Sans ingrédient », tout coché — sombre", "tableau.html?theme=dark&vue=nettoyage", "Plats en tableau, filtre Sans ingrédient, thème sombre")],
      [desktop("Supprimer plusieurs plats", "tableau.html?theme=light&vue=suppression", "Plats en tableau, confirmation de suppression")],
      [desktop("Noms proches", "tableau.html?theme=light&vue=proches", "Plats en tableau, noms proches")],
      [desktop("Rien à nettoyer — sombre", "tableau.html?theme=dark&vue=rien", "Plats en tableau, rien à nettoyer, thème sombre")],
      [laptop("À 1024 px : pictogrammes des catégories, « Lien » au lieu de l'adresse", "tableau.html?theme=light&vue=selection", "Plats en tableau, 1024 pixels")],
    ],
  },
  {
    id: "plat",
    title: "Plat — création et modification",
    text: "Un seul formulaire pour créer et modifier : plein écran sur mobile, boîte de dialogue sur desktop. Le nom, les catégories (plusieurs possibles, création à la volée) et les ingrédients, un par ligne en texte libre, chacun avec son magasin par défaut : sous le champ sur mobile, à côté sur desktop. Une nouvelle ligne reprend le magasin de la précédente, pour saisir une série sans y toucher. La poignée déplace une ligne par glissement ; un appui dessus ouvre «&nbsp;Monter / Descendre&nbsp;» pour qui ne peut pas glisser. La suppression demande confirmation et dit ce qu'elle entraîne.",
    rows: [
      [
        phone("Modifier", "plat.html?theme=light", "Plat, modification, mobile, thème clair"),
        phone("Modifier (sombre)", "plat.html?theme=dark", "Plat, modification, mobile, thème sombre"),
        phone("Nouveau plat", "plat.html?theme=light&vue=nouveau", "Plat, création"),
        phone("Catégorie créée à la volée", "plat.html?theme=light&vue=categorie", "Plat, création d'une catégorie à la volée"),
      ],
      [
        phone("Ligne en cours de glissement", "plat.html?theme=light&vue=reordonner", "Plat, ingrédient en cours de déplacement"),
        phone("Déplacer sans glisser", "plat.html?theme=light&vue=deplacer", "Plat, menu Monter ou Descendre"),
        phone("Suppression", "plat.html?theme=light&vue=suppression", "Plat, confirmation de suppression"),
        phone("Suppression (sombre)", "plat.html?theme=dark&vue=suppression", "Plat, confirmation de suppression, thème sombre"),
      ],
      [
        phone("Magasin d'un ingrédient", "plat.html?theme=light&vue=magasin", "Plat, choix du magasin d'un ingrédient"),
        phone("Magasin d'un ingrédient (sombre)", "plat.html?theme=dark&vue=magasin", "Plat, choix du magasin d'un ingrédient, thème sombre"),
      ],
      [desktop("Modifier — desktop", "plat.html?theme=light", "Plat, modification, desktop, thème clair")],
      [desktop("Magasin d'un ingrédient — desktop, sombre", "plat.html?theme=dark&vue=magasin", "Plat, choix du magasin, desktop, thème sombre")],
      [desktop("Suppression — desktop, sombre", "plat.html?theme=dark&vue=suppression", "Plat, confirmation de suppression, desktop, thème sombre")],
    ],
  },
  {
    id: "plus",
    title: "Bouton « + » des ingrédients (ticket #177)",
    text: "Le «&nbsp;+&nbsp;» de la ligne d'ajout devient un bouton de 44&nbsp;px. Trois ingrédients enchaînés : on tape, on touche «&nbsp;+&nbsp;», la ligne monte, une ligne vide la remplace, le clavier reste ouvert. La dernière maquette est une variante écartée.",
    rows: [
      [
        phone("Premier ingrédient", "plat.html?theme=light&vue=saisie-1", "Formulaire de plat, premier ingrédient"),
        phone("Deuxième", "plat.html?theme=light&vue=saisie-2", "Formulaire de plat, deuxième ingrédient"),
        phone("Troisième", "plat.html?theme=light&vue=saisie-3", "Formulaire de plat, troisième ingrédient"),
        phone("Prêt pour la suite", "plat.html?theme=light&vue=saisie-4", "Formulaire de plat, ligne vide prête"),
        phone("Troisième (sombre)", "plat.html?theme=dark&vue=saisie-3", "Formulaire de plat, troisième ingrédient, thème sombre"),
        phone("Variante écartée", "plat.html?theme=light&vue=lignes", "Formulaire de plat, plusieurs lignes vides"),
      ],
      [desktop("Troisième ingrédient — desktop", "plat.html?theme=light&vue=saisie-3", "Formulaire de plat, desktop, troisième ingrédient")],
    ],
  },
  {
    id: "conflit",
    title: "Conflit de synchronisation — le doublon",
    text: "Quand deux personnes modifient le même plat sans avoir vu la modification de l'autre, rien n'est écrasé : la version arrivée en second devient un doublon. Il suit l'original dans la liste et porte la mention «&nbsp;Conflit · prénom, date&nbsp;». Un compteur à côté de l'état de synchronisation mène aux conflits à trier, l'auteur est prévenu par un message, et la fiche du doublon explique quoi faire.",
    rows: [
      [
        phone("Message à l'auteur", "plats.html?theme=light&vue=conflit", "Plats, message de conflit"),
        phone("Fiche du doublon", "plat.html?theme=light&vue=conflit", "Plat, fiche d'un doublon né d'un conflit"),
        phone("Fiche du doublon (sombre)", "plat.html?theme=dark&vue=conflit", "Plat, fiche d'un doublon né d'un conflit, thème sombre"),
      ],
      [desktop("Doublon dans la liste — desktop", "plats.html?theme=light&vue=conflit", "Plats, desktop, doublon né d'un conflit")],
    ],
  },
  {
    id: "categories",
    title: "Catégories",
    text: "Le foyer gère ses catégories depuis l'écran Plats. Deux sont fournies au départ (Rapide et Froid) et se modifient comme les autres ; «&nbsp;Au four&nbsp;», «&nbsp;Mijoté&nbsp;» et «&nbsp;Végé&nbsp;» sont des exemples de catégories créées par le foyer. Une catégorie a un nom, une des six teintes de la palette et, si on veut, un pictogramme. La supprimer ne supprime aucun plat.",
    rows: [
      [
        phone("Liste", "categories.html?theme=light", "Catégories, mobile, thème clair"),
        phone("Liste (sombre)", "categories.html?theme=dark", "Catégories, mobile, thème sombre"),
        phone("Modification", "categories.html?theme=light&vue=edition", "Catégories, modification"),
        phone("Suppression", "categories.html?theme=light&vue=suppression", "Catégories, confirmation de suppression"),
      ],
      [desktop("Modification — desktop", "categories.html?theme=light&vue=edition", "Catégories, modification, desktop")],
      [desktop("Suppression — desktop, sombre", "categories.html?theme=dark&vue=suppression", "Catégories, suppression, desktop, thème sombre")],
    ],
  },
  {
    id: "ajout",
    title: "Ajouter un plat à un repas",
    text: "Depuis la vue semaine, «&nbsp;+&nbsp;» ouvre le choix des plats : un panneau qui monte du bas sur mobile, une boîte de dialogue sur desktop. On coche un ou plusieurs plats, on filtre par nom ou par catégorie, et si le plat n'existe pas on le crée sans quitter le repas. Ce qu'on a tapé peut aussi être noté tel quel, sans plat («&nbsp;restaurant&nbsp;», «&nbsp;restes&nbsp;») : en italique avec une icône de note, sans catégories ni fiche, il n'ajoute rien à la liste de courses ; un appui ouvre un menu pour le modifier ou le retirer. Toucher un plat de la semaine ouvre sa fiche, d'où on le retire du repas ; le retrait est immédiat et annulable.",
    rows: [
      [
        phone("Choix", "ajout-plat.html?theme=light", "Ajout d'un plat, choix, mobile, thème clair"),
        phone("Choix (sombre)", "ajout-plat.html?theme=dark", "Ajout d'un plat, choix, mobile, thème sombre"),
        phone("Recherche et filtre", "ajout-plat.html?theme=light&vue=recherche", "Ajout d'un plat, recherche et filtre"),
        phone("Aucun résultat", "ajout-plat.html?theme=light&vue=aucun", "Ajout d'un plat, recherche sans résultat"),
      ],
      [
        phone("Noter tel quel", "ajout-plat.html?theme=light&vue=libre", "Ajout d'un texte libre à un repas"),
        phone("Noter tel quel (sombre)", "ajout-plat.html?theme=dark&vue=libre", "Ajout d'un texte libre à un repas, thème sombre"),
        phone("Texte libre : menu", "ajout-plat.html?theme=light&vue=texte#dim-20", "Menu d'un texte libre dans la semaine"),
        phone("Texte libre retiré", "ajout-plat.html?theme=light&vue=texte-retire#dim-20", "Texte libre retiré d'un repas, annulation possible"),
      ],
      [
        phone("Création à la volée", "ajout-plat.html?theme=light&vue=creation", "Ajout d'un plat, création à la volée"),
        phone("Fiche d'un plat du repas", "ajout-plat.html?theme=light&vue=detail", "Fiche d'un plat prévu, retrait du repas"),
        phone("Plat retiré", "ajout-plat.html?theme=light&vue=retire", "Plat retiré d'un repas, annulation possible"),
        phone("Plat retiré (sombre)", "ajout-plat.html?theme=dark&vue=retire", "Plat retiré d'un repas, thème sombre"),
      ],
      [desktop("Choix — desktop", "ajout-plat.html?theme=light", "Ajout d'un plat, choix, desktop, thème clair")],
      [desktop("Noter tel quel — desktop, sombre", "ajout-plat.html?theme=dark&vue=libre", "Ajout d'un texte libre, desktop, thème sombre")],
      [desktop("Texte libre : menu — desktop", "ajout-plat.html?theme=light&vue=texte", "Menu d'un texte libre, desktop")],
      [desktop("Fiche d'un plat du repas — desktop, sombre", "ajout-plat.html?theme=dark&vue=detail", "Fiche d'un plat prévu, desktop, thème sombre")],
    ],
  },
  {
    id: "courses",
    title: "Liste de courses",
    text: "Calculée à partir des repas des sept jours affichés. Une section par magasin, dans l'ordre choisi par le foyer, «&nbsp;Sans magasin&nbsp;» à la fin. Une ligne par article et par magasin, avec les plats concernés ; toute la ligne se coche, d'une main. Les articles pris descendent en bas de leur section et se masquent d'un geste ; une section où tout est pris se replie. Le bouton «&nbsp;…&nbsp;» d'une ligne dit pour quels plats, et déplace l'article vers un autre magasin pour cette fois-ci.",
    rows: [
      [
        phone("En magasin", "courses.html?theme=light", "Liste de courses, mobile, thème clair"),
        phone("En magasin (sombre)", "courses.html?theme=dark", "Liste de courses, mobile, thème sombre"),
        phone("Articles pris masqués", "courses.html?theme=light&vue=masque", "Liste de courses, articles pris masqués"),
        phone("Hors ligne", "courses.html?theme=light&etat=hors-ligne", "Liste de courses, hors ligne"),
      ],
      [
        phone("Fiche d'un article", "courses.html?theme=light&vue=article", "Liste de courses, fiche d'un article"),
        phone("Article déplacé", "courses.html?theme=light&vue=deplace", "Liste de courses, article déplacé vers un autre magasin"),
        phone("Ajout à la main", "courses.html?theme=light&vue=ajout", "Liste de courses, ajout d'un article à la main"),
        phone("Doublon né d'un conflit", "courses.html?theme=light&vue=conflit", "Liste de courses, article en conflit"),
      ],
      [
        phone("Liste vide", "courses.html?theme=light&vue=vide", "Liste de courses vide"),
        phone("Tout est pris (sombre)", "courses.html?theme=dark&vue=termine", "Liste de courses, tout est pris, thème sombre"),
      ],
      [desktop("Liste — desktop", "courses.html?theme=light", "Liste de courses, desktop, thème clair")],
      [desktop("Fiche d'un article — desktop, sombre", "courses.html?theme=dark&vue=article", "Liste de courses, fiche d'un article, desktop, thème sombre")],
    ],
  },
  {
    id: "pas-urgent",
    title: "Liste de courses — « Pas urgent » et ordre des articles (ticket #137)",
    text: "Dans chaque magasin, les articles à acheter dans l'ordre retenu pour ce magasin, puis «&nbsp;Pas urgent&nbsp;» (replié, avec les noms en aperçu), puis les pris. «&nbsp;Pas urgent&nbsp;» vaut pour cette liste seulement et ne compte pas dans «&nbsp;à acheter&nbsp;» ni dans la pastille. On range un magasin à la fois avec «&nbsp;Ordonner&nbsp;» : les lignes ne se cochent plus, seule la poignée se saisit, et un appui sur elle ouvre «&nbsp;Monter / Descendre / Passer en pas urgent&nbsp;». Comportement au clavier et textes exacts : voir design/README.md.",
    rows: [
      [
        phone("Fiche : « Passer en pas urgent »", "courses.html?theme=light&vue=article-urgent", "Liste de courses, fiche d'un article à acheter"),
        phone("Pas urgent, replié", "courses.html?theme=light&vue=pasurgent", "Liste de courses, section Pas urgent repliée"),
        phone("Pas urgent, déplié (sombre)", "courses.html?theme=dark&vue=pasurgent-ouvert", "Liste de courses, section Pas urgent dépliée, thème sombre"),
        phone("Remis à acheter", "courses.html?theme=light&vue=remis", "Liste de courses, article remis à acheter"),
      ],
      [
        phone("Ordonner un magasin", "courses.html?theme=light&vue=ordre", "Liste de courses, mode Ordonner"),
        phone("Glisser vers « Pas urgent »", "courses.html?theme=light&vue=ordre-glisser", "Liste de courses, article glissé vers Pas urgent"),
        phone("Sans glisser : le menu de la poignée", "courses.html?theme=light&vue=ordre-menu", "Liste de courses, menu Monter, Descendre, Passer en pas urgent"),
        phone("Au clavier (sombre)", "courses.html?theme=dark&vue=ordre-clavier", "Liste de courses, article saisi au clavier, thème sombre"),
      ],
      [
        phone("Ordre retenu", "courses.html?theme=light&vue=ordre-retenu", "Liste de courses, ordre retenu pour le magasin"),
        phone("Nouvel article : en fin de « à acheter »", "courses.html?theme=light&vue=ajoute", "Liste de courses, nouvel article à la fin"),
        phone("Fiche d'un article pas urgent", "courses.html?theme=light&vue=article-pasurgent", "Liste de courses, fiche d'un article pas urgent"),
      ],
      [desktop("Glisser à la souris — desktop", "courses.html?theme=light&vue=ordre-glisser", "Liste de courses, glissement à la souris, desktop")],
      [desktop("Pas urgent déplié — desktop, sombre", "courses.html?theme=dark&vue=pasurgent-ouvert", "Liste de courses, Pas urgent déplié, desktop, thème sombre")],
    ],
  },
  {
    id: "acces-magasin",
    title: "Liste de courses — accès rapide à un magasin (ticket #276) : trois variantes à choisir",
    text: "En magasin, arriver tout de suite à sa liste. <strong>A</strong>&nbsp;: une barre de magasins sous le pouce, un appui y saute, la liste reste entière (recommandée). <strong>B</strong>&nbsp;: la même barre, mais l'écran n'affiche que le magasin choisi. <strong>C</strong>&nbsp;: chaque magasin se replie en une ligne. Les gestes de ces écrans sont jouables&nbsp;: les pastilles, les replis et «&nbsp;Tout replier&nbsp;» répondent. Le champ de recherche (#274) est au même endroit dans les trois.",
    rows: [
      [
        phone("A · À l'arrivée", "courses.html?theme=light&vue=barre", "Variante A, barre des magasins, haut de la liste"),
        phone("A · Après un appui sur Boucherie", "courses.html?theme=light&vue=barre#barre-boucherie-magasin", "Variante A, liste arrivée à la boucherie"),
        phone("A · Magasin bio (sombre)", "courses.html?theme=dark&vue=barre#barre-bio-magasin", "Variante A, liste arrivée au magasin bio, thème sombre"),
      ],
      [
        phone("B · Tous les magasins", "courses.html?theme=light&vue=filtre", "Variante B, tous les magasins"),
        phone("B · Boucherie seule", "courses.html?theme=light&vue=filtre-boucherie", "Variante B, la boucherie seule"),
        phone("B · Magasin fini", "courses.html?theme=light&vue=filtre-fini", "Variante B, tout est pris à la boucherie, magasin suivant proposé"),
        phone("B · Supermarché seul (sombre)", "courses.html?theme=dark&vue=filtre-supermarche", "Variante B, le supermarché seul, thème sombre"),
      ],
      [
        phone("C · Boucherie ouverte, le reste replié", "courses.html?theme=light&vue=replie", "Variante C, un magasin ouvert"),
        phone("C · Tout replié", "courses.html?theme=light&vue=replie-tout", "Variante C, tous les magasins repliés"),
        phone("C · Boucherie ouverte (sombre)", "courses.html?theme=dark&vue=replie", "Variante C, un magasin ouvert, thème sombre"),
      ],
      [
        phone("Les trois : pendant une recherche", "courses.html?theme=light&vue=cherche", "Recherche d'un article dans tous les magasins"),
        phone("Les trois : un seul magasin", "courses.html?theme=light&vue=seul", "Liste de courses avec un seul magasin"),
      ],
      [desktop("A — desktop, après un appui sur Boucherie", "courses.html?theme=light&vue=barre#barre-boucherie-magasin", "Variante A, desktop")],
      [desktop("B — desktop, sombre", "courses.html?theme=dark&vue=filtre-boucherie", "Variante B, desktop, thème sombre")],
      [desktop("C — desktop", "courses.html?theme=light&vue=replie", "Variante C, desktop")],
    ],
  },
  {
    id: "reguliers",
    title: "Liste de courses — articles réguliers (ticket #163)",
    text: "Ce que le foyer rachète souvent, chacun avec son magasin. «&nbsp;Articles réguliers&nbsp;», sous le champ d'ajout, ouvre un panneau : on coche ce qui manque à la maison, puis «&nbsp;Ajouter 4&nbsp;articles&nbsp;» les envoie dans la liste de leur magasin. Rien ne s'ajoute tout seul. Un article déjà à acheter le dit et ne se coche pas ; un article pas urgent ou déjà pris peut être coché, et revient à acheter. La liste se gère dans un écran à part. Comportement, textes et choix à valider : voir design/README.md.",
    rows: [
      [
        phone("L'entrée, sous le champ d'ajout", "courses.html?theme=light&vue=reguliers-entree", "Liste de courses, commande Articles réguliers"),
        phone("Faire le point : rien de coché", "courses.html?theme=light&vue=reguliers", "Panneau Articles réguliers"),
        phone("Quatre articles cochés", "courses.html?theme=light&vue=reguliers-coches", "Panneau Articles réguliers, quatre articles cochés"),
        phone("Après l'ajout", "courses.html?theme=light&vue=reguliers-ajoutes", "Liste de courses, articles réguliers ajoutés"),
      ],
      [
        phone("Quatre articles cochés (sombre)", "courses.html?theme=dark&vue=reguliers-coches", "Panneau Articles réguliers, thème sombre"),
        phone("Variante : par magasin", "courses.html?theme=light&vue=reguliers-magasins", "Panneau Articles réguliers, variante groupée par magasin"),
        phone("Aucun article régulier", "courses.html?theme=light&vue=reguliers-vide", "Panneau Articles réguliers, vide"),
      ],
      [
        phone("Fiche : rendre un article régulier", "courses.html?theme=light&vue=article-regulier", "Fiche d'un article, Ajouter aux articles réguliers"),
        phone("Rendu régulier (sombre)", "courses.html?theme=dark&vue=article-rendu", "Liste de courses, article rendu régulier, thème sombre"),
        phone("Fiche d'un article déjà régulier", "courses.html?theme=light&vue=article-deja-regulier", "Fiche d'un article déjà régulier"),
      ],
      [
        phone("Gérer : la liste", "reguliers.html?theme=light", "Gestion des articles réguliers"),
        phone("Ajouter", "reguliers.html?theme=light&vue=ajout", "Gestion des articles réguliers, ajout"),
        phone("Ajouté", "reguliers.html?theme=light&vue=ajoute", "Gestion des articles réguliers, article ajouté"),
        phone("Déjà dans la liste", "reguliers.html?theme=light&vue=doublon", "Gestion des articles réguliers, doublon refusé"),
      ],
      [
        phone("Nom et magasin", "reguliers.html?theme=light&vue=modifier", "Gestion des articles réguliers, modification"),
        phone("Choix du magasin (sombre)", "reguliers.html?theme=dark&vue=magasin", "Gestion des articles réguliers, choix du magasin, thème sombre"),
        phone("Glisser", "reguliers.html?theme=light&vue=reordonner", "Gestion des articles réguliers, glissement"),
        phone("Monter / Descendre", "reguliers.html?theme=light&vue=deplacer", "Gestion des articles réguliers, menu déplacer"),
      ],
      [
        phone("Supprimé, avec « Annuler »", "reguliers.html?theme=light&vue=supprime", "Gestion des articles réguliers, suppression"),
        phone("Supprimer un magasin", "magasins.html?theme=light&vue=suppression-reguliers", "Magasins, suppression d'un magasin qui porte des articles réguliers"),
        phone("Son magasin a été supprimé", "reguliers.html?theme=light&vue=sans-magasin", "Gestion des articles réguliers, magasin supprimé"),
        phone("Aucun article (sombre)", "reguliers.html?theme=dark&vue=vide", "Gestion des articles réguliers, liste vide, thème sombre"),
      ],
      [desktop("Faire le point — desktop", "courses.html?theme=light&vue=reguliers-coches", "Panneau Articles réguliers, desktop")],
      [desktop("Après l'ajout — desktop, sombre", "courses.html?theme=dark&vue=reguliers-ajoutes", "Articles réguliers ajoutés, desktop, thème sombre")],
      [desktop("Gérer : choix du magasin — desktop", "reguliers.html?theme=light&vue=magasin", "Gestion des articles réguliers, desktop")],
    ],
  },
  {
    id: "magasins",
    title: "Magasins",
    text: "Depuis la liste de courses. Le foyer crée ses magasins : rien n'est prérempli. L'ordre de la liste est celui des sections de la liste de courses ; il se change en glissant la poignée, ou par «&nbsp;Monter / Descendre&nbsp;». Supprimer un magasin dit combien d'ingrédients passent «&nbsp;Sans magasin&nbsp;».",
    rows: [
      [
        phone("Liste", "magasins.html?theme=light", "Magasins, liste, thème clair"),
        phone("Renommer", "magasins.html?theme=light&vue=renommer", "Magasins, renommage"),
        phone("Glissement", "magasins.html?theme=light&vue=reordonner", "Magasins, ligne en cours de glissement"),
        phone("Monter / Descendre (sombre)", "magasins.html?theme=dark&vue=deplacer", "Magasins, menu déplacer, thème sombre"),
      ],
      [
        phone("Suppression", "magasins.html?theme=light&vue=suppression", "Magasins, confirmation de suppression"),
        phone("Aucun magasin", "magasins.html?theme=light&vue=vide", "Magasins, aucun magasin"),
      ],
      [desktop("Suppression — desktop, sombre", "magasins.html?theme=dark&vue=suppression", "Magasins, suppression, desktop, thème sombre")],
    ],
  },
  {
    id: "historique",
    title: "Historique",
    text: "Les repas déjà passés, en lecture, regroupés par semaine du lundi au dimanche, de la plus récente à la plus ancienne. Un plat supprimé depuis garde son nom. <strong>Propositions à valider</strong> : toucher un repas permet de le reprendre dans un créneau des sept jours affichés ; le choix d'un plat pour un repas indique quand il a été préparé pour la dernière fois.",
    rows: [
      [
        phone("Historique", "historique.html?theme=light", "Historique, mobile, thème clair"),
        phone("Historique (sombre)", "historique.html?theme=dark", "Historique, mobile, thème sombre"),
        phone("Proposition : reprendre un repas", "historique.html?theme=light&vue=reprise", "Historique, reprendre un repas"),
        phone("Historique vide", "historique.html?theme=light&vue=vide", "Historique vide"),
      ],
      [
        phone("Proposition : « Dernière fois »", "ajout-plat.html?theme=light&vue=derniere", "Ajout d'un plat, date de dernière préparation"),
      ],
      [desktop("Historique — desktop", "historique.html?theme=light", "Historique, desktop, thème clair")],
      [desktop("Reprendre un repas — desktop, sombre", "historique.html?theme=dark&vue=reprise", "Historique, reprendre un repas, desktop, thème sombre")],
    ],
  },
  {
    id: "conflits",
    title: "Conflits à trier",
    text: "<strong>Proposition</strong> pour l'écran vers lequel mène le compteur «&nbsp;conflits à trier&nbsp;». Chaque conflit montre ses deux versions côte à côte et les choix possibles : garder l'une, garder l'autre, ou les deux. Rien n'est écrasé ni supprimé sans ce choix, et rien ne presse.",
    rows: [
      [
        phone("Conflits à trier", "conflits.html?theme=light", "Conflits à trier, mobile, thème clair"),
        phone("Conflits à trier (sombre)", "conflits.html?theme=dark", "Conflits à trier, mobile, thème sombre"),
        phone("Un conflit réglé", "conflits.html?theme=light&vue=resolu", "Conflits à trier, un conflit réglé"),
        phone("Aucun conflit", "conflits.html?theme=light&vue=vide", "Conflits à trier, aucun conflit"),
      ],
      [desktop("Conflits à trier — desktop", "conflits.html?theme=light", "Conflits à trier, desktop, thème clair")],
      [
        phone("Note d'un repas", "conflits.html?theme=light&vue=note", "Conflits à trier, note d'un repas"),
        phone("Note d'un repas (sombre)", "conflits.html?theme=dark&vue=note", "Conflits à trier, note d'un repas, thème sombre"),
      ],
    ],
  },
  {
    id: "connexion",
    title: "Connexion",
    text: "Pas de mot de passe ni d'inscription : une adresse e-mail, puis le code à six chiffres reçu par e-mail. Le code est indispensable sur iPhone, où le lien s'ouvre dans Safari et non dans l'application installée. Les erreurs disent quoi faire. Quand la session a expiré, l'application ne se verrouille pas : on se reconnecte quand on peut, sans rien perdre.",
    rows: [
      [
        phone("Adresse e-mail", "connexion.html?theme=light", "Connexion, saisie de l'adresse, thème clair"),
        phone("Adresse non autorisée", "connexion.html?theme=light&vue=refusee", "Connexion, adresse non autorisée"),
        phone("Saisie du code", "connexion.html?theme=light&vue=code", "Connexion, saisie du code"),
        phone("Saisie du code (sombre)", "connexion.html?theme=dark&vue=code", "Connexion, saisie du code, thème sombre"),
      ],
      [
        phone("Code incorrect", "connexion.html?theme=light&vue=incorrect", "Connexion, code incorrect"),
        phone("Code expiré", "connexion.html?theme=light&vue=expire", "Connexion, code expiré"),
        phone("Session expirée", "connexion.html?theme=light&vue=session", "Connexion, session expirée"),
        phone("Session expirée (sombre)", "connexion.html?theme=dark&vue=session", "Connexion, session expirée, thème sombre"),
      ],
      [desktop("Saisie du code — desktop", "connexion.html?theme=light&vue=code", "Connexion, saisie du code, desktop")],
      [desktop("Reconnexion requise dans l'application — desktop, sombre", "semaine.html?theme=dark&etat=reconnexion", "Vue semaine, desktop, reconnexion requise, thème sombre")],
    ],
  },
  {
    id: "appareils",
    title: "Appareils connectés (ticket #220)",
    text: "Depuis la page Compte (l'avatar), une entrée mène à la liste des appareils où le compte est ouvert. On déconnecte un appareil qu'on n'a plus en main, ou tous les autres : chacun est vidé à sa prochaine ouverture en ligne, et l'écran de connexion y dit pourquoi.",
    rows: [
      [
        phone("Compte, avec la nouvelle entrée", "compte.html?theme=light", "Page Compte, entrée Appareils connectés"),
        phone("Liste", "appareils.html?theme=light", "Appareils connectés, mobile, thème clair"),
        phone("Liste (sombre)", "appareils.html?theme=dark", "Appareils connectés, mobile, thème sombre"),
        phone("Un seul appareil", "appareils.html?theme=light&vue=seul", "Appareils connectés, un seul appareil"),
      ],
      [
        phone("Déconnecter un appareil", "appareils.html?theme=light&vue=confirmer", "Appareils connectés, confirmation pour un appareil"),
        phone("Déconnecter tous les autres", "appareils.html?theme=light&vue=confirmer-tous", "Appareils connectés, confirmation pour tous les autres"),
        phone("Déconnecté", "appareils.html?theme=light&vue=deconnecte", "Appareils connectés, un appareil vient d'être déconnecté"),
        phone("Tous les autres déconnectés", "appareils.html?theme=light&vue=tous-deconnectes", "Appareils connectés, tous les autres viennent d'être déconnectés"),
        phone("Échec", "appareils.html?theme=light&vue=echec", "Appareils connectés, déconnexion impossible"),
      ],
      [
        phone("Hors ligne", "appareils.html?theme=light&vue=hors-ligne&etat=hors-ligne", "Appareils connectés, hors ligne"),
        phone("Serveur injoignable", "appareils.html?theme=light&vue=indisponible&etat=erreur", "Appareils connectés, serveur injoignable"),
        phone("Sur l'appareil vidé", "connexion.html?theme=light&vue=a-distance", "Connexion, appareil déconnecté à distance"),
        phone("Sur l'appareil vidé, avec des pertes (sombre)", "connexion.html?theme=dark&vue=a-distance-perdues", "Connexion, appareil déconnecté à distance, modifications perdues, thème sombre"),
      ],
      [desktop("Liste — desktop", "appareils.html?theme=light", "Appareils connectés, desktop, thème clair")],
      [desktop("Déconnecter un appareil — desktop, sombre", "appareils.html?theme=dark&vue=confirmer", "Appareils connectés, desktop, confirmation, thème sombre")],
      [phone("Variante écartée : la liste dans la page Compte", "compte.html?theme=light&vue=integre", "Page Compte, liste des appareils intégrée")],
    ],
  },
];

const board = () => `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Planche des maquettes</title>
    <!--
      Planche de revue : tous les écrans et leurs variantes côte à côte.
      Chaque cadre est une maquette à largeur réelle (375 ou 1280 px), ouverte
      avec des paramètres d'URL différents.

      Fichier généré par design/tools/build.mjs : ne pas le modifier à la main.
    -->
    <link rel="stylesheet" href="tokens.css">
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      html { scroll-behavior: smooth; }
      body {
        margin: 0;
        padding: 2.5rem 2rem 4rem;
        background: var(--secondary);
        color: var(--foreground);
        font-family: var(--typeface-sans);
        line-height: 1.5;
      }
      h1, h2 { font-family: var(--typeface-display); font-weight: 600; letter-spacing: -0.01em; margin: 0; }
      h1 { font-size: 2.25rem; line-height: 2.5rem; }
      h2 { font-size: 1.5rem; line-height: 2rem; margin-top: 3.5rem; scroll-margin-top: 1.5rem; }
      p { margin: 0.5rem 0 0; max-width: 46rem; color: var(--muted-foreground); }
      a { color: var(--primary); font-weight: 600; text-underline-offset: 3px; }
      a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
      code { font: 0.875em ui-monospace, SFMono-Regular, Menlo, monospace; }
      .links { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; margin-top: 1rem; }
      .row { display: flex; gap: 2rem; margin-top: 1.25rem; padding-bottom: 1rem; overflow-x: auto; }
      figure { flex: none; margin: 0; }
      figcaption { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; margin-bottom: 0.5rem; font-size: 0.875rem; font-weight: 600; }
      figcaption a { font-weight: 500; white-space: nowrap; }
      iframe { display: block; border: 0; background: var(--background); }
      .phone iframe { width: 375px; height: 760px; border-radius: 1.75rem; box-shadow: 0 0 0 8px var(--foreground), var(--elevation-md); margin: 8px; }
      .desktop iframe { width: 1280px; height: 880px; border-radius: 0.75rem; box-shadow: 0 0 0 1px var(--input), var(--elevation-md); margin: 1px; }
      .laptop iframe { width: 1024px; height: 768px; border-radius: 0.75rem; box-shadow: 0 0 0 1px var(--input), var(--elevation-md); margin: 1px; }
    </style>
  </head>
  <body>
    <h1>Planche des maquettes</h1>
    <p>
      Maquettes statiques des tickets #3, #13, #27, #52, #102, #137, #163, #177, #220 et #276. Chaque cadre affiche une maquette à sa largeur réelle :
      375&nbsp;px pour le mobile, 1280&nbsp;px pour le desktop. Ouvrez une maquette seule pour la manipuler ;
      le bouton «&nbsp;Maquette&nbsp;» en bas à droite y change le thème, l'état de synchronisation et l'écran affiché.
    </p>
    <div class="links">
      <a href="#semaine">Vue semaine</a>
      <a href="#repas">Note et déplacement</a>
      <a href="#plats">Plats</a>
      <a href="#tableau">Plats en tableau</a>
      <a href="#plat">Formulaire de plat</a>
      <a href="#plus">Bouton « + »</a>
      <a href="#conflit">Conflit</a>
      <a href="#categories">Catégories</a>
      <a href="#ajout">Ajout à un repas</a>
      <a href="#courses">Liste de courses</a>
      <a href="#pas-urgent">Pas urgent et ordre</a>
      <a href="#acces-magasin">Accès à un magasin</a>
      <a href="#reguliers">Articles réguliers</a>
      <a href="#magasins">Magasins</a>
      <a href="#historique">Historique</a>
      <a href="#conflits">Conflits à trier</a>
      <a href="#connexion">Connexion</a>
      <a href="#appareils">Appareils connectés</a>
      <a href="fondations.html">Fondations : couleurs, typographie, composants</a>
    </div>
${BOARD.map((s) => `
    <h2${s.id ? ` id="${s.id}"` : ""}>${s.title}</h2>
    <p>${s.text}</p>
${s.rows.map(row).join("\n")}`).join("\n")}
  </body>
</html>
`;

/* ------------------------------------------------------------------ Écriture */

write("icons.css", buildIconsCss());
write("fondations.html", buildFondations());
write("semaine.html", semaine());
write("plats.html", plats());
write("plat.html", plat());
write("tableau.html", tableau());
write("categories.html", categories());
write("ajout-plat.html", ajoutPlat());
write("connexion.html", connexion());
write("compte.html", compte());
write("appareils.html", appareils());
write("courses.html", courses());
write("magasins.html", magasins());
write("reguliers.html", reguliers());
write("historique.html", historique());
write("conflits.html", conflits());
write("index.html", board());
