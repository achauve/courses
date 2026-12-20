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

// Catégories : les quatre du jeu initial, plus une créée par le foyer.
const CATS = {
  rapide: { hue: "honey", icon: "zap", label: "Rapide" },
  normal: { hue: "sand", icon: "clock", label: "Normal" },
  long: { hue: "clay", icon: "hourglass", label: "Long" },
  froid: { hue: "sky", icon: "snowflake", label: "Froid" },
  vege: { hue: "sage", icon: "leaf", label: "Végé" },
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

// Mention de conflit, au format proposé par l'ADR 0001 (§ 6.2).
const CONFLICT = "Alex, 18/12 à 19:42";

// Les plats du foyer, par ordre alphabétique. Ingrédients en texte libre.
const DISHES = [
  { name: "Bœuf bourguignon", cats: ["long"], ingredients: ["Bœuf à braiser", "Lardons", "Carottes", "Oignons", "Champignons de Paris", "Vin rouge", "Bouquet garni", "Farine", "Beurre"] },
  { name: "Bûche glacée", cats: ["froid"], ingredients: ["Bûche glacée (à commander)"] },
  { name: "Chapon rôti aux marrons", cats: ["long"], ingredients: ["Chapon", "Marrons", "Beurre", "Échalotes", "Bouillon de volaille", "Thym"] },
  { name: "Croque-monsieur", cats: ["rapide"], ingredients: ["Pain de mie", "Jambon blanc", "Emmental râpé", "Beurre", "Lait", "Farine"] },
  // Seul plat dont la maquette montre les magasins, ligne par ligne (null : sans magasin).
  { name: "Gratin dauphinois", cats: ["long", "vege"], ingredients: ["Pommes de terre", "Crème fraîche", "Lait", "Ail", "Noix de muscade", "Beurre"], stores: ["marche", "supermarche", "supermarche", "marche", null, "supermarche"] },
  // Doublon né d'un conflit : le nom choisi par l'autre personne, fiche seule (ADR 0001, § 6.2).
  { name: "Gratin dauphinois de mamie", cats: [], ingredients: [], conflict: CONFLICT },
  { name: "Huîtres", cats: ["froid"], ingredients: ["Huîtres", "Citrons", "Pain de seigle", "Beurre demi-sel"] },
  { name: "Omelette aux champignons", cats: ["rapide"], ingredients: ["Œufs", "Champignons de Paris", "Beurre", "Persil"] },
  { name: "Pâtes au pesto", cats: ["rapide", "vege"], ingredients: ["Pâtes", "Pesto", "Parmesan", "Pignons"] },
  { name: "Poulet rôti", cats: ["normal"], ingredients: ["Poulet fermier", "Citron", "Thym", "Ail", "Beurre"] },
  { name: "Quiche lorraine", cats: ["normal"], ingredients: ["Pâte brisée", "Lardons", "Œufs", "Crème fraîche", "Lait", "Noix de muscade"] },
  { name: "Salade de lentilles", cats: ["froid", "vege"], ingredients: ["Lentilles vertes", "Échalotes", "Carottes", "Moutarde", "Vinaigre de vin", "Persil"] },
  { name: "Salade verte", cats: ["froid"], ingredients: ["Salade", "Vinaigrette"] },
  { name: "Soupe de potimarron", cats: ["normal", "vege"], ingredients: ["Potimarron", "Oignons", "Crème fraîche", "Bouillon de légumes"] },
  { name: "Tarte aux pommes", cats: ["normal"], ingredients: [], pending: true },
];
const dishNamed = (name) => DISHES.find((d) => d.name === name);
const GRATIN = dishNamed("Gratin dauphinois");
const GRATIN_COPY = dishNamed("Gratin dauphinois de mamie");
// Exemple de recherche filtrée : « po » dans la catégorie Normal.
const FILTERED = DISHES.filter((d) => d.cats.includes("normal") && d.name.toLowerCase().includes("po"));

// Deux créneaux fixes, chacun facultatif (décision client).
const SLOTS = [
  ["dejeuner", "Déjeuner", "au déjeuner"],
  ["diner", "Dîner", "au dîner"],
];
const D = (name, pending) => ({ name, tags: dishNamed(name).cats, pending });
const DAYS = [
  { id: "sam-19", dow: "sam.", name: "Samedi", num: 19, de: "de samedi", today: true, meals: {
    dejeuner: [D("Croque-monsieur"), D("Salade verte", true)],
    diner: [D("Bœuf bourguignon")] } },
  { id: "dim-20", dow: "dim.", name: "Dimanche", num: 20, de: "de dimanche", tomorrow: true, meals: {
    dejeuner: [D("Poulet rôti"), D("Gratin dauphinois")],
    diner: [D("Soupe de potimarron")] } },
  { id: "lun-21", dow: "lun.", name: "Lundi", num: 21, de: "de lundi", meals: {
    dejeuner: [D("Salade de lentilles")] } },
  { id: "mar-22", dow: "mar.", name: "Mardi", num: 22, de: "de mardi", meals: {
    diner: [D("Pâtes au pesto", true)] } },
  { id: "mer-23", dow: "mer.", name: "Mercredi", num: 23, de: "de mercredi", meals: {
    dejeuner: [D("Quiche lorraine"), D("Salade verte")],
    diner: [D("Omelette aux champignons")] } },
  { id: "jeu-24", dow: "jeu.", name: "Jeudi", num: 24, de: "de jeudi", meals: {
    diner: [D("Huîtres"), D("Chapon rôti aux marrons"), D("Bûche glacée")] } },
  { id: "ven-25", dow: "ven.", name: "Vendredi", num: 25, de: "de vendredi", meals: {} },
];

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
  ["semaine", "Semaine", "calendar-days", "semaine.html"],
  ["plats", "Plats", "cooking-pot", "plats.html"],
  ["courses", "Courses", "shopping-basket", "#"],
  ["historique", "Historique", "history", "#"],
];
const current = (key, page) => (key === page ? ' aria-current="page"' : "");

