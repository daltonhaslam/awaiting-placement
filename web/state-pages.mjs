// Build-time emitters for the machine-readable surface: per-state hospital tables (/state/<xx>/ and /state/), robots.txt,
// sitemap.xml, llms.txt, and the home page's JSON-LD. Everything is a pure function of the parsed contract (the object
// that becomes #ap-data) and the site constants, so a rebuild is byte-identical: no dates, no unordered iteration.
// The numbers use the hospital profile's own formatters (src/js/format.js) and wording; nothing is retyped here.
import { fmtDays, fmtNum, fmtPct, fmtSigned, plural, shownGap } from './src/js/format.js';
import { link } from './src/js/router.js';
import { hcrisSource } from './src/js/content.js';
import { SITE, DISCLAIMER } from './src/js/site.js';
import { CHECK_DATA_NOTE, LEFT_OUT_NOTE } from './src/js/views/hospital.js';
import { excludedCount } from './src/js/views/methodsCopy.js';

const DASH = '—';
// The profile's own wording for a flagged occupancy figure (views/hospital.js), shown instead of a number.
const OCC_FLAGGED = 'looks off in this cost report';
const SUBJECT = 'Medicare Advantage and hospital length of stay';

export const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico', GU: 'Guam', VI: 'U.S. Virgin Islands', AS: 'American Samoa',
  MP: 'Northern Mariana Islands',
};

// Text and attribute values: a quote, ampersand or angle bracket in a name never ends a tag or an attribute.
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// JSON inside <script type="application/ld+json">: '<' is escaped, so no string can close the element.
export const ldJson = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
// Locale-aware, fixed-locale compare: "Carilion" sorts before "CJW" as a reader expects, and the order never depends on the machine.
const collator = new Intl.Collator('en', { sensitivity: 'base' });
const byText = collator.compare;
// The state pages' own stylesheet is the page's CSS plus this rule; the inlined copy in index.html is untouched.
export const STATE_CSS = 'caption{text-align:left}';

export const statePath = (st) => `/state/${st.toLowerCase()}/`;
export const stateName = (st) => STATE_NAMES[st] ?? st;

// [{ st, name, hospitals }] for every state with at least one hospital, sorted by name (then CCN, so ties are stable).
// The contract holds only hospitals that passed the data checks, so excluded ones never appear.
export function stateGroups(D) {
  const by = new Map();
  for (const x of D.hospitals) {
    if (!x.st) continue;
    if (!by.has(x.st)) by.set(x.st, []);
    by.get(x.st).push(x);
  }
  return [...by.entries()]
    .map(([st, hospitals]) => ({ st, name: stateName(st), hospitals: hospitals.sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id)) }))
    .filter((g) => g.hospitals.length > 0)
    .sort((a, b) => byText(a.name, b.name) || byText(a.st, b.st));
}

// One shared sentence about who is left out, from the same meta the Methods table reads (counts are never typed here).
export function exclusionNote(D) {
  const m = D.meta ?? {};
  const excluded = excludedCount(m);
  const states = m.rules?.excludedStates ?? [];
  return `${LEFT_OUT_NOTE} Listed here: ${fmtNum(m.nClean)} of ${fmtNum(m.nAcute)} short-term acute care ${plural(m.nAcute, 'report')} for FY${m.latestFy}; `
    + `${fmtNum(excluded)} ${plural(excluded, 'is', 'are')} left out${states.length ? `, including every hospital in ${new Intl.ListFormat('en', { type: 'conjunction' }).format(states.map(stateName))}` : ''}. `
    + 'The rules and the count for each are on the Methods page.';
}

const sources = (D) => {
  const find = (re) => (D.content?.sources ?? []).find((s) => re.test(s.label));
  return { hcris: hcrisSource(D), hgi: find(/Hospital General Information/i), medpac: find(/MedPAC, Report to the Congress/i) };
};
const abs = (path) => `${SITE.url}${path}`;
const person = { '@type': 'Person', name: 'Dalton Haslam' };

export function websiteLd(D) {
  return {
    '@context': 'https://schema.org', '@type': 'WebSite', name: SITE.name, url: abs('/'),
    description: `Medicare Advantage patients stay longer in the hospital before post-acute care. What those days mean for beds. Profiles of ${fmtNum(D.meta.nClean)} hospitals, FY${D.meta.latestFy} cost reports.`,
    creator: person,
  };
}

function datasetLd(D, { name, description, path }) {
  const { hcris } = sources(D);
  return {
    '@context': 'https://schema.org', '@type': 'Dataset', name, description, url: abs(path), creator: person,
    ...(hcris?.url ? { isBasedOn: hcris.url } : {}), temporalCoverage: `FY${D.meta.latestFy}`,
  };
}

