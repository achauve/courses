/*
 * Planche des fondations : génère fondations.html (appelé par build.mjs).
 */
const icon = (n, extra = '') => `<span class="icon icon-${n}${extra}" aria-hidden="true"></span>`;
const sw = (token, on, note) => `<div class="sw"><div class="sw__chip" style="background: var(--${token}); color: var(--${on})" data-token="--${token}">Aa</div><div class="sw__name">--${token}</div><div class="sw__note">${note}</div></div>`;
const groups = [
  ['Surfaces', [
    ['background', 'foreground', 'Fond de page'],
    ['card', 'card-foreground', 'Cartes, barres de navigation'],
    ['muted', 'muted-foreground', 'En-têtes de table, survol discret'],
    ['secondary', 'secondary-foreground', 'Avatars, boutons secondaires'],
    ['accent', 'accent-foreground', 'Survol, onglet actif'],
    ['today', 'today-foreground', 'Jour courant'],
  ]],
  ['Marque et traits', [
    ['primary', 'primary-foreground', 'Terre cuite : action, jour courant'],
    ['foreground', 'background', 'Texte principal'],
    ['muted-foreground', 'background', 'Texte secondaire'],
    ['border', 'foreground', 'Séparateurs décoratifs'],
    ['input', 'background', 'Contours cliquables (≥ 3:1)'],
    ['today-border', 'foreground', 'Contour du jour courant'],
  ]],
  ['États', [
    ['success', 'success-foreground', 'Confirmé, synchronisé'],
    ['success-soft', 'success', 'Fond de confirmation'],
    ['warning', 'warning-foreground', 'Hors ligne, en attente'],
    ['warning-soft', 'warning', 'Bandeau hors ligne'],
    ['destructive', 'destructive-foreground', 'Erreur, suppression'],
    ['destructive-soft', 'destructive', 'Bandeau d’erreur'],
  ]],
];
const panel = (theme, label) => `      <div class="panel ${theme}">
        <h3 class="panel__title">${label}</h3>
${groups.map(([t, list]) => `        <h4>${t}</h4>
        <div class="swatches">
          ${list.map((s) => sw(...s)).join('\n          ')}
        </div>`).join('\n')}

        <h4>Étiquettes de catégorie</h4>
        <div class="line">
          <span class="tag tag--honey">${icon('zap')}Rapide</span>
          <span class="tag tag--sky">${icon('snowflake')}Froid</span>
          <span class="tag tag--sage">${icon('flame')}Au four</span>
          <span class="tag tag--plum">${icon('soup')}Mijoté</span>
          <span class="tag tag--sand">${icon('leaf')}Végé</span>
          <span class="tag tag--clay">Libre</span>
        </div>

        <h4>Boutons</h4>
        <div class="line">
          <button class="btn btn--primary" type="button">Enregistrer</button>
          <button class="btn btn--outline" type="button">${icon('shopping-basket')}Liste de courses<span class="count">23</span></button>
          <button class="btn btn--ghost" type="button">Annuler</button>
          <button class="btn btn--danger" type="button">Réessayer</button>
          <button class="btn btn--destructive" type="button">Supprimer</button>
          <button class="btn btn--primary" type="button" aria-disabled="true">Désactivé</button>
        </div>
        <div class="line">
          <button class="iconbtn iconbtn--add" type="button" aria-label="Ajouter un plat">${icon('plus')}</button>
          <button class="iconbtn iconbtn--quiet" type="button" aria-label="Ajouter un plat (créneau sans repas)">${icon('plus')}</button>
          <span class="badge badge--today">Aujourd’hui</span>
        </div>

        <h4>Champs, filtres et choix</h4>
        <div class="line">
          <input class="input" style="max-width: 13rem" type="text" value="Gratin dauphinois" aria-label="Exemple de champ">
          <input class="input input--error" style="max-width: 13rem" type="text" value="camile@example.com" aria-label="Exemple de champ en erreur">
        </div>
        <div class="chips">
          <button class="chip" type="button" aria-pressed="true">${icon('check')}Au four</button>
          <button class="chip" type="button" aria-pressed="false">${icon('snowflake')}Froid</button>
          <button class="chip chip--new" type="button">${icon('plus')}Nouvelle catégorie</button>
        </div>
        <div class="line">
          <button class="storebtn" type="button">${icon('store')}<span class="storebtn__name">Supermarché</span>${icon('chevron-down')}</button>
          <button class="storebtn storebtn--none" type="button">${icon('store')}<span class="storebtn__name">Sans magasin</span>${icon('chevron-down')}</button>
        </div>
        <div class="line">
          <span class="flag">${icon('copy')}Conflit · Alex, 18/12 à 19:42</span>
        </div>

        <h4>Article de la liste de courses</h4>
        <ul class="shoplist" style="max-width: 24rem">
          <li class="shoprow"><button class="shopcheck" type="button" role="checkbox" aria-checked="false"><span class="pickrow__box">${icon('check')}</span><span class="shopcheck__main"><span class="shopcheck__label">Pâtes</span><span class="shopcheck__meta">Pâtes au pesto</span></span></button></li>
          <li class="shoprow"><button class="shopcheck" type="button" role="checkbox" aria-checked="mixed"><span class="pickrow__box">${icon('minus')}</span><span class="shopcheck__main"><span class="shopcheck__label">Œufs</span><span class="shopcheck__meta">Reste pour Omelette aux champignons · déjà pris pour Quiche lorraine</span></span></button></li>
          <li class="shoprow shoprow--done"><button class="shopcheck" type="button" role="checkbox" aria-checked="true"><span class="pickrow__box">${icon('check')}</span><span class="shopcheck__main"><span class="shopcheck__label">Lait</span><span class="shopcheck__meta">3 plats · Croque-monsieur, Gratin dauphinois, Quiche lorraine</span></span></button></li>
        </ul>

        <h4>Synchronisation</h4>
        <div class="line">
          <span class="state"><span class="iconbtn">${icon('cloud-check')}</span>À jour</span>
          <span class="state"><span class="iconbtn">${icon('refresh-cw', ' spin')}</span>Synchro</span>
          <span class="state"><span class="iconbtn iconbtn--warning">${icon('cloud-off')}</span>Hors ligne</span>
          <span class="state"><span class="iconbtn iconbtn--error">${icon('triangle-alert')}</span>Erreur</span>
          <span class="state"><span class="iconbtn iconbtn--warning">${icon('key-round')}</span>Reconnexion requise</span>
          <span class="state"><span class="pending" style="margin: 0 0.5rem">${icon('cloud-upload')}</span>Plat en attente d’envoi</span>
        </div>
        <div class="banner banner--warning">
          ${icon('cloud-off')}
          <div class="banner__body"><p><span class="banner__title">Hors ligne.</span> Vos 2 modifications sont enregistrées sur cet appareil et partiront au retour du réseau.</p></div>
        </div>
        <div class="banner banner--error">
          ${icon('triangle-alert')}
          <div class="banner__body"><p><span class="banner__title">Synchronisation impossible.</span> Vos 2 modifications restent enregistrées sur cet appareil.</p><button class="btn btn--danger" type="button">Réessayer</button></div>
        </div>
      </div>`;

