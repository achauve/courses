/*
 * Outil de maquette — ne fait PAS partie de l'interface à développer.
 *
 * Applique les variantes de la maquette sur <html> :
 *   thème     classe .dark                 ?theme=light|dark (défaut : système)
 *   état      data-etat="…"                ?etat=a-jour|synchro|hors-ligne|erreur|reconnexion
 *   écran     data-vue="…"                 ?vue=…  (liste propre à chaque page, lue dans data-vues)
 *
 * et ajoute un petit panneau « Maquette » pour en changer à la main.
 * Le panneau est masqué quand la page est dans une iframe (planche index.html)
 * ou avec ?outils=0. Sans JavaScript, la page affiche l'état nominal en clair.
 */
(function () {
  var root = document.documentElement;
  var params = new URLSearchParams(location.search);
  var groups = [
    { key: "theme", label: "Thème", options: [["light", "Clair"], ["dark", "Sombre"]] },
  ];
  var state = {
    theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  };
  // Les pages sans coque applicative (connexion) n'ont pas d'état de synchronisation.
  if (root.dataset.etat) {
    groups.push({ key: "etat", label: "Synchronisation", options: [["a-jour", "À jour"], ["synchro", "Synchro"], ["hors-ligne", "Hors ligne"], ["erreur", "Erreur"], ["reconnexion", "Reconnexion"]] });
    state.etat = root.dataset.etat;
  }
  // Écrans de la page : data-vues="cle:Libellé|cle:Libellé", le premier est celui par défaut.
  if (root.dataset.vues) {
    groups.unshift({ key: "vue", label: "Écran", options: root.dataset.vues.split("|").map(function (v) { return v.split(":"); }) });
    state.vue = root.dataset.vue;
  }
  groups.forEach(function (g) {
    var v = params.get(g.key);
    if (v && g.options.some(function (o) { return o[0] === v; })) state[g.key] = v;
  });

  function apply() {
    root.classList.toggle("dark", state.theme === "dark");
    if (state.etat) root.dataset.etat = state.etat;
    if (state.vue) root.dataset.vue = state.vue;
    // Barre des magasins : le saut est immédiat, sans défilement animé.
    root.style.scrollBehavior = state.vue === "barre" ? "auto" : "";
    // Fond d'un panneau : inerte seulement dans les écrans où le panneau est ouvert.
    Array.prototype.forEach.call(document.querySelectorAll("[data-inert-vues]"), function (el) {
      var behind = el.dataset.inertVues.split(" ").indexOf(state.vue) !== -1;
      el.inert = behind;
      if (behind) el.setAttribute("aria-hidden", "true");
      else el.removeAttribute("aria-hidden");
    });
    // Formulaire en cours de saisie : ouvert sur sa dernière ligne, comme sur le téléphone.
    Array.prototype.forEach.call(document.querySelectorAll("[data-scroll-end]"), function (el) {
      el.scrollTop = el.scrollHeight;
    });
    // Barre des magasins : la pastille de l'écran affiché est enfoncée, et amenée dans la barre.
    Array.prototype.forEach.call(document.querySelectorAll("[data-vers][aria-pressed]"), function (el) {
      if (!el.offsetParent || state.vue === "filtre-fini") return;
      el.setAttribute("aria-pressed", String(el.dataset.vers === state.vue));
    });
    Array.prototype.forEach.call(document.querySelectorAll(".storepill[aria-pressed=true]"), center);
  }
  function center(pill) {
    var bar = pill.parentNode;
    if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = pill.offsetLeft - (bar.clientWidth - pill.offsetWidth) / 2;
  }
  apply();
  document.addEventListener("DOMContentLoaded", apply);
  window.addEventListener("load", apply);

  // Essai des variantes d'accès à un magasin (courses.html, ticket #276) : ces gestes sont
  // jouables, pour choisir en les essayant. Le reste de la maquette est à l'arrêt.
  document.addEventListener("DOMContentLoaded", function () {
    // Variante A : la pastille du magasin à l'écran est marquée ; après un appui, celle du
    // magasin touché, jusqu'au prochain défilement au doigt.
    var links = document.querySelectorAll(".storepill[href]");
    var asked = null;
    function mark() {
      var now = asked;
      if (!now) Array.prototype.forEach.call(links, function (a) {
        var section = document.getElementById(a.hash.slice(1));
        if (section.offsetParent && section.getBoundingClientRect().top <= 60) now = a;
      });
      Array.prototype.forEach.call(links, function (a) {
        if ((a === now) === a.hasAttribute("aria-current")) return;
        if (a !== now) return a.removeAttribute("aria-current");
        a.setAttribute("aria-current", "true");
        center(a);
      });
    }
    if (links.length) {
      asked = location.hash && document.querySelector('.storepill[href="' + location.hash + '"]');
      ["wheel", "touchmove"].forEach(function (type) {
        window.addEventListener(type, function (e) { if (!(e.target.closest && e.target.closest(".storebar"))) asked = null; }, { passive: true });
      });
      window.addEventListener("scroll", mark, { passive: true });
      window.addEventListener("load", mark);
      mark();
    }
    document.addEventListener("click", function (e) {
      var el = e.target.closest && e.target.closest(".storepill[href], [data-vers], [data-plier]");
      if (!el) return;
      if (el.hash) {
        asked = el;
        mark();
      } else if (el.dataset.vers) {
        state.vue = el.dataset.vers;
        apply();
        var list = document.querySelector(".shopgrid--filter");
        if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ behavior: "instant" });
      } else if (el.dataset.plier === "un") {
        var open = el.getAttribute("aria-expanded") !== "true";
        fold(el, open);
      } else {
        var opened = Array.prototype.filter.call(document.querySelectorAll("[data-plier=un]"), function (b) { return b.offsetParent; });
        var some = opened.some(function (b) { return b.getAttribute("aria-expanded") === "true"; });
        opened.forEach(function (b) { fold(b, !some); });
      }
      labels();
    });
    function fold(button, open) {
      button.setAttribute("aria-expanded", String(open));
      document.getElementById(button.getAttribute("aria-controls")).hidden = !open;
    }
    function labels() {
      var buttons = Array.prototype.filter.call(document.querySelectorAll("[data-plier=un]"), function (b) { return b.offsetParent; });
      var some = buttons.some(function (b) { return b.getAttribute("aria-expanded") === "true"; });
      var all = document.querySelector("[data-plier=tout]");
      if (all && buttons.length) all.textContent = some ? "Tout replier" : "Tout déplier";
    }
    window.addEventListener("load", labels);
  });

  var framed = window.self !== window.top;
  if (framed) {
    // Dans la planche, le cadre « téléphone » doit offrir 375 px utiles : pas de barre de défilement classique.
    var s = document.createElement("style");
    s.textContent = "html{scrollbar-width:none}html::-webkit-scrollbar{display:none}";
    document.head.appendChild(s);
    // Et il s'ouvre directement sur le jour visé par l'ancre (#lun-21), sans animation
    // et sans faire défiler la planche elle-même.
    window.addEventListener("load", function () {
      var target = location.hash && document.getElementById(location.hash.slice(1));
      if (!target) return;
      var strip = document.querySelector(".daystrip");
      var offset = strip && strip.offsetHeight ? strip.offsetHeight + 8 : target.matches(".shopsection") ? parseFloat(getComputedStyle(target).scrollMarginTop) || 0 : 16;
      window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - offset, behavior: "instant" });
    });
  }
  if (framed || params.get("outils") === "0") return;

  var css =
    ".mk{position:fixed;right:12px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:100;font:12px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--background)}" +
    "@media (min-width:64rem){.mk{bottom:12px}}" +
    ".mk summary{display:flex;align-items:center;min-height:24px;margin-left:auto;width:max-content;padding:0 10px;border-radius:999px;background:var(--foreground);font-size:11px;cursor:pointer;list-style:none;opacity:.6}" +
    ".mk summary::-webkit-details-marker{display:none}" +
    ".mk[open] summary{opacity:1;margin-top:8px}" +
    ".mk[open]{display:flex;flex-direction:column-reverse}" +
    ".mk__panel{width:268px;padding:12px;border-radius:12px;background:var(--foreground);box-shadow:0 8px 24px rgb(0 0 0/.25)}" +
    ".mk__group+.mk__group{margin-top:10px}" +
    ".mk__label{margin-bottom:4px;opacity:.7}" +
    ".mk__options{display:flex;flex-wrap:wrap;gap:4px}" +
    ".mk__options button{flex:1 0 auto;min-height:32px;padding:0 8px;border:1px solid color-mix(in srgb,var(--background) 35%,transparent);border-radius:8px;background:none;color:inherit;font:inherit;cursor:pointer}" +
    ".mk__options button[aria-pressed=true]{background:var(--background);color:var(--foreground);border-color:var(--background)}";

  document.addEventListener("DOMContentLoaded", function () {
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    var box = document.createElement("details");
    box.className = "mk";
    box.innerHTML = "<summary>Maquette</summary><div class='mk__panel'></div>";
    var panel = box.lastChild;

    groups.forEach(function (g) {
      var group = document.createElement("div");
      group.className = "mk__group";
      group.innerHTML = "<div class='mk__label'>" + g.label + "</div><div class='mk__options'></div>";
      g.options.forEach(function (o) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = o[1];
        b.setAttribute("aria-pressed", String(state[g.key] === o[0]));
        b.addEventListener("click", function () {
          state[g.key] = o[0];
          apply();
          Array.prototype.forEach.call(group.querySelectorAll("button"), function (x) {
            x.setAttribute("aria-pressed", String(x === b));
          });
        });
        group.lastChild.appendChild(b);
      });
      panel.appendChild(group);
    });
    document.body.appendChild(box);
  });
})();
