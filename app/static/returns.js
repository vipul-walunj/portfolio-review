/* What the investor actually earned (XIRR), and what the same money would have earned elsewhere.
   No page code, so tests/ can run it directly in Node. */
(function (root) {
  'use strict';
  const years = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5 / 365;

  /* flows: [[date, rupees]], negative = paid in, positive = received. Include today's value as a final positive flow. */
  function xirr(flows, end) {
    if (!flows.some(f => f[1] < 0) || !flows.some(f => f[1] > 0)) return null;
    if (years(flows.reduce((a, f) => f[0] < a ? f[0] : a, end), end) < 1 / 12) return null;
    const worth = r => flows.reduce((s, [d, a]) => s + a * Math.pow(1 + r, years(d, end)), 0);
    let lo = -.999, hi = 20;
    if (worth(lo) * worth(hi) > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; worth(mid) * worth(lo) > 0 ? lo = mid : hi = mid; }
    return (lo + hi) / 2;
  }

  /* A price on any day from daily NAVs [[date, nav]]: the latest NAV on or before that day. */
  function daily(navs) {
    return d => {
      if (!navs.length || d < navs[0][0]) return null;
      let lo = 0, hi = navs.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; navs[mid][0] <= d ? lo = mid : hi = mid - 1; }
      return navs[lo][1];
    };
  }
  /* A price on any day from month-end values, growing evenly between month-ends. */
  function monthly(dates, index) {
    return d => {
      if (d < dates[0]) return null;
      if (d >= dates[dates.length - 1]) return index[index.length - 1];
      let i = 0; while (dates[i + 1] <= d) i++;
      const t = (Date.parse(d) - Date.parse(dates[i])) / (Date.parse(dates[i + 1]) - Date.parse(dates[i]));
      return index[i] * Math.pow(index[i + 1] / index[i], t);
    };
  }
  /* The same payments and withdrawals made in another investment. Null if it has no price for a date. */
  function mirror(flows, end, price, share = 1) {
    let units = 0;
    for (const [d, a] of flows) { const p = price(d); if (!p) return null; units -= a * share / p; }
    const p = price(end);
    return p ? units * p : null;
  }

  /* holdings: one fund or a whole portfolio. Returns what went in and out, today's value and the yearly return. */
  function earned(holdings, end) {
    const flows = holdings.flatMap(h => h.flows || []), value = holdings.reduce((s, h) => s + h.units * h.nav, 0);
    const complete = holdings.length > 0 && holdings.every(h => h.flowsComplete) && flows.length > 0;
    const paid = -flows.filter(f => f[1] < 0).reduce((s, f) => s + f[1], 0), got = flows.filter(f => f[1] > 0).reduce((s, f) => s + f[1], 0);
    const first = flows.reduce((a, f) => !a || f[0] < a ? f[0] : a, null);
    return { flows, value, paid, got, gain: value + got - paid, first, complete, rate: complete ? xirr([...flows, [end, value]], end) : null };
  }
  /* The same money in an alternative: `prices(h)` gives [[price, share], ...] for each holding. */
  function alternative(holdings, end, prices) {
    let value = 0;
    for (const h of holdings) {
      for (const [price, share] of prices(h)) {
        if (!share) continue;
        const v = mirror(h.flows || [], end, price, share);
        if (v === null) return null;
        value += v;
      }
    }
    const flows = holdings.flatMap(h => h.flows || []);
    return { value, rate: xirr([...flows, [end, value]], end) };
  }
  root.Returns = { xirr, daily, monthly, mirror, earned, alternative };
})(globalThis);
