// Reads the inlined contract (<script id="ap-data">) and indexes it.
// The contract's top-level keys (meta, national, model, presets, gapHist, content) are spread onto D. The hospital list
// is most of the data, so the build moves it to a file of its own (D.hospitalsUrl) and the story page starts without it:
// D.hospitals is undefined until fetchHospitals(D) resolves. Tests and the pre-render pass the whole contract as `raw`.
export function loadData(raw) {
  if (!raw) {
    const el = document.getElementById('ap-data');
    if (!el) throw new Error('ap-data script missing');
    raw = JSON.parse(el.textContent);
    el.remove(); // the parsed copy is all that is needed
  }
  const D = { ...raw, presetsById: new Map(raw.presets.map((x) => [x.id, x])) };
  let byId = null;
  Object.defineProperty(D, 'hospitalsById', {
    enumerable: true,
    get: () => (D.hospitals ? (byId ??= new Map(D.hospitals.map((x) => [x.id, x]))) : new Map()),
  });
  return D;
}

// Loads the hospital list onto D, once. A failed load, or one still stalled after a minute, is forgotten, so the next call
// tries again.
const TIMEOUT_MS = 60000;
const loads = new WeakMap(); // D -> the load in progress
const arrivals = new WeakMap(); // D -> { promise, resolve }, settled only when the list is here
export function fetchHospitals(D, { priority = 'auto' } = {}) {
  if (D.hospitals) return Promise.resolve();
  if (!loads.has(D)) {
    const abort = new AbortController(); // AbortSignal.timeout() is missing in browsers this page still serves
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    loads.set(D, fetch(D.hospitalsUrl, { priority, signal: abort.signal })
      .then((res) => { if (!res.ok) throw new Error(`hospital list: ${res.status}`); return res.json(); })
      .then((list) => { D.hospitals = list; arrivals.get(D)?.resolve(); })
      .catch((e) => { loads.delete(D); throw e; })
      .finally(() => clearTimeout(timer)));
  }
  return loads.get(D);
}

// Resolves when the list is on D, whichever call loaded it, however many failed first. Starts no load itself.
export function whenHospitals(D) {
  if (D.hospitals) return Promise.resolve();
  if (!arrivals.has(D)) {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    arrivals.set(D, { promise, resolve });
  }
  return arrivals.get(D).promise;
}