const sidebar = (page, conflictVues) => `      <!-- Navigation principale — desktop -->
      <aside class="sidebar">
        <a class="brand" href="semaine.html">
          <span class="brand__mark">${icon("soup")}</span>
          <span class="brand__name">Menus &amp; courses</span>
        </a>
        <nav class="sidenav" aria-label="Navigation principale">
${NAV.map(([key, label, i, href]) => `          <a class="sidenav__item" href="${href}"${current(key, page)}>${icon(i)}${label}${key === "courses" ? '<span class="count" aria-label="23 articles à acheter">23</span>' : ""}</a>`).join("\n")}
        </nav>
        <div class="sidebar__foot">${conflictVues ? `
          <a class="syncrow syncrow--warning" href="plat.html?vue=conflit"${only(conflictVues)}>${icon("copy")}<span><strong>1 conflit à trier</strong>Gratin dauphinois</span></a>` : ""}
          <button class="syncrow" type="button" data-show="a-jour">${icon("cloud-check")}<span><strong>À jour</strong>Synchronisé à 12:04</span></button>
          <button class="syncrow" type="button" data-show="synchro">${icon("refresh-cw", " spin")}<span><strong>Synchronisation…</strong>2 modifications</span></button>
          <button class="syncrow syncrow--warning" type="button" data-show="hors-ligne">${icon("cloud-off")}<span><strong>Hors ligne</strong>2 modifications en attente</span></button>
          <button class="syncrow syncrow--error" type="button" data-show="erreur">${icon("triangle-alert")}<span><strong>Synchronisation impossible</strong>Voir le détail</span></button>
          <a class="syncrow syncrow--warning" href="connexion.html?vue=session" data-show="reconnexion">${icon("key-round")}<span><strong>Reconnexion requise</strong>2 modifications en attente</span></a>
          <a class="account" href="#"><span class="avatar" aria-hidden="true">C</span>Camille</a>
        </div>
      </aside>`;