// The cells of one hospital row, as the profile shows each figure: beds and the MA share, occupancy (or its own
// "looks off" wording when flagged), and the stay gap from the displayed stay lengths. A missing value is the em dash.
export function hospitalCells(x) {
  return {
    beds: fmtNum(x.beds),
    occ: x.occFlag ? OCC_FLAGGED : fmtPct(x.occ),
    ma: fmtPct(x.ma),
    maDays: fmtDays(x.maAlos),
    ffsDays: fmtDays(x.ffsAlos),
    gap: fmtSigned(shownGap(x), fmtDays) + (x.checkData ? ' (check data)' : ''),
  };
}

const COLS = [
  ['CCN', false], ['Hospital', false], ['City', false], ['Beds', true], ['Occupancy', true],
  ['MA share of Medicare discharges', true],
  ['Stay, Medicare Advantage', true], ['Stay, traditional Medicare', true], ['Stay gap, MA vs traditional Medicare', true],
];

// Shared page frame. `assets` = { cssHref, preload, footer }. No script: the tables read as plain HTML.
function page(D, { title, description, path, ld, body }, assets) {
  const canon = abs(path);
  const header = `<header class="topbar" id="topbar"><a class="wordmark" href="/">${esc(SITE.name)}</a>`
    + `<nav class="sections" aria-label="Sections"><a href="/#methods">Methods</a><span aria-hidden="true"> · </span><a href="/state/">States</a></nav></header>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
    + `<meta name="color-scheme" content="light dark"><title>${esc(title)}</title><meta name="description" content="${esc(description)}">`
    + `<link rel="canonical" href="${esc(canon)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">`
    + `<meta property="og:type" content="website"><meta property="og:url" content="${esc(canon)}"><meta property="og:site_name" content="${esc(SITE.name)}">`
    + `<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="apple-touch-icon" href="/apple-touch-icon.png">${assets.preload}`
    + `<link rel="stylesheet" href="${assets.cssHref}">${ld}</head><body><a class="skip" href="#main">Skip to content</a>${header}`
    + `<main id="main" tabindex="-1"><div class="wrap view">${body}</div></main><footer class="footer" id="footer">${assets.footer}</footer></body></html>\n`;
}

function sourceLine(D) {
  const { hcris, hgi } = sources(D);
  const a = (s, text) => (s?.url ? `<a href="${esc(s.url)}">${esc(text)}</a>` : esc(text));
  return `Data: ${a(hcris, 'CMS hospital cost reports (HCRIS, form CMS-2552-10)')}, FY${esc(D.meta.latestFy)}; hospital names and cities from ${a(hgi, 'CMS Hospital General Information')}. `
    + `${esc(DISCLAIMER)}`;
}

export function renderStatePage(D, group, assets) {
  const { st, name, hospitals } = group;
  const path = statePath(st);
  const rows = hospitals.map((x) => {
    const c = hospitalCells(x);
    return `<tr><td>${esc(x.id)}</td><th scope="row" class="dtable__name"><a href="/${link('hospital', x.id)}">${esc(x.name)}</a></th><td>${esc(x.city ?? DASH)}</td>`
      + `<td class="num">${esc(c.beds)}</td><td class="num">${esc(c.occ)}</td><td class="num">${esc(c.ma)}</td><td class="num">${esc(c.maDays)}</td><td class="num">${esc(c.ffsDays)}</td><td class="num">${esc(c.gap)}</td></tr>`;
  }).join('');
  const hasFlag = hospitals.some((x) => x.occFlag);
  const hasCheck = hospitals.some((x) => x.checkData);
  const title = `${name}: ${SUBJECT}, hospital by hospital`;
  const nHosp = hospitals.length;
  const description = `${fmtNum(nHosp)} ${name} ${plural(nHosp, 'hospital')}: beds, occupancy, MA share of Medicare discharges, mean stay for Medicare Advantage and traditional Medicare, and the stay gap, from FY${D.meta.latestFy} cost reports.`;
  const body = `<h1>${esc(title)}</h1>`
    + `<p class="profile__lead">How long Medicare Advantage and traditional Medicare stays run at each hospital, from its own cost report: raw figures, not adjusted for case mix.</p>`
    + `<p>${sourceLine(D)}</p>`
    + `<p><a href="/">&larr; Interactive view</a> · <a href="/state/">All states</a></p>`
    + `<div class="dtable__scroll" tabindex="0" role="region" aria-label="${esc(name)} hospitals table"><table class="dtable">`
    + `<caption>${esc(name)} hospitals, FY${esc(D.meta.latestFy)} cost reports (${fmtNum(nHosp)} ${plural(nHosp, 'hospital')}), by name</caption>`
    + `<thead><tr>${COLS.map(([t, n]) => `<th scope="col"${n ? ' class="num"' : ''}>${esc(t)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
    + `<p class="card__note">A dash means the cost report has no figure. A positive stay gap means MA stays averaged longer.`
    + `${hasFlag ? ` Occupancy "${esc(OCC_FLAGGED)}" is outside a plausible range, so it is not shown.` : ''}`
    + `${hasCheck ? ` "Check data": ${esc(CHECK_DATA_NOTE)}` : ''}</p>`
    + `<p class="card__note">${esc(exclusionNote(D))}</p>`
    + `<p><a href="/state/">All states</a></p>`;
  return page(D, { title, description, path, body, ld: ldJson(datasetLd(D, { name: title, description, path })) }, assets);
}

// "49 states and DC", from the codes actually present (DC and the territories are not states).
const NON_STATES = new Set(['DC', 'PR', 'GU', 'VI', 'AS', 'MP']);
function placesPhrase(groups) {
  const n = groups.filter((g) => !NON_STATES.has(g.st)).length;
  const dc = groups.some((g) => g.st === 'DC');
  const terr = groups.some((g) => NON_STATES.has(g.st) && g.st !== 'DC');
  return `${fmtNum(n)} ${plural(n, 'state')}${dc ? ' and DC' : ''}${terr ? ' and territories' : ''}`;
}

export function renderStateIndex(D, groups, assets) {
  const path = '/state/';
  const title = `${SUBJECT}, by state`;
  const description = `Hospital-by-hospital tables for ${placesPhrase(groups)}, from FY${D.meta.latestFy} cost reports.`;
  const items = groups.map((g) => `<li><a href="${statePath(g.st)}">${esc(g.name)}</a> (${fmtNum(g.hospitals.length)} ${plural(g.hospitals.length, 'hospital')})</li>`).join('');
  const body = `<h1>${esc(title)}</h1><p>${sourceLine(D)}</p><p><a href="/">&larr; Interactive view</a></p>`
    + `<ul class="mlist">${items}</ul><p class="card__note">${esc(exclusionNote(D))}</p>`;
  return page(D, { title, description, path, body, ld: ldJson(datasetLd(D, { name: title, description, path })) }, assets);
}

export const robotsTxt = () => `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\nSitemap: ${abs('/sitemap.xml')}\n`;

export function sitemapXml(groups) {
  const urls = ['/', '/state/', ...groups.map((g) => statePath(g.st))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
    + urls.map((u) => `  <url>\n    <loc>${esc(abs(u))}</loc>\n  </url>\n`).join('') + '</urlset>\n';
}

export function llmsTxt(D) {
  const m = D.meta;
  const { hcris, hgi, medpac } = sources(D);
  const src = (s, note) => (s?.url ? `- [${s.label}](${s.url}): ${note}` : null);
  return [
    `# ${SITE.name}`,
    '',
    `> ${SITE.name} measures how much longer Medicare Advantage stays run than traditional Medicare stays in ${fmtNum(m.nClean)} US acute care hospitals, `
    + `using each hospital's own FY${m.latestFy} cost report, and what those days mean for beds. Figures are raw hospital-reported data, not adjusted for case mix. `
    + `Data year: FY${m.latestFy}.`,
    '',
    `How to cite: ${SITE.name}, Dalton Haslam, MD, MBA, ${abs('/')}, data FY${m.latestFy}`,
    '',
    DISCLAIMER,
    '',
    '## Key pages',
    '',
    `- [${SITE.name}](${abs('/')}): the interactive page: national picture, calculator and hospital profiles (profiles need JavaScript)`,
    `- [Methods and sources](${abs('/#methods')}): definitions, exclusion rules and every source`,
    `- [Hospitals by state](${abs('/state/')}): one plain-HTML table per state with beds, occupancy, MA share of Medicare discharges, mean stay for Medicare Advantage and traditional Medicare, and the stay gap`,
    '',
    '## Primary sources',
    '',
    ...[src(hcris, `hospital cost reports, FY${m.latestFy}: discharges, days, beds and occupancy`),
      src(hgi, 'hospital names and cities'),
      src(medpac, 'MedPAC stay gaps by post-acute destination')].filter(Boolean),
    '',
  ].join('\n');
}