const type = [
  ['display', '1.875rem', '2.25rem', 600, 'Cette semaine', 'Titre de page — desktop · text-3xl font-display font-semibold'],
  ['display', '1.625rem', '2rem', 600, 'Cette semaine', 'Titre de page — mobile · text-[1.625rem] font-display font-semibold'],
  ['display', '1.5rem', '2rem', 600, 'Samedi', 'Jour courant — mobile · text-2xl font-display font-semibold'],
  ['display', '1.25rem', '1.75rem', 600, 'Dimanche', 'Jour · text-xl font-display font-semibold'],
  ['sans', '1rem', '1.5rem', 500, 'Chapon rôti aux marrons', 'Nom de plat · text-base font-medium'],
  ['sans', '0.875rem', '1.25rem', 400, 'Du sam. 19 au ven. 25 décembre · 9 repas sur 14 planifiés', 'Texte secondaire · text-sm'],
  ['sans', '0.75rem', '1rem', 600, 'DÉJEUNER', 'Intitulé de créneau · text-xs font-semibold uppercase tracking-[0.08em]', 'letter-spacing: 0.08em'],
  ['sans', '0.75rem', '1rem', 600, 'Rapide', 'Étiquette, onglet, pastille · text-xs font-semibold'],
];
export const buildFondations = () => `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Fondations — design system</title>
    <!-- Planche des fondations : les deux thèmes côte à côte, lus directement dans tokens.css. -->
    <link rel="stylesheet" href="tokens.css">
    <link rel="stylesheet" href="icons.css">
    <link rel="stylesheet" href="mockup.css">
    <style>
      body { padding: 2.5rem 2rem 4rem; }
      .wrap { max-width: 82rem; margin-inline: auto; }
      h1, h2 { font-family: var(--typeface-display); font-weight: 600; letter-spacing: -0.01em; }
      h1 { font-size: 2.25rem; line-height: 2.5rem; }
      h2 { margin-top: 3.5rem; font-size: 1.5rem; line-height: 2rem; }
      h4 { margin: 1.75rem 0 0.75rem; color: var(--muted-foreground); font-size: 0.75rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
      .lead { max-width: 46rem; margin-top: 0.5rem; color: var(--muted-foreground); }
      .lead a { color: var(--primary); font-weight: 600; }
      .themes { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 30rem), 1fr)); gap: 1.5rem; margin-top: 1.25rem; }
      .panel { padding: 1.5rem; border: 1px solid var(--border); border-radius: calc(var(--radius) + 4px); background: var(--background); color: var(--foreground); }
      .panel__title { font-family: var(--typeface-display); font-size: 1.25rem; font-weight: 600; line-height: 1.75rem; }
      .swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: 0.75rem; }
      .sw__chip { display: flex; align-items: flex-end; justify-content: space-between; height: 4rem; padding: 0.5rem 0.625rem; border: 1px solid var(--border); border-radius: var(--radius); font-weight: 600; }
      .sw__chip::after { content: attr(data-hex); font: 0.6875rem ui-monospace, SFMono-Regular, Menlo, monospace; text-transform: uppercase; }
      .sw__name { margin-top: 0.375rem; font: 0.75rem ui-monospace, SFMono-Regular, Menlo, monospace; }
      .sw__note { color: var(--muted-foreground); font-size: 0.75rem; line-height: 1rem; }
      .line { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-top: 0.5rem; }
      .state { display: inline-flex; align-items: center; margin-right: 0.5rem; font-size: 0.875rem; }
      .specimen { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; margin-top: 1.25rem; padding: 1.5rem; border: 1px solid var(--border); border-radius: calc(var(--radius) + 4px); background: var(--card); }
      .specimen__meta { color: var(--muted-foreground); font: 0.75rem ui-monospace, SFMono-Regular, Menlo, monospace; }
      .scale { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 1.5rem; margin-top: 1.25rem; }
      .scale figure { margin: 0; font: 0.75rem ui-monospace, SFMono-Regular, Menlo, monospace; text-align: center; }
      .scale figcaption { margin-top: 0.375rem; color: var(--muted-foreground); }
      .space { width: 3rem; background: var(--primary); border-radius: 2px; }
      .radius { width: 4.5rem; height: 4.5rem; border: 1.5px solid var(--primary); background: var(--today); }
    </style>
  </head>
  <body>
    <div class="wrap">
      <h1>Fondations</h1>
      <p class="lead">
        Tout ce qui s'affiche ici est lu dans <code>tokens.css</code> : la planche ne contient aucune couleur en dur.
        Les ratios de contraste et les règles d'usage sont dans le <code>README.md</code> du dossier <code>design/</code>.
        <a href="index.html">Retour à la planche des maquettes</a>
      </p>

      <h2>Couleurs, composants et états</h2>
      <div class="themes">
${panel('light', 'Thème clair')}
${panel('dark', 'Thème sombre')}
      </div>

      <h2>Typographie</h2>
      <p class="lead">
        Titres et noms de jours en serif (<code>--typeface-display</code>), tout le reste dans la police système (<code>--typeface-sans</code>).
        La maquette utilise les polices déjà présentes sur l'appareil ; l'application embarquera Fraunces pour les titres.
      </p>
      <div class="specimen">
${type.map(([f, size, lh, w, text, meta, extra]) => `        <div>
          <div style="font-family: var(--typeface-${f}); font-size: ${size}; line-height: ${lh}; font-weight: ${w};${extra ? ' ' + extra + ';' : ''}">${text}</div>
          <div class="specimen__meta">${meta} · ${parseFloat(size) * 16}/${parseFloat(lh) * 16} px</div>
        </div>`).join('\n')}
      </div>

      <h2>Espacements</h2>
      <p class="lead">Grille de 4&nbsp;px, soit l'échelle par défaut de Tailwind. Les valeurs ci-dessous sont celles qu'utilisent les maquettes.</p>
      <div class="scale">
${[[1, 4], [2, 8], [3, 12], [4, 16], [6, 24], [8, 32], [12, 48]].map(([t, px]) => `        <figure><div class="space" style="height: ${px}px"></div><figcaption>${t} · ${px}px</figcaption></figure>`).join('\n')}
      </div>

      <h2>Rayons</h2>
      <p class="lead">Dérivés de <code>--radius</code> (12&nbsp;px) comme dans shadcn/ui. Pastilles, étiquettes et boutons ronds en rayon complet.</p>
      <div class="scale">
${[['sm', 'calc(var(--radius) - 4px)', '8px'], ['md', 'calc(var(--radius) - 2px)', '10px'], ['lg', 'var(--radius)', '12px'], ['xl', 'calc(var(--radius) + 4px)', '16px'], ['full', '999px', '∞']].map(([n, v, px]) => `        <figure><div class="radius" style="border-radius: ${v}"></div><figcaption>${n} · ${px}</figcaption></figure>`).join('\n')}
      </div>
    </div>
    <script>
      // Affiche la valeur réelle de chaque token sur sa pastille.
      document.querySelectorAll("[data-token]").forEach(function (el) {
        el.dataset.hex = getComputedStyle(el).getPropertyValue(el.dataset.token).trim();
      });
    </script>
  </body>
</html>
`;