const topbar = ({ title, sub, back = "", actions = "", actionsComment, conflictVues }) => `        <header class="topbar">
          <div>${back}
            <h1 class="page-title">${title}</h1>
            <p class="page-sub">
${sub.map((s) => `              ${s}`).join("\n")}
            </p>
          </div>
          <!-- Mobile : état de synchronisation + compte -->
          <div class="topbar__tools">${conflictVues ? `
            <a class="iconbtn iconbtn--warning iconbtn--count" href="plat.html?vue=conflit" aria-label="1 conflit à trier"${only(conflictVues)}>${icon("copy")}<span class="count" aria-hidden="true">1</span></a>` : ""}
            <button class="iconbtn" type="button" data-show="a-jour" aria-label="Synchronisation : à jour">${icon("cloud-check")}</button>
            <button class="iconbtn" type="button" data-show="synchro" aria-label="Synchronisation en cours">${icon("refresh-cw", " spin")}</button>
            <button class="iconbtn iconbtn--warning" type="button" data-show="hors-ligne" aria-label="Hors ligne, 2 modifications en attente">${icon("cloud-off")}</button>
            <button class="iconbtn iconbtn--error" type="button" data-show="erreur" aria-label="Synchronisation impossible">${icon("triangle-alert")}</button>
            <a class="iconbtn iconbtn--warning" href="connexion.html?vue=session" data-show="reconnexion" aria-label="Reconnexion requise, 2 modifications en attente">${icon("key-round")}</a>
            <a class="iconbtn" href="#" aria-label="Compte de Camille"><span class="avatar" aria-hidden="true">C</span></a>
          </div>
          <!-- Desktop : ${actionsComment} -->
          <div class="topbar__actions">
${actions}
          </div>
        </header>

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

const tabbar = (page) => `      <!-- Navigation principale — mobile -->
      <nav class="tabbar" aria-label="Navigation principale">
${NAV.map(([key, label, i, href]) => `        <a class="tab" href="${href}"${current(key, page)}><span class="tab__icon">${icon(i)}${key === "courses" ? '<span class="count" aria-label="23 articles à acheter">23</span>' : ""}</span>${label}</a>`).join("\n")}
      </nav>`;

// behind : la page sert de fond à un panneau ou à une boîte de dialogue (true : toujours ;
// liste de vues : seulement dans ces vues, maquette.js pose alors inert et aria-hidden).
const shell = ({ page, behind = false, fab = false, conflictVues, main }) => `    <div class="app"${behind === true ? ' aria-hidden="true" inert' : ""}${typeof behind === "string" ? ` data-inert-vues="${behind}"` : ""}>
${sidebar(page, conflictVues)}

      <div class="main${fab ? " main--fab" : ""}">
${main}
      </div>

${tabbar(page)}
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

const weekDish = (d, vues) => `              <li${only(vues)}>
                <a class="dish" href="#">
                  <span class="dish__name">${d.name}${d.pending ? pendingMark : ""}</span>
                  <span class="dish__tags">${d.tags.map(tag).join("")}</span>
                </a>
              </li>`;
const weekMeal = (day, [slot, label, au], removed) => {
  const dishes = day.meals[slot] ?? [];
  if (!dishes.length) {
    return `          <section class="meal meal--empty">
            <div class="meal__head">
              <h3 class="meal__label">${label}</h3>
              <span class="meal__none">Rien de prévu</span>
              <button class="iconbtn iconbtn--quiet" type="button" aria-label="Ajouter un plat ${au} ${day.de}">${icon("plus")}</button>
            </div>
          </section>`;
  }
  return `          <section class="meal">
            <div class="meal__head">
              <h3 class="meal__label">${label}</h3>
              <button class="iconbtn iconbtn--add" type="button" aria-label="Ajouter un plat ${au} ${day.de}">${icon("plus")}</button>
            </div>
            <ul class="dishes">
${dishes.map((d) => weekDish(d, removed && removed.day === day.id && removed.name === d.name ? removed.vues : "")).join("\n")}
            </ul>
          </section>`;
};
const weekDay = (d, removed) => `        <section class="day${d.today ? " day--today" : ""}" id="${d.id}" aria-labelledby="${d.id}-titre">
          <header class="day__head">
            <h2 class="day__name" id="${d.id}-titre">${d.name} <span class="day__date">${d.num} décembre</span></h2>${d.today ? '\n            <span class="badge badge--today">Aujourd’hui</span>' : ""}${d.tomorrow ? '\n            <span class="badge badge--quiet">Demain</span>' : ""}
          </header>
          <div class="day__meals">
${SLOTS.map((s) => weekMeal(d, s, removed)).join("\n")}
          </div>
        </section>`;
