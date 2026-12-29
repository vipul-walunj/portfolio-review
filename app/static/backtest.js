/* Backtest: what our top 2 funds would have earned, beside the fund actually held.
   No page code, so tests/ can run it directly in Node.

   Rules, chosen so the test cannot see the future or flatter our picks:
   - picks bought at one month-end use NAVs only up to the month-end before it;
   - funds that later closed or merged take part while they existed;
   - each yearly switch pays exit load and tax, with no use of the tax-free limit;
   - both sides use regular-plan growth NAVs at month-ends. */
(function (root) {
  'use strict';
  const NEED = 37, TOP = 2, WEIGHTS = { quartile: 25, sortino: 25, sharpe: 25, sd: 25 };
  /* A rule says how funds are scored and when a held fund is replaced.
     weights: factor -> weight, from quartile, sortino, sharpe, sd (low volatility), r1 and r3 (1- and 3-year return).
     keep: a held fund stays while it ranks in this top share of its category (0 = only while in the top 2).
     patient: units are sold only once free of exit load and, for equity, long-term. */
  const CURRENT = { name: 'Current score', weights: { quartile: 1, sortino: 1, sharpe: 1, sd: 1 }, keep: 0, patient: false };
  /* Chosen on 22 Dec 2026 from 56 candidate rules, using only month-ends up to Nov 2022 (SPLIT), then checked
     once on later months. Hybrid and debt held up on the later months; equity did not. See evaluate(). */
  const SPLIT = 109;
  const IMPROVED = { name: 'Improved rule', byType: {
    Equity: { weights: { sd: 1 }, keep: 1, patient: true },
    Hybrid: { weights: { quartile: 1 }, keep: 1, patient: true },
    Debt: { weights: { r3: 1 }, keep: 1, patient: true } } };
  const forType = (rule, type) => rule.byType ? { name: rule.name, ...rule.byType[type] } : rule;
  /* Re-rank a Calc.rank list with a rule's weights. Adds pct.r1 and pct.r3. */
  function rescore(list, weights, Calc) {
    if (!list.length) return list;
    const p1 = Calc.percentiles(list.map(f => f.r1 ?? -9), true), p3 = Calc.percentiles(list.map(f => f.r3 ?? -9), true), total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
    const out = list.map((f, i) => { const pct = { ...f.pct, r1: p1[i], r3: p3[i] }; return { ...f, pct, score: Object.entries(weights).reduce((t, [q, x]) => t + x * pct[q], 0) / total }; })
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    out.forEach(f => { f.rank = 1 + out.filter(g => g.score > f.score + 1e-9).length; });
    return out;
  }
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const later = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

  function create(H, Calc, Engine) {
    const last = H.dates.length - 1, cats = {}, byCode = {}, cache = {}, rates = {};
    for (const f of H.funds) { byCode[f.code] = f; const k = f.type + '|' + f.category; (cats[k] = cats[k] || []).push(f); }
    const cut = (fs, m) => fs.map(f => ({ ...f, navs: f.navs.slice(0, m) }));  // months 0 to m-1
    // Overnight funds only began in 2018-19; liquid funds stand in for the risk-free rate before that.
    const rate = m => rates[m] === undefined ? rates[m] = Calc.overnightRate(cut(cats['Debt|Overnight'] || [], m))
      ?? Calc.overnightRate(cut(cats['Debt|Liquid'] || [], m).map(f => ({ ...f, category: 'Overnight' }))) ?? .06 : rates[m];

    /* The ranking as it stood when buying at month m, best first. */
    function base(cat, m) {
      const k = cat + m;
      if (!cache[k]) {
        const r = m < NEED ? [] : Calc.rank(cut(cats[cat] || [], m).filter(f => f.navs[m - 1] && byCode[f.code].navs[m]), WEIGHTS, rate(m)).ranked;
        const p1 = r.length ? Calc.percentiles(r.map(f => f.r1 ?? -9), true) : [], p3 = r.length ? Calc.percentiles(r.map(f => f.r3 ?? -9), true) : [];
        cache[k] = r.map((f, i) => ({ code: f.code, name: f.name, live: byCode[f.code].live, pct: { ...f.pct, r1: p1[i], r3: p3[i] } }));
      }
      return cache[k];
    }
    const ranks = {};
    /* The ranking as it stood when buying at month m, best first. */
    function ranking(cat, m, rule = CURRENT) {
      rule = forType(rule, cat.split('|')[0]);
      const k = cat + m + JSON.stringify(rule.weights);
      if (!ranks[k]) {
        const w = rule.weights, total = Object.values(w).reduce((a, b) => a + b, 0) || 1;
        const list = base(cat, m).map(f => ({ ...f, score: Object.entries(w).reduce((s, [q, x]) => s + x * f.pct[q], 0) / total })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
        list.forEach(f => { f.rank = 1 + list.filter(g => g.score > f.score + 1e-9).length; });
        ranks[k] = list;
      }
      return ranks[k];
    }
    const average = {};
    function categoryReturn(cat, m) {
      const a = average[cat] = average[cat] || [];
      if (a[m] === undefined) {
        const r = cats[cat].filter(f => f.navs[m] && f.navs[m - 1]).map(f => f.navs[m] / f.navs[m - 1] - 1);
        a[m] = r.length ? mean(r) : 0;
      }
      return a[m];
    }
    function categoryIndex(cat) {
      const out = [1];
      for (let m = 1; m <= last; m++) out.push(out[m - 1] * (1 + (cats[cat] ? categoryReturn(cat, m) : 0)));
      return out;
    }
    const move = (code, cat, m) => { const n = byCode[code].navs; return n[m] && n[m - 1] ? n[m] / n[m - 1] - 1 : categoryReturn(cat, m); };

    /* flows: [{ m, amount }], oldest first. Picks are renewed every 12 months, counting back from `anchor`. */
    function topTwo(cat, flows, { slab = .3, end = last, anchor = last, costs = true, rule = CURRENT } = {}) {
      const [type, category] = cat.split('|'); rule = forType(rule, type);
      const kind = Engine.taxKind(type, category), first = flows[0].m, series = [], history = [];
      let lots = [], picks = [], tax = 0, load = 0;
      for (let m = first; m <= end; m++) {
        if (m > first) for (const l of lots) l.value *= 1 + move(l.code, cat, m);
        if (m === first || (m < end && (anchor - m) % 12 === 0)) {
          const list = ranking(cat, m, rule);
          if (!list.length) return null;
          const held = [...new Set(lots.map(l => l.code))], ok = new Set(list.slice(0, Math.max(TOP, Math.ceil(list.length * rule.keep))).map(x => x.code));
          const stay = held.filter(c => ok.has(c)), next = [...stay, ...list.map(x => x.code).filter(c => !stay.includes(c))].slice(0, Math.max(TOP, stay.length)), row = { m, date: H.dates[m], picks: list.slice(0, TOP), of: list.length, tax: 0, load: 0, sold: 0 };
          const free = l => {
            if (category === 'ELSS (Tax Saver)' && m - l.m < 36) return false;
            if (!rule.patient) return true;
            const sold = later(H.dates[m], 7), bought = H.dates[l.m];
            return !Engine.exitLoad(type, category, (Date.parse(sold) - Date.parse(bought)) / 864e5) && (kind !== 'equity' || Engine.bucket(kind, bought, sold) === 'eqLT');
          };
          const out = lots.filter(l => !next.includes(l.code) && free(l));
          if (out.length) {
            const gains = Engine.blank(), sold = later(H.dates[m], 7);  // orders go in once the year is complete
            for (const l of out) {
              const bought = H.dates[l.m], fee = !costs ? 0 : l.value * Engine.exitLoad(type, category, (Date.parse(sold) - Date.parse(bought)) / 864e5);
              const b = Engine.bucket(kind, bought, sold), g = l.value - fee - l.cost;
              gains[b === 'eqLT' ? 'otherLT' : b][g >= 0 ? 'gain' : 'loss'] += Math.abs(g);  // same rate, without the tax-free limit
              row.load += fee; row.sold += l.value;
            }
            row.tax = costs ? Engine.taxOn(gains, slab).tax : 0;
            lots = lots.filter(l => !out.includes(l));
            const still = new Set(lots.map(l => l.code)), into = next.filter(c => !still.has(c)), to = into.length ? into : next;
            const money = (row.sold - row.load - row.tax) / to.length;
            for (const code of to) lots.push({ code, m, cost: money, value: money });
            tax += row.tax; load += row.load;
          }
          picks = list.slice(0, TOP).map(x => x.code);  // new money goes to today's top 2
          row.held = [...new Set(lots.map(l => l.code))].map(c => list.find(x => x.code === c) || { code: c, name: byCode[c].name, live: byCode[c].live, rank: null });
          history.push(row);
        }
        for (const f of flows) if (f.m === m) for (const code of picks) lots.push({ code, m, cost: f.amount / picks.length, value: f.amount / picks.length });
        series.push(lots.reduce((s, l) => s + l.value, 0));
      }
      return { series, history, tax, load, value: series.at(-1) };
    }
    function hold(flows, change, end = last) {
      const series = []; let v = 0;
      for (let m = flows[0].m; m <= end; m++) {
        if (m > flows[0].m) v *= 1 + change(m);
        for (const f of flows) if (f.m === m) v += f.amount;
        series.push(v);
      }
      return series;
    }
    /* Yearly return on money put in at different times. */
    function yearly(flows, value, end = last) {
      if (end - flows[0].m < 12) return null;
      const worth = r => flows.reduce((s, f) => s + f.amount * Math.pow(1 + r, (end - f.m) / 12), 0);
      let lo = -.99, hi = 5;
      for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; worth(mid) > value ? hi = mid : lo = mid; }
      return (lo + hi) / 2;
    }

    /* The client's own purchases still held. Money that went in before the test can start joins on its first day, at its value then. */
    function purchases(f, holdings) {
      const own = byCode[f.peer], start = last - Math.floor((last - NEED) / 12) * 12, by = {}; let skipped = 0;
      for (const h of holdings) for (const l of h.lots) {
        let m = l.date ? H.dates.findIndex(d => d >= l.date) : -1, amount = l.cost;
        if (l.date && l.date > H.dates[last]) { skipped += l.units * h.nav; continue; }
        if (m >= 0 && m < start) { m = start; amount = own.navs[start] ? l.units * h.nav * own.navs[start] / own.navs[last] : 0; }
        if (m < 0 || !(amount > 0) || !own.navs[m]) { skipped += l.units * h.nav; continue; }
        by[m] = (by[m] || 0) + amount;
      }
      return { flows: Object.entries(by).map(([m, amount]) => ({ m: +m, amount })).sort((a, b) => a.m - b.m), skipped };
    }

    function compare(f, flows, options) {
      const own = byCode[f.peer], cat = own.type + '|' + own.category, top = topTwo(cat, flows, options);
      if (!top) return null;
      for (const h of top.history) h.own = (ranking(cat, h.m, options.rule).find(x => x.code === own.code) || {}).rank || null;
      const held = hold(flows, m => move(own.code, cat, m)), avg = hold(flows, m => categoryReturn(cat, m));
      return { f, flows, first: flows[0].m, invested: flows.reduce((s, x) => s + x.amount, 0), top, held, avg,
        rates: { top: yearly(flows, top.value), held: yearly(flows, held.at(-1)), avg: yearly(flows, avg.at(-1)) } };
    }

    /* funds and holdings come from Engine.review. years: null uses the client's own purchases. */
    function run({ funds, holdings, years = null, amount = 100000, slab, rule = CURRENT }) {
      const rows = [], left = []; let skipped = 0;
      for (const f of funds) {
        const own = f.peer && byCode[f.peer];
        if (!own) { left.push({ f, why: 'index, gold, overseas and other funds are not ranked' }); continue; }
        if (/^Sectoral/.test(own.category)) { left.push({ f, why: 'sectoral funds follow different themes, so they are not ranked against each other' }); continue; }
        let flows;
        if (years) {
          const m = last - years * 12;
          if (!own.navs[m]) { left.push({ f, why: `did not exist ${years} ${years === 1 ? 'year' : 'years'} ago` }); continue; }
          flows = [{ m, amount }];
        } else {
          const p = purchases(f, holdings.filter(h => h.peer === f.peer)); flows = p.flows; skipped += p.skipped;
          if (!flows.length) { left.push({ f, why: 'no purchase dates or costs that can be tested' }); continue; }
        }
        const r = compare(f, flows, { slab, rule });
        if (r) rows.push(r); else left.push({ f, why: 'too few funds with three years of history when the money went in' });
      }
      if (!rows.length) return { rows, left, skipped, total: null };
      const first = Math.min(...rows.map(r => r.first)), join = pick => Array.from({ length: last - first + 1 }, (_, i) => rows.reduce((s, r) => s + (pick(r)[i + first - r.first] || 0), 0));
      const flows = rows.flatMap(r => r.flows).sort((a, b) => a.m - b.m), top = { series: join(r => r.top.series), tax: 0, load: 0 }, held = join(r => r.held), avg = join(r => r.avg);
      for (const r of rows) { top.tax += r.top.tax; top.load += r.top.load; }
      top.value = top.series.at(-1);
      const total = { first, flows, invested: rows.reduce((s, r) => s + r.invested, 0), top, held, avg, rates: { top: yearly(flows, top.value), held: yearly(flows, held.at(-1)), avg: yearly(flows, avg.at(-1)) } };
      return { rows, left, skipped, total };
    }

    /* The same rule from every possible starting month, held for `years`, against the category average. */
    /* Average yearly gap to the category average, and share of starts ahead, for one asset class. */
    function evaluate(rule, type, from, to, years, slab = .3) {
      const per = [];
      for (const cat of Object.keys(cats)) {
        if (!cat.startsWith(type + '|') || /Sectoral/.test(cat)) continue;
        const idx = categoryIndex(cat), gaps = [];
        for (let s = from; s <= to && s + years * 12 <= last; s++) {
          if (ranking(cat, s, rule).length < 5) continue;
          const flows = [{ m: s, amount: 1 }], end = s + years * 12;
          gaps.push(yearly(flows, topTwo(cat, flows, { end, anchor: s, rule, slab }).value, end) - (Math.pow(idx[end] / idx[s], 12 / (end - s)) - 1));
        }
        if (gaps.length) per.push({ gap: mean(gaps), won: gaps.filter(x => x > 0).length / gaps.length, n: gaps.length });
      }
      return per.length ? { gap: mean(per.map(x => x.gap)), won: mean(per.map(x => x.won)), starts: Math.max(...per.map(x => x.n)), categories: per.length } : null;
    }
    function record(cat, { years = 3, slab, rule = CURRENT } = {}) {
      const edges = [], gross = [];
      for (let s = NEED; s + years * 12 <= last; s++) {
        if (ranking(cat, s, rule).length < 5) continue;
        const flows = [{ m: s, amount: 1 }], end = s + years * 12, avg = yearly(flows, hold(flows, m => categoryReturn(cat, m), end).at(-1), end);
        const edge = costs => yearly(flows, topTwo(cat, flows, { slab, end, anchor: s, costs, rule }).value, end) - avg;
        edges.push(edge(true)); gross.push(edge(false));
      }
      return edges.length ? { cat, starts: edges.length, won: edges.filter(x => x > 0).length, edge: mean(edges), gross: mean(gross), grossWon: gross.filter(x => x > 0).length, worst: Math.min(...edges), best: Math.max(...edges) } : null;
    }
    return { dates: H.dates, last, categoryIndex, evaluate, categories: Object.keys(cats), byCode, ranking, topTwo, hold, yearly, run, record, purchases };
  }
  root.Backtest = { create, NEED, CURRENT, IMPROVED, SPLIT, rescore };
})(globalThis);
