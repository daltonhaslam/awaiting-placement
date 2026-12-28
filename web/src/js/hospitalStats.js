import { isNum } from './format.js';

// What Methods says about the hospital list as a whole. The build computes it into the page (D.hospitalStats), so Methods
// does not wait for the list itself.

// Pearson correlation of MA share and gap, with the number of hospitals that have both figures (the ones it used);
// r is null if it cannot be computed.
function correlation(hospitals) {
  const xy = hospitals.filter((x) => isNum(x.ma) && isNum(x.gap));
  if (xy.length < 3) return { r: null, n: xy.length };
  const mean = (k) => xy.reduce((a, x) => a + x[k], 0) / xy.length;
  const mx = mean('ma');
  const my = mean('gap');
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const x of xy) {
    sxy += (x.ma - mx) * (x.gap - my);
    sxx += (x.ma - mx) ** 2;
    syy += (x.gap - my) ** 2;
  }
  const r = sxy / Math.sqrt(sxx * syy);
  return { r: isNum(r) ? r : null, n: xy.length };
}

export function hospitalStats(hospitals = []) {
  const count = (k) => hospitals.filter((x) => x[k]).length;
  return { correlation: correlation(hospitals), flagged: count('occFlag'), checkData: count('checkData'), scaled: count('periodDays') };
}
