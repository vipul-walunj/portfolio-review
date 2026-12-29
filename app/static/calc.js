/* All fund maths. No page code here, so tests/ can run it directly in Node. */
(function (root) {
  'use strict';
  const WINDOW = 36;          // months used for the ratios and quartile readings
  const FACTORS = ['quartile', 'sortino', 'sharpe', 'sd'];
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const median = a => {
    const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const annualised = (navs, months) => {
    const end = navs[navs.length - 1], start = navs[navs.length - 1 - months];
    return end && start ? Math.pow(end / start, 12 / months) - 1 : null;
  };

  /* rf is an annual rate, e.g. 0.06. Sample standard deviation; downside
     deviation is measured against rf over all months, not just the bad ones. */
  function ratios(navs, rf) {
    const last = navs.slice(-WINDOW - 1);
    if (last.length < WINDOW + 1 || last.some(x => !x)) return null;
    const r = last.slice(1).map((x, i) => x / last[i] - 1);
    const rfm = Math.pow(1 + rf, 1 / 12) - 1, m = mean(r);
    const sdm = Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
    const ddm = Math.sqrt(mean(r.map(x => Math.min(x - rfm, 0) ** 2)));
    const excess = (m - rfm) * 12;
    return {
      sd: sdm * Math.sqrt(12),
      sharpe: excess / (sdm * Math.sqrt(12)),
      sortino: ddm > 1e-9 ? excess / (ddm * Math.sqrt(12)) : Infinity,
      monthly: r
    };
  }

  /* Percentile 0-100 (100 = best); ties share the average position. */
  function percentiles(values, higherIsBetter) {
    const n = values.length;
    if (n === 1) return [50];
    return values.map(v => {
      let worse = 0, same = 0;
      for (const w of values) {
        if (w === v) same++;
        else if (higherIsBetter ? w < v : w > v) worse++;
      }
      return 100 * (worse + (same - 1) / 2) / (n - 1);
    });
  }

  /* 25 one-year returns, one month apart. Each is placed in a quartile among
     every fund in the category that has a return for that same year. */
  function quartileReadings(funds) {
    const len = funds[0].navs.length, out = funds.map(() => []);
    for (let end = len - 1 - (WINDOW - 12); end < len; end++) {
      const rets = funds.map(f => f.navs[end] && f.navs[end - 12] ? f.navs[end] / f.navs[end - 12] - 1 : null);
      const peers = rets.filter(x => x !== null);
      rets.forEach((x, i) => {
        if (x === null) { out[i].push(null); return; }
        const better = peers.filter(y => y > x).length;
        out[i].push(Math.floor(better * 4 / peers.length) + 1);
      });
    }
    return out;
  }

  function overnightRate(funds) {
    const r = funds.filter(f => f.category === 'Overnight').map(f => annualised(f.navs, WINDOW)).filter(x => x !== null);
    return r.length ? median(r) : null;
  }

  /* Returns {ranked, unranked} for one category. */
  function rank(all, weights, rf) {
    if (!all.length) return { ranked: [], unranked: [] };
    const readings = quartileReadings(all), ranked = [], unranked = [];
    all.forEach((f, i) => {
      const base = { ...f, r1: annualised(f.navs, 12), r3: annualised(f.navs, 36), r5: annualised(f.navs, 60) };
      const k = ratios(f.navs, rf);
      if (!k) {
        const first = f.navs.findIndex(x => x), have = first < 0 ? 0 : f.navs.length - 1 - first;
        base.why = have >= WINDOW ? 'Gap in NAV history'
          : have < 1 ? 'Less than 1 month of history'
          : `Only ${have} month${have === 1 ? '' : 's'} of history`;
        unranked.push(base); return;
      }
      const q = readings[i];
      ranked.push({ ...base, ...k, readings: q,
        quartile: mean(q.map(x => (4 - x) / 3 * 100)),
        q1: q.filter(x => x === 1).length, topHalf: q.filter(x => x <= 2).length });
    });
    if (!ranked.length) return { ranked, unranked };
    const total = FACTORS.reduce((s, k) => s + weights[k], 0);
    const pct = {};
    for (const k of FACTORS) pct[k] = percentiles(ranked.map(f => f[k]), k !== 'sd');
    ranked.forEach((f, i) => {
      f.pct = {}; f.pos = {};
      for (const k of FACTORS) {
        f.pct[k] = pct[k][i];
        f.pos[k] = 1 + ranked.filter(g => k === 'sd' ? g.sd < f.sd : g[k] > f[k]).length;
      }
      f.score = total ? FACTORS.reduce((s, k) => s + weights[k] * f.pct[k], 0) / total : 0;
      f.flags = flags(f, ranked);
    });
    ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    ranked.forEach(f => { f.rank = 1 + ranked.filter(g => g.score > f.score + 1e-9).length; });
    return { ranked, unranked };
  }

  const RATE_DRIVEN = /Gilt|Long Term|Dynamic/;
  function flags(f, peers) {
    const out = [], add = (label, text) => out.push({ label, text });
    if (f.type === 'Debt') {
      const gaps = f.monthly.map((x, m) => x - median(peers.map(p => p.monthly[m])));
      const worst = Math.min(...gaps), best = Math.max(...gaps), pts = x => (Math.abs(x) * 100).toFixed(1);
      if (worst < -0.01) add('Sharp fall', `Fell ${pts(worst)} points behind its category in a single month. ` +
        (RATE_DRIVEN.test(f.category) ? 'This is often an interest-rate call that went wrong; check the duration.' : 'Check for a credit event or a duration call.'));
      if (best > 0.02) add('One-off gain', `Gained ${pts(best)} points more than its category in a single month, possibly a recovery on written-off bonds. This is unlikely to repeat and flatters its returns and score.`);
    }
    if (f.segregated) add('Side pocket', 'Has had a segregated (side-pocketed) portfolio. Returns here exclude any side-pocket value.');
    if (f.unitChange) add('Unit change', 'The fund changed its unit face value. Earlier NAVs have been adjusted to match.');
    if (f.sharpe < 0) add('Below risk-free', 'Earned less than the risk-free rate, so Sharpe and Sortino are not reliable for ranking it.');
    return out;
  }

  root.Calc = { WINDOW, FACTORS, ratios, percentiles, quartileReadings, annualised, overnightRate, rank };
})(globalThis);
