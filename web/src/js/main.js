import { h, clear, flushDraws } from './dom.js';
import { SITE } from './site.js';
import { onRoute, bootPage, parseHash } from './router.js';
import { loadData, fetchHospitals } from './data.js';
import { themeButton } from './ui/theme.js';
import { tooltip } from './ui/tooltip.js';
import { trackTopbar } from './ui/topbar.js';
import { bindQueue } from './ui/queue.js';
import { resetFigures } from './ui/figure.js';
import { printTables } from './ui/tableAlt.js';
import { closeTouchTip } from './charts/shared.js';
import { renderHome } from './views/home.js';
import { renderHospital, hospitalTitle } from './views/hospital.js';
import { restoreCalculator, disposeCalculator } from './views/calculator.js';
import { renderMethods } from './views/methods.js';
import { renderNotFound } from './views/notFound.js';
import { renderFooter } from './views/footer.js';

const D = loadData();
const HOME_TITLE = document.title;
const main = document.getElementById('main');
document.getElementById('theme-slot').append(themeButton());
trackTopbar(document.getElementById('topbar'));
document.getElementById('footer').replaceChildren(renderFooter(D)); // replaces the pre-rendered copy

// The skip link moves focus without touching the route (a bare #main would read as an unknown route).
document.querySelector('.skip')?.addEventListener('click', (e) => { e.preventDefault(); main.focus(); });
let afterPrint = null;
// A second beforeprint before an afterprint (some mobile browsers) adds to the tables to close, never forgets them.
window.addEventListener('beforeprint', () => { const prev = afterPrint; const now = printTables(document); afterPrint = () => { prev?.(); now(); }; });
window.addEventListener('afterprint', () => { afterPrint?.(); afterPrint = null; });

// Each route names itself in the tab, history and bookmarks ("Massachusetts General Hospital · Awaiting Placement").
function titleFor(r) {
  if (r.view === 'methods') return 'Methods';
  if (r.view === 'hospital') {
    const x = D.hospitalsById.get(r.id);
    return x ? hospitalTitle(D, x) : 'Hospital not found';
  }
  return 'Page not found';
}

function view(r) {
  if (r.view === 'methods') return renderMethods(D);
  if (r.view === 'hospital') return renderHospital(D, r.id);
  return renderNotFound(D);
}

// The story page stays mounted while the hash moves between its sections; other routes re-render.
// The top-bar "Now serving" counter lives only on the story page. It binds once the route has set the scroll
// position (so a deep link to #calculator doesn't count as having waited) and unbinds when the page goes.
const queueSlot = document.getElementById('queue-slot');
let current = null;
let unbindQueue = null;
function unmount() {
  unbindQueue?.();
  unbindQueue = null;
  disposeCalculator();
  resetFigures();
  clear(main);
}

// The hospital list comes in a file of its own (see data.js). The story page renders without it; Methods (its counts), a
// hospital's page and a calculator link that names a hospital wait for it. On a first load the pre-rendered page or
// "Loading…" is already showing; later, a plain "Loading…" stands in, except over a mounted story page, which stays.
const needsHospitals = (r) => r.view === 'methods' || r.view === 'hospital'
  || (r.view === 'calculator' && new URLSearchParams(r.query).has('h'));
let waitingFor = null; // the route waiting for the list, or null
function standIn(...children) {
  unmount();
  document.documentElement.removeAttribute('data-boot');
  main.append(h('div', { class: 'wrap view' }, children));
  current = 'stand-in';
}
function waitForHospitals(r) {
  waitingFor = r;
  const mounted = current === 'home' && r.view === 'calculator';
  if (current !== null && !mounted) standIn(h('p', { role: 'status', 'data-waiting': true }, 'Loading\u2026'));
  fetchHospitals(D).then(() => { if (waitingFor === r) show(r); }, () => {
    if (waitingFor !== r) return;
    waitingFor = null;
    if (current === null && r.view === 'methods') return; // the pre-rendered Methods page is complete: leave it up
    standIn(h('h1', null, 'This page did not load'),
      h('p', { role: 'status' }, 'The hospital list could not be downloaded. Check your connection and try again.'),
      h('p', null, h('button', { type: 'button', class: 'seg__btn', onclick: () => show(parseHash(window.location.hash)) }, 'Try again')));
  });
}
// Pre-rendered: the build puts the story page and Methods in <main> (see prerender.mjs), and the head script's data-boot
// shows the one this route renders. The first render below replaces it in the same task (clear, render, draw), so no
// frame shows an empty page, and nothing pre-rendered (ids, landmarks) survives. Over the pre-rendered story page the
// hero LED the reader is already looking at keeps its number instead of resetting to 00 to count up.
function show(r) {
  tooltip.hide();
  closeTouchTip();
  if (needsHospitals(r) && !D.hospitals) { waitForHospitals(r); return; }
  waitingFor = null;
  const page = bootPage(r.view);
  const key = page === 'other' ? `${r.view}:${r.id ?? ''}` : page; // each hospital is its own page
  if (key !== current) {
    const first = current === null;
    unmount();
    if (key === 'home') renderHome(main, D, r, { animate: !(first && document.documentElement.dataset.boot === 'home') });
    else main.append(view(r));
    flushDraws();
    // A new page puts focus on its heading, so a keyboard or screen-reader user lands where they navigated to. The
    // story page keeps today's behaviour: its sections scroll into view without moving focus.
    if (key !== 'home') {
      const h1 = main.querySelector('h1');
      if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
    }
    if (first) document.documentElement.removeAttribute('data-boot');
    current = key;
  } else if (r.view === 'calculator' && r.query) restoreCalculator(r.query); // a new scenario link while the page is up
  if (r.section) document.getElementById(r.section)?.scrollIntoView();
  else window.scrollTo(0, 0);
  if (key === 'home' && !unbindQueue) unbindQueue = bindQueue(D, { slot: queueSlot, root: main });
  document.title = key === 'home' ? HOME_TITLE : `${titleFor(r)} · ${SITE.name}`;
}
onRoute(show);
// Start the download now, so the search boxes and the other pages are usually ready before the reader is; behind the
// fonts unless this route is waiting for it.
fetchHospitals(D, { priority: 'low' }).catch(() => {}); // whoever needs the list asks again and reports a failure