const plannedSlots = (d) => SLOTS.filter(([s]) => (d.meals[s] ?? []).length);
const pillText = (d) => {
  const p = plannedSlots(d).map(([, l]) => l.toLowerCase());
  if (p.length === 2) return "déjeuner et dîner prévus";
  return p.length === 1 ? `${p[0]} prévu` : "aucun repas prévu";
};
const pill = (d) => `        <a class="daypill${d.today ? " daypill--today" : ""}" href="#${d.id}"${d.today ? ' aria-current="date"' : ""}>
          <span class="daypill__dow">${d.dow}</span>
          <span class="daypill__num">${d.num}</span>
          <span class="daypill__dots" aria-hidden="true">${SLOTS.map(([s]) => `<i class="dot${(d.meals[s] ?? []).length ? " dot--on" : ""}"></i>`).join("")}</span>
          <span class="sr-only">${d.today ? "aujourd’hui, " : ""}${pillText(d)}</span>
        </a>`;
const plannedTotal = DAYS.reduce((sum, d) => sum + plannedSlots(d).length, 0);

// removed : { day, name, vues } — plat masqué hors de ces vues (écran « plat retiré »).
const weekMain = (removed) => `${topbar({
  title: "Cette semaine",
  sub: ["<span>Du sam. 19 au ven. 25 décembre</span>", `<span>${plannedTotal} repas prévus</span>`],
  actionsComment: "raccourci vers la liste de courses",
  actions: `            <a class="btn btn--outline" href="#">${icon("shopping-basket")}Liste de courses<span class="count" aria-label="23 articles">23</span></a>`,
})}

        <!-- Ruban de semaine — mobile : repère + raccourci vers un jour ; point plein = repas prévu -->
        <nav class="daystrip" aria-label="Jours de la semaine">
${DAYS.map(pill).join("\n")}
        </nav>

        <main class="week">
          <!-- En-têtes de colonnes — desktop -->
          <div class="week__cols" aria-hidden="true">
            <span class="week__col"></span>
${SLOTS.map(([, l]) => `            <span class="week__col">${l}</span>`).join("\n")}
          </div>

${indent(DAYS.map((d) => weekDay(d, removed)).join("\n\n"), 2)}
        </main>`;

const semaine = () =>
  htmlPage({
    title: "Cette semaine",
    comment: `
Maquette statique de la vue semaine. Une seule page, responsive :
mobile jusqu'à 1023 px, desktop à partir de 1024 px.

Chaque jour a deux créneaux, déjeuner et dîner, chacun facultatif : la
semaine montre les quatre cas (les deux, déjeuner seul, dîner seul, aucun).

  ?theme=light|dark  ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion`,
    body: shell({ page: "semaine", main: weekMain() }),
  });

/* -------------------------------------------------- Panneaux et dialogues */

const confirmDialog = ({ vues, id, title, text, confirm }) => `    <div class="scrim scrim--top"${only(vues)}></div>
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="${id}-titre" aria-describedby="${id}-texte"${only(vues)}>
      <h2 class="dialog__title" id="${id}-titre">${title}</h2>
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

/*
 * variant : "categorie" (création d'une catégorie à la volée), "reordonner"
 * (ligne en cours de glissement), "deplacer" (menu Monter / Descendre),
 * "magasin" (choix du magasin d'une ligne).
 */
const dishForm = ({ vues, id, title, sub, name = "", cats = [], ingredients = [], stores = [], primary, variant, notice = "", removable = false }) => {
  const rows = ingredients.map((text, i) => ({ text, store: stores[i] ?? null, state: "" }));
  if (variant === "reordonner") {
    // « Ail » remonte de la quatrième à la troisième place : les autres lignes lui font déjà de la place.
    const [moved] = rows.splice(3, 1);
    rows.splice(2, 0, { ...moved, state: "dragging" });
  }
  if (variant === "deplacer") rows[3].state = "menu";
  if (variant === "magasin") rows[1].state = "store";
  // Une nouvelle ligne reprend le magasin de la précédente.
  const nextStore = rows.length ? rows[rows.length - 1].store : null;
  return `    <div class="scrim"${only(vues)}></div>
    <section class="sheet sheet--full" role="dialog" aria-modal="true" aria-labelledby="${id}-titre"${only(vues)}>
      <header class="sheet__head">
        <div class="sheet__titles">
          <h2 class="sheet__title" id="${id}-titre">${title}</h2>${sub ? `
          <p class="sheet__sub">${sub}</p>` : ""}
        </div>
        <button class="iconbtn" type="button" aria-label="Fermer sans enregistrer">${icon("x")}</button>
      </header>
      <div class="sheet__body">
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
              <li class="ingredient ingredient--new">
                ${icon("plus")}
                <input class="input" type="text" placeholder="Ajouter un ingrédient" aria-label="Nouvel ingrédient" autocomplete="off" enterkeyhint="next">
                ${storeButton("Magasin du nouvel ingrédient", nextStore)}
              </li>
            </ul>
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

