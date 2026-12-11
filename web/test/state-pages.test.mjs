// State pages, robots.txt, sitemap.xml, llms.txt and the JSON-LD: unit tests on the emitters, and the real build's output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { stateGroups, renderStatePage, renderStateIndex, robotsTxt, sitemapXml, llmsTxt, websiteLd, exclusionNote, hospitalCells, esc } from '../state-pages.mjs';
import { SITE } from '../src/js/site.js';

const cwd = new URL('..', import.meta.url).pathname;
const real = JSON.parse(readFileSync(new URL('../src/data/ap.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('./fixtures/ap.min.json', import.meta.url), 'utf8'));
const assets = { cssHref: '/site.css', preload: '', footer: '<p>footer</p>' };
const build = (extra = {}) => {
  const out = mkdtempSync(join(tmpdir(), 'ap-state-'));
  execFileSync('node', ['build.mjs'], { cwd, env: { ...process.env, BUILD_OUT_DIR: out, ...extra } });
  return out;
};
const outA = build();
const outB = build();
const read = (out, p) => readFileSync(join(out, p), 'utf8');
const doc = (html) => parseHTML(html).document;
const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const ROW = (document, id) => [...document.querySelectorAll('tbody tr')].find((tr) => tr.children[0].textContent === id);
const collate = new Intl.Collator('en', { sensitivity: 'base' }).compare;
const cells = (tr) => [...tr.children].map((c) => c.textContent);

test('hospitalCells mirrors the profile: rounding, signs, flagged occupancy, dash for no data, never NaN', () => {
  const D = real.hospitals;
  const get = (id) => D.find((x) => x.id === id);
  // 334 beds, occupancy 84.6% -> 85%, MA share 59.6% -> 60%, gap from displayed stays 6.3 - 5.7 = +0.6 days
  assert.deepEqual(hospitalCells(get('010001')), { beds: '334', occ: '85%', ma: '60%', maDays: '6.3 days', ffsDays: '5.7 days', gap: '+0.6 days' });
  // occupancy 109.7% is flagged: the profile's wording, not a number
  assert.equal(hospitalCells(get('050262')).occ, 'looks off in this cost report');
  // a checkData hospital keeps its gap and says so
  assert.match(hospitalCells(get('010008')).gap, /^[+−]\d+\.\d days \(check data\)$/);
  const blank = hospitalCells({ id: '1', beds: null, occ: null, ma: undefined, maAlos: null, ffsAlos: null, gap: null });
  assert.deepEqual(blank, { beds: '—', occ: '—', ma: '—', maDays: '—', ffsDays: '—', gap: '—' });
});

test('tricky names are escaped in the table, title, attributes and JSON-LD; missing numbers show the dash', () => {
  const D = structuredClone(fixture);
  D.hospitals[0].name = 'St. Mary\'s & "Ascension" Hôpital <b>';
  D.hospitals[0].city = 'Côte <&> "d\'Or"';
  Object.assign(D.hospitals[0], { beds: null, occ: null, ma: null, maAlos: null, ffsAlos: null, gap: null });
  const groups = stateGroups(D);
  const g = groups.find((x) => x.st === D.hospitals[0].st);
  const html = renderStatePage(D, g, assets);
  assert.ok(!html.includes('<b>'));
  assert.ok(html.includes('St. Mary&#39;s &amp; &quot;Ascension&quot; Hôpital &lt;b&gt;'));
  const tr = ROW(doc(html), D.hospitals[0].id);
  assert.equal(tr.children[1].textContent, 'St. Mary\'s & "Ascension" Hôpital <b>');
  assert.deepEqual(cells(tr).slice(3), ['—', '—', '—', '—', '—', '—']);
  assert.doesNotMatch(html, /NaN|undefined|Infinity|\[object/);
  for (const b of ldBlocks(html)) assert.ok(b['@type']);
  // JSON-LD built from a hostile string stays parseable and cannot close its script element
  const hostile = renderStatePage({ ...D, content: { ...D.content, sources: [{ label: 'CMS, Cost Reports (HCRIS)', url: 'https://x.test/?a=</script><b>"' }] } }, g, assets);
  assert.equal(ldBlocks(hostile)[0].isBasedOn, 'https://x.test/?a=</script><b>"');
  assert.equal(esc(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
});

test('state groups: sorted by name, every hospital present, none excluded or empty', () => {
  const groups = stateGroups(real);
  assert.equal(groups.length, 50);
  assert.equal(groups.reduce((n, g) => n + g.hospitals.length, 0), real.meta.nClean);
  assert.ok(!groups.some((g) => ['MD', 'PR'].includes(g.st)), 'excluded states stay excluded');
  assert.deepEqual(groups.map((g) => g.name), [...groups.map((g) => g.name)].sort());
  for (const g of groups) assert.deepEqual(g.hospitals.map((x) => x.name), [...g.hospitals.map((x) => x.name)].sort(collate));
});

test('built state page (Virginia): H1, caption, scoped headers, links, pinned rows, canonical, no script, no CSV', () => {
  const html = read(outA, 'state/va/index.html');
  const document = doc(html);
  assert.equal(document.querySelector('h1').textContent, 'Virginia: Medicare Advantage and hospital length of stay, hospital by hospital');
  assert.ok(document.querySelector('table > caption'));
  const heads = [...document.querySelectorAll('thead th')];
  assert.deepEqual(heads.map((t) => t.textContent), ['CCN', 'Hospital', 'City', 'Beds', 'Occupancy', 'MA share of Medicare discharges', 'Stay, Medicare Advantage', 'Stay, traditional Medicare', 'Stay gap, MA vs traditional Medicare']);
  assert.ok(heads.every((t) => t.getAttribute('scope') === 'col'));
  const n = real.hospitals.filter((x) => x.st === 'VA').length;
  const rows = [...document.querySelectorAll('tbody tr')];
  assert.equal(rows.length, n);
  const names = rows.map((tr) => tr.children[1].textContent);
  assert.deepEqual(names, [...names].sort(collate));
  for (const tr of rows) {
    const id = tr.children[0].textContent;
    assert.equal(tr.querySelector('a').getAttribute('href'), `/#hospital-${id}`);
    assert.doesNotMatch(tr.textContent, /NaN|undefined/);
  }
  assert.match(html, /<link rel="canonical" href="https:\/\/awaiting-placement\.vercel\.app\/state\/va\/">/);
  assert.ok(document.querySelector('a[href="/"]'), 'link back to the interactive page');
  assert.ok(!/<script(?![^>]*ld\+json)/.test(html), 'no executable script');
  assert.doesNotMatch(html, /\.csv/i);
  assert.ok(html.includes(exclusionNote(real)));
  assert.match(html, /An independent, personal project\./);
  const external = [...document.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter((u) => /^https?:/.test(u));
  assert.ok(external.every((u) => /(cms|medpac)\.gov|github\.com|linkedin\.com/.test(u)), 'standalone brand: only source, repo and byline links');
  const ld = ldBlocks(html);
  assert.equal(ld.length, 1);
  assert.equal(ld[0]['@type'], 'Dataset');
  assert.equal(ld[0].url, `${SITE.url}/state/va/`);
  assert.equal(ld[0].temporalCoverage, `FY${real.meta.latestFy}`);
  assert.equal(ld[0].isBasedOn, real.content.sources[0].url);
  assert.equal(ld[0].distribution, undefined);
});

test('state page shows the profile\'s figures for pinned hospitals (Alabama; flagged occupancy in California; check-data in Alabama)', () => {
  const al = doc(read(outA, 'state/al/index.html'));
  assert.deepEqual(cells(ROW(al, '010001')), ['010001', 'Southeast Health Medical Center', 'Dothan', '334', '85%', '60%', '6.3 days', '5.7 days', '+0.6 days']);
  assert.match(cells(ROW(al, '010008'))[8], /\(check data\)$/);
  const ca = doc(read(outA, 'state/ca/index.html'));
  assert.equal(cells(ROW(ca, '050262'))[4], 'looks off in this cost report');
});

test('state index lists every state page; sitemap, robots and canonicals agree', () => {
  const groups = stateGroups(real);
  const index = doc(read(outA, 'state/index.html'));
  const hrefs = [...index.querySelectorAll('ul a')].map((a) => a.getAttribute('href'));
  assert.deepEqual(hrefs, groups.map((g) => `/state/${g.st.toLowerCase()}/`));
  const sitemap = read(outA, 'sitemap.xml');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(locs.length, groups.length + 2);
  for (const loc of locs) {
    const path = new URL(loc).pathname;
    const file = path.endsWith('/') ? join(path, 'index.html') : path;
    assert.ok(existsSync(join(outA, file)), `${loc} exists`);
    assert.ok(read(outA, file).includes(`<link rel="canonical" href="${loc}">`), `${loc} canonical is itself`);
  }
  assert.equal(read(outA, 'robots.txt'), 'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\nSitemap: https://awaiting-placement.vercel.app/sitemap.xml\n');
  assert.equal(robotsTxt(), read(outA, 'robots.txt'));
  assert.equal(sitemapXml(groups), sitemap);
});

test('stylesheet is linked, not inlined, and its font urls resolve from the site root', () => {
  const html = read(outA, 'state/va/index.html');
  assert.doesNotMatch(html, /<style/);
  assert.match(html, /<link rel="stylesheet" href="\/site\.css">/);
  const css = read(outA, 'site.css');
  const faces = [...css.matchAll(/url\((fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(faces.length >= 4);
  for (const f of faces) assert.ok(existsSync(new URL(`../../docs/${f}`, import.meta.url)), f);
  for (const p of html.matchAll(/<link rel="preload" href="([^"]+)"/g)) assert.ok(p[1].startsWith('/fonts/'));
});

test('llms.txt: llmstxt.org shape, cite line, disclaimer, state index, no counts typed by hand, every same-site link resolves', () => {
  const txt = read(outA, 'llms.txt');
  assert.equal(txt, llmsTxt(real));
  const lines = txt.split('\n');
  assert.equal(lines[0], '# Awaiting Placement');
  assert.match(lines[2], /^> /);
  assert.ok(txt.includes(`How to cite: Awaiting Placement, Dalton Haslam, MD, MBA, ${SITE.url}/, data FY${real.meta.latestFy}`));
  assert.ok(txt.includes('An independent, personal project.') && txt.includes('CMS'));
  assert.ok(txt.includes(`[Hospitals by state](${SITE.url}/state/)`));
  assert.ok(txt.includes(String(real.meta.nClean.toLocaleString('en-US'))));
  assert.doesNotMatch(txt, /these (three|two|four)/i);
  const links = [...txt.matchAll(/^- \[[^\]]+\]\((https?:[^)]+)\)/gm)].map((m) => m[1]);
  assert.ok(links.length >= 5);
  const verified = new Set(real.content.sources.filter((s) => s.verified).map((s) => s.url));
  for (const l of links) {
    if (l.startsWith(SITE.url)) {
      const u = new URL(l);
      const file = u.pathname.endsWith('/') ? join(u.pathname, 'index.html') : u.pathname;
      assert.ok(existsSync(join(outA, file)), `${l} resolves`);
    } else assert.ok(verified.has(l), `${l} is a verified source`);
  }
});

test('home page carries one WebSite JSON-LD block; every ld+json block parses', () => {
  const html = read(outA, 'index.html');
  const blocks = ldBlocks(html);
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0], websiteLd(real));
  assert.equal(blocks[0]['@type'], 'WebSite');
  assert.equal(blocks[0].creator.name, 'Dalton Haslam');
});

test('a second build is byte-identical for every generated file', () => {
  const files = ['index.html', 'robots.txt', 'sitemap.xml', 'llms.txt', 'site.css'];
  const walk = (dir, base = '') => readdirSync(join(dir, base), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, join(base, e.name)) : [join(base, e.name)]));
  const stateFiles = walk(outA, 'state');
  assert.equal(stateFiles.length, 51);
  assert.deepEqual(walk(outB, 'state'), stateFiles);
  for (const f of [...files, ...stateFiles]) assert.equal(read(outA, f), read(outB, f), f);
  assert.doesNotMatch(read(outA, 'state/va/index.html'), /20\d\d-\d\d-\d\d/);
});

test('hospitals sort by name with a locale-aware compare: "Carilion" before "CJW"', () => {
  const D = { hospitals: [{ id: '2', st: 'VA', name: 'CJW Medical Center' }, { id: '1', st: 'VA', name: 'Carilion Roanoke' }, { id: '0', st: 'VA', name: 'carilion roanoke' }] };
  assert.deepEqual(stateGroups(D)[0].hospitals.map((x) => x.id), ['0', '1', '2']);
});

test('a fixture build without BUILD_OUT_DIR refuses, and Dataset JSON-LD makes no license claim', () => {
  assert.throws(() => execFileSync('node', ['build.mjs'], { cwd, env: { ...process.env, AP_DATA: 'test/fixtures/ap.min.json', BUILD_OUT_DIR: '' }, stdio: 'pipe' }),
    (e) => /BUILD_OUT_DIR/.test(String(e.stderr)));
  const html = read(outA, 'state/index.html');
  assert.ok(ldBlocks(html).every((b) => !('license' in b)));
  assert.ok(/for 49 states and DC,/.test(html), 'index description counts states and DC separately');
  assert.ok(!/territories/.test(html));
});

test('exclusion note lists excluded states as an English list', () => {
  const note = exclusionNote({ meta: { latestFy: 2024, nClean: 1, nAcute: 3, exclusions: { a: 2 }, rules: { excludedStates: ['PR', 'MD'] } } });
  assert.ok(note.includes('every hospital in Puerto Rico and Maryland.'), note);
});