const platsMain = () => `${topbar({
  title: "Plats",
  sub: [`<span${only("liste filtre aucun conflit")}>${DISHES.length} plats</span>`, `<span${only("liste filtre aucun conflit")}>${Object.keys(CATS).length} catégories</span>`, `<span${only("vide")}>Aucun plat pour l'instant</span>`],
  actionsComment: "catégories et création",
  actions: `            <a class="btn btn--outline" href="categories.html">${icon("tags")}Catégories</a>
            <a class="btn btn--primary" href="plat.html?vue=nouveau">${icon("plus")}Nouveau plat</a>`,
  conflictVues: "liste filtre aucun conflit",
})}

        <main class="content">
${dishToolbar({ vues: "liste conflit", id: "recherche", value: "", pressed: "tous" })}
${dishToolbar({ vues: "filtre", id: "recherche-filtre", value: "po", pressed: "normal" })}
${dishToolbar({ vues: "aucun", id: "recherche-aucun", value: "tajine", pressed: "tous" })}

          <!-- Liste complète. Le doublon né d'un conflit suit l'original et porte la mention. -->
${dishList({ vues: "liste conflit", dishes: DISHES })}

          <!-- Recherche « po » + catégorie Normal -->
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
    body: `${shell({ page: "plats", fab: true, conflictVues: "liste filtre aucun conflit", main: platsMain() })}

${toast({ vues: "conflit", text: "Votre modification de «&nbsp;Gratin dauphinois&nbsp;» a été conservée à part.", action: "Voir" })}`,
  });

// Fond des panneaux de plat : la liste, sans ses variantes.
const platsMainBehind = () => `${topbar({
  title: "Plats",
  sub: [`<span>${DISHES.length} plats</span>`, `<span>${Object.keys(CATS).length} catégories</span>`],
  actionsComment: "catégories et création",
  actions: `            <a class="btn btn--outline" href="categories.html">${icon("tags")}Catégories</a>
            <a class="btn btn--primary" href="plat.html?vue=nouveau">${icon("plus")}Nouveau plat</a>`,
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

const plat = () =>
  htmlPage({
    title: "Plat",
    comment: `
Formulaire de plat, par-dessus la liste des plats : plein écran sur mobile,
boîte de dialogue sur desktop. Nom, catégories (plusieurs possibles, création
à la volée), ingrédients en texte libre avec leur magasin par défaut (ajout,
modification, suppression, ordre, choix et création d'un magasin), suppression
du plat, fiche d'un doublon né d'un conflit.

  ?vue=modifier|nouveau|categorie|reordonner|deplacer|magasin|suppression|conflit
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
    ],
    body: `${shell({ page: "plats", behind: true, fab: true, main: platsMainBehind() })}

${dishForm({ vues: "modifier suppression", id: "modifier", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true })}

${dishForm({ vues: "nouveau", id: "nouveau", title: "Nouveau plat", primary: "Créer le plat" })}

${dishForm({ vues: "categorie", id: "categorie", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "categorie" })}

${dishForm({ vues: "reordonner", id: "reordonner", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "reordonner" })}

${dishForm({ vues: "magasin", id: "magasin", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "magasin" })}

${dishForm({ vues: "deplacer", id: "deplacer", title: "Modifier le plat", name: GRATIN.name, cats: GRATIN.cats, ingredients: GRATIN.ingredients, stores: GRATIN.stores, primary: "Enregistrer", removable: true, variant: "deplacer" })}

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
et pictogramme), suppression avec confirmation. Jeu initial : Rapide, Normal,
Long, Froid ; « Végé » est un exemple de catégorie créée par le foyer.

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

/* ------------------------------------------------ Ajout d'un plat à un repas */

const pickRow = (d, checked) => `          <li>
            <button class="pickrow" type="button" role="checkbox" aria-checked="${checked}">
              <span class="pickrow__box">${icon("check")}</span>
              <span class="pickrow__main">
                <span class="pickrow__name">${d.name}</span>${d.conflict ? `
                ${conflictFlag(d.conflict)}` : ""}
                <span class="pickrow__tags">${d.cats.map(tag).join("")}</span>
              </span>
            </button>
          </li>`;

const picker = ({ vues, id, value, pressed, dishes, checked, count, create, empty }) => `    <div class="scrim"${only(vues)}></div>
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
${dishes.map((d) => pickRow(d, checked.includes(d.name))).join("\n")}
        </ul>` : ""}${create ? `
        <button class="pickrow pickrow--create" type="button">${icon("plus")}Créer «&nbsp;${create}&nbsp;»</button>` : ""}${empty ? `
        <div class="empty empty--plain">
          <span class="empty__mark">${icon("search")}</span>
          <h3 class="empty__title">Aucun plat nommé «&nbsp;${empty.toLowerCase()}&nbsp;»</h3>
          <p class="empty__text">Créez-le maintenant&nbsp;: il rejoindra vos plats et le dîner de lundi.</p>
          <button class="btn btn--primary" type="button">${icon("plus")}Créer «&nbsp;${empty}&nbsp;»</button>
        </div>` : ""}
      </div>
      <footer class="sheet__foot">
        <button class="btn btn--primary btn--wide" type="button"${count ? "" : ' aria-disabled="true"'}>${count ? `Ajouter ${plural(count, "plat", "plats")}` : "Choisissez un plat"}</button>
      </footer>
    </section>`;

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

const PICK_VUES = "choix recherche aucun creation detail";

const ajoutPlat = () =>
  htmlPage({
    title: "Ajouter un plat à un repas",
    comment: `
Depuis la vue semaine : « + » sur un repas ouvre le choix des plats (panneau
qui monte du bas sur mobile, boîte de dialogue sur desktop) ; toucher un plat
d'un repas ouvre sa fiche, d'où on le retire du repas.

  ?vue=choix|recherche|aucun|creation|detail|retire
  ?theme=light|dark`,
    vues: [
      ["choix", "Choisir"],
      ["recherche", "Recherche"],
      ["aucun", "Sans résultat"],
      ["creation", "Créer"],
      ["detail", "Fiche"],
      ["retire", "Retiré"],
    ],
    body: `    <!-- La semaine, en fond. Dans l'écran « retire », le gratin a quitté le déjeuner de dimanche. -->
${shell({ page: "semaine", behind: PICK_VUES, main: weekMain({ day: "dim-20", name: GRATIN.name, vues: PICK_VUES }) })}

${picker({ vues: "choix", id: "choix", value: "", pressed: "tous", dishes: DISHES, checked: ["Omelette aux champignons", "Soupe de potimarron"], count: 2 })}

${picker({ vues: "recherche", id: "recherche", value: "po", pressed: "normal", dishes: FILTERED, checked: ["Soupe de potimarron"], count: 2, create: "Po" })}

${picker({ vues: "aucun", id: "aucun", value: "tajine de poulet", pressed: "tous", dishes: [], checked: [], count: 0, empty: "Tajine de poulet" })}

${dishForm({ vues: "creation", id: "creation", title: "Nouveau plat", sub: "Il sera ajouté au dîner de lundi 21 décembre.", name: "Tajine de poulet", primary: "Créer et ajouter" })}

${dishDetail({ vues: "detail" })}

${toast({ vues: "retire", text: "Gratin dauphinois retiré du déjeuner de dimanche.", action: "Annuler" })}`,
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

const emailStep = ({ vues, id, title, text, value = "", error = "", notice = "", later = false }) => `      <section class="auth__card"${only(vues)} aria-labelledby="${id}-titre">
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
        <p class="auth__note">Application privée, réservée aux deux adresses du foyer. Pas de mot de passe, pas d'inscription.</p>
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
  ?theme=light|dark`,
    vues: [
      ["email", "E-mail"],
      ["refusee", "Adresse refusée"],
      ["code", "Code"],
      ["incorrect", "Code incorrect"],
      ["expire", "Code expiré"],
      ["session", "Session expirée"],
    ],
    body: `    <main class="auth">
${emailStep({ vues: "email", id: "email", title: "Connexion", text: "Saisissez votre adresse e-mail&nbsp;: vous recevrez un lien et un code de connexion." })}

${emailStep({ vues: "refusee", id: "refusee", title: "Connexion", text: "Saisissez votre adresse e-mail&nbsp;: vous recevrez un lien et un code de connexion.", value: "camile@example.com", error: "Cette adresse n'est pas autorisée. Vérifiez qu'il s'agit bien de l'une des deux adresses du foyer." })}

${codeStep({ vues: "code", id: "code", digits: "482", state: "" })}

${codeStep({ vues: "incorrect", id: "incorrect", digits: "482915", state: "error", error: "Code incorrect. Vérifiez les six chiffres&nbsp;: il vous reste 2&nbsp;essais." })}

${codeStep({ vues: "expire", id: "expire", digits: "", state: "off", error: "Ce code a expiré. Demandez-en un nouveau&nbsp;: il arrive en quelques secondes.", expired: true })}

${emailStep({ vues: "session", id: "session", title: "Reconnectez-vous", text: "Votre session a expiré. Recevez un nouveau code pour reprendre la synchronisation.", value: EMAIL, notice: sessionNotice, later: true })}
    </main>`,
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
    text: "Le foyer gère ses catégories depuis l'écran Plats. Quatre sont fournies au départ (Rapide, Normal, Long, Froid) et se modifient comme les autres. Une catégorie a un nom, une des six teintes de la palette et, si on veut, un pictogramme. La supprimer ne supprime aucun plat.",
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
    text: "Depuis la vue semaine, «&nbsp;+&nbsp;» ouvre le choix des plats : un panneau qui monte du bas sur mobile, une boîte de dialogue sur desktop. On coche un ou plusieurs plats, on filtre par nom ou par catégorie, et si le plat n'existe pas on le crée sans quitter le repas. Toucher un plat de la semaine ouvre sa fiche, d'où on le retire du repas ; le retrait est immédiat et annulable.",
    rows: [
      [
        phone("Choix", "ajout-plat.html?theme=light", "Ajout d'un plat, choix, mobile, thème clair"),
        phone("Choix (sombre)", "ajout-plat.html?theme=dark", "Ajout d'un plat, choix, mobile, thème sombre"),
        phone("Recherche et filtre", "ajout-plat.html?theme=light&vue=recherche", "Ajout d'un plat, recherche et filtre"),
        phone("Aucun résultat", "ajout-plat.html?theme=light&vue=aucun", "Ajout d'un plat, recherche sans résultat"),
      ],
      [
        phone("Création à la volée", "ajout-plat.html?theme=light&vue=creation", "Ajout d'un plat, création à la volée"),
        phone("Fiche d'un plat du repas", "ajout-plat.html?theme=light&vue=detail", "Fiche d'un plat prévu, retrait du repas"),
        phone("Plat retiré", "ajout-plat.html?theme=light&vue=retire", "Plat retiré d'un repas, annulation possible"),
        phone("Plat retiré (sombre)", "ajout-plat.html?theme=dark&vue=retire", "Plat retiré d'un repas, thème sombre"),
      ],
      [desktop("Choix — desktop", "ajout-plat.html?theme=light", "Ajout d'un plat, choix, desktop, thème clair")],
      [desktop("Fiche d'un plat du repas — desktop, sombre", "ajout-plat.html?theme=dark&vue=detail", "Fiche d'un plat prévu, desktop, thème sombre")],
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
    </style>
  </head>
  <body>
    <h1>Planche des maquettes</h1>
    <p>
      Maquettes statiques des tickets #3 et #13. Chaque cadre affiche une maquette à sa largeur réelle :
      375&nbsp;px pour le mobile, 1280&nbsp;px pour le desktop. Ouvrez une maquette seule pour la manipuler ;
      le bouton «&nbsp;Maquette&nbsp;» en bas à droite y change le thème, l'état de synchronisation et l'écran affiché.
    </p>
    <div class="links">
      <a href="#semaine">Vue semaine</a>
      <a href="#plats">Plats</a>
      <a href="#plat">Formulaire de plat</a>
      <a href="#conflit">Conflit</a>
      <a href="#categories">Catégories</a>
      <a href="#ajout">Ajout à un repas</a>
      <a href="#connexion">Connexion</a>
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
write("categories.html", categories());
write("ajout-plat.html", ajoutPlat());
write("connexion.html", connexion());
write("index.html", board());
