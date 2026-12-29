/* All review rules. No page code, so tests/ can run it directly in Node.
   Percentages are 0-100 here unless a name ends in "Rate". */
(function (root) {
  'use strict';
  const ASSETS = ['Equity', 'Debt', 'Gold'];
  // How much of each mixed category is equity, debt and gold. Approximate, the same for every fund.
  const MIX = {
    'Aggressive Hybrid': [72, 28, 0], 'Balanced Hybrid': [50, 50, 0], 'Conservative Hybrid': [20, 80, 0],
    'Balanced Advantage': [55, 45, 0], 'Multi Asset Allocation': [60, 22, 18], 'Equity Savings': [35, 65, 0],
    'Arbitrage': [0, 100, 0]  // fully hedged equity: behaves like short-term debt
  };
  const TAX = { exempt: 125000, ltRate: .125, stRate: .20, cess: .04, debtCutoff: '2023-04-01', fmvCutoff: '2018-02-01' };
  const EQUITY_TAXED = new Set(['Aggressive Hybrid', 'Balanced Advantage', 'Equity Savings', 'Arbitrage']);
  const VARIES = new Set(['Multi Asset Allocation', 'Balanced Hybrid', 'International']);
  const sum = (a, f = x => x) => a.reduce((s, x) => s + f(x), 0);
  const groupBy = (a, f) => a.reduce((m, x) => { const k = f(x); (m[k] = m[k] || []).push(x); return m; }, {});

  const mixOf = (type, cat) => MIX[cat] || (type === 'Gold' ? [0, 0, 100] : type === 'Debt' ? [0, 100, 0] : [100, 0, 0]);
  const addMonths = (iso, n) => {
    const [y, m, d] = iso.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, last));
    return t.toISOString().slice(0, 10);
  };
  const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
  const fyEnd = today => `${+today.slice(0, 4) + (today.slice(5) >= '04-01' ? 1 : 0)}-03-31`;

  /* ---------- tax ---------- */
  function taxKind(type, cat) {
    if (cat === 'International' || type === 'Gold') return 'other';
    if (type === 'Equity' || EQUITY_TAXED.has(cat)) return 'equity';
    if (type === 'Debt' || cat === 'Conservative Hybrid') return 'debt';
    return 'other';
  }
  /* eqLT: 12.5% above the exemption. eqST: 20%. otherLT: 12.5%, no exemption. slab: investor's rate. */
  function bucket(kind, bought, sold) {
    if (kind === 'equity') return sold > addMonths(bought, 12) ? 'eqLT' : 'eqST';
    if (kind === 'debt' && bought >= TAX.debtCutoff) return 'slab';
    return sold > addMonths(bought, 24) ? 'otherLT' : 'slab';
  }
  function lotCost(lot, kind, value) {
    if (lot.cost === null || lot.cost === undefined) return null;
    if (kind === 'equity' && lot.date < TAX.fmvCutoff && lot.fmv)
      return Math.max(lot.cost, Math.min(lot.fmv * lot.units, value));
    return lot.cost;
  }
  const blank = () => ({ eqLT: { gain: 0, loss: 0 }, eqST: { gain: 0, loss: 0 }, otherLT: { gain: 0, loss: 0 }, slab: { gain: 0, loss: 0 }, unknown: 0 });
  const addGain = (b, k, g) => { b[k][g >= 0 ? 'gain' : 'loss'] += Math.abs(g); };
  const merge = (...all) => all.reduce((t, b) => {
    for (const k of ['eqLT', 'eqST', 'otherLT', 'slab']) { t[k].gain += b[k].gain; t[k].loss += b[k].loss; }
    t.unknown += b.unknown; return t;
  }, blank());

  /* Short-term losses may be set off against any gain, long-term losses only
     against long-term gains. Losses are used where they save most tax. */
  function taxOn(b, slabRate) {
    const g = { eqLT: b.eqLT.gain, eqST: b.eqST.gain, otherLT: b.otherLT.gain, slab: b.slab.gain };
    let st = b.eqST.loss + b.slab.loss, lt = b.eqLT.loss + b.otherLT.loss;
    const use = (k, loss) => { const n = Math.min(g[k], loss); g[k] -= n; return loss - n; };
    for (const k of ['otherLT', 'eqLT']) lt = use(k, lt);
    for (const k of slabRate > TAX.stRate ? ['slab', 'eqST'] : ['eqST', 'slab']) st = use(k, st);
    for (const k of ['otherLT', 'eqLT']) st = use(k, st);
    const base = Math.max(0, g.eqLT - TAX.exempt) * TAX.ltRate + g.otherLT * TAX.ltRate + g.eqST * TAX.stRate + g.slab * slabRate;
    return { tax: base * (1 + TAX.cess), net: g, exemptUsed: Math.min(g.eqLT, TAX.exempt), carry: st + lt };
  }

  function exitLoad(type, cat, held) {
    if (cat === 'Arbitrage') return held <= 30 ? .0025 : 0;
    if (cat === 'Liquid' || cat === 'Overnight') return 0;
    if (cat === 'Credit Risk' || type === 'Hybrid') return held <= 365 ? .01 : 0;
    if (type === 'Equity' && !/Index/.test(cat)) return held <= 365 ? .01 : 0;
    if (type === 'Gold') return held <= 15 ? .01 : 0;
    return 0;
  }

  /* Sell up to `amount` rupees, oldest units first within the folio, as tax law requires. */
  function sell(h, amount, today) {
    const out = { amount: 0, units: 0, load: 0, gains: blank(), gain: 0, parts: [], locked: 0 };
    for (const lot of h.lots) {
      const value = lot.units * h.nav;
      if (h.category === 'ELSS (Tax Saver)' && (!lot.date || today < addMonths(lot.date, 36))) { out.locked += value; continue; }
      if (out.locked || amount - out.amount < .01) continue;
      const take = Math.min(value, amount - out.amount), share = take / value;
      const load = lot.date ? take * exitLoad(h.type, h.category, days(lot.date, today)) : 0;
      const cost = lot.date ? lotCost({ ...lot, units: lot.units * share, cost: lot.cost === null ? null : lot.cost * share }, h.kind, take) : null;
      out.amount += take; out.units += lot.units * share; out.load += load;
      if (cost === null) out.gains.unknown += take;
      else {
        const k = bucket(h.kind, lot.date, today), g = take - load - cost;
        addGain(out.gains, k, g); out.gain += g; out.parts.push({ k, g, take });
      }
    }
    return out;
  }

  function realised(holdings) {
    const b = blank();
    for (const h of holdings) for (const s of h.sold) {
      const units = sum(s.parts, p => p.units);
      for (const p of s.parts) {
        const value = units ? s.amount * p.units / units : 0, cost = p.date ? lotCost(p, h.kind, value) : null;
        if (cost === null) b.unknown += value; else addGain(b, bucket(h.kind, p.date, s.date), value - cost);
      }
    }
    return b;
  }

  function harvest(holdings, before, slabRate, today) {
    const now = taxOn(before, slabRate), room = Math.max(0, TAX.exempt - now.exemptUsed);
    const gains = [], losses = [];
    for (const h of holdings) {
      const all = sell(h, Infinity, today);
      // Losses: the oldest-first point at which the running total is lowest.
      let run = 0, amount = 0, best = 0, bestAmount = 0;
      for (const p of all.parts) { run += p.g; amount += p.take; if (run < best - 1) { best = run; bestAmount = amount; } }
      if (best < -500 && !all.gains.unknown) {
        const s = sell(h, bestAmount, today);
        losses.push({ h, ...s, saves: Math.max(0, now.tax - taxOn(merge(before, s.gains), slabRate).tax) });
      }
      // Gains: only the opening run of long-term equity units.
      let g = 0, a = 0;
      for (const p of all.parts) { if (p.k !== 'eqLT') break; g += p.g; a += p.take; }
      if (h.kind === 'equity' && g > 500 && !all.gains.unknown) gains.push({ h, g, a });
    }
    let left = room;
    const plan = [];
    for (const x of gains.sort((p, q) => q.g / q.a - p.g / p.a)) {
      if (left < 500) break;
      let lo = 0, hi = x.a;  // find the sale amount whose gain fits the room left
      if (x.g > left) for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; sell(x.h, mid, today).gain > left ? hi = mid : lo = mid; }
      const s = sell(x.h, x.g > left ? lo : x.a, today);
      if (s.gain < 500) continue;
      plan.push({ h: x.h, ...s }); left -= s.gain;
    }
    return { now, room, gains: plan, gainTotal: sum(plan, p => p.gain), losses: losses.sort((a, b) => a.gain - b.gain),
      saves: sum(plan, p => p.gain) * TAX.ltRate * (1 + TAX.cess) };
  }

  /* ---------- fund quality ---------- */
  function peerStats(funds, Calc) {
    const out = {};
    for (const [cat, list] of Object.entries(groupBy(funds, f => f.type + '|' + f.category))) {
      const readings = Calc.quartileReadings(list), avg = {}, ret = list.map(() => ({}));
      for (const m of [12, 36, 60]) {
        const r = list.map((f, i) => (ret[i][m] = Calc.annualised(f.navs, m))).filter(x => x !== null);
        avg[m] = r.length ? sum(r) / r.length : null;
      }
      list.forEach((f, i) => { out[f.code] = { ret: ret[i], avg, readings: readings[i], peers: list.length, name: f.name, category: f.category }; });
    }
    return out;
  }
  function performance(s) {
    if (!s) return { status: 'none', note: 'No category average available' };
    if (s.category.startsWith('Sectoral')) return { status: 'none', note: 'Themes differ too much for a fair category average' };
    const known = [12, 36, 60].filter(m => s.ret[m] !== null), below = known.filter(m => s.ret[m] < s.avg[m]);
    if (!known.length) return { status: 'none', note: 'Less than a year of history' };
    const w = below.map(m => m / 12 + 'Y').join(', ');
    if (!below.length) return { status: 'ok', note: 'Above average over every period' };
    return below.length >= 2 ? { status: 'act', note: `Below average over ${w}` } : { status: 'watch', note: `Below average over ${w}` };
  }
  function quartileShift(s) {
    if (!s) return { status: 'none', note: 'Not ranked' };
    const now = s.readings[24], then = s.readings[12];
    if (s.category.startsWith('Sectoral')) return { status: 'none', now, then, note: 'Themes differ too much for a fair ranking' };
    if (!now || !then) return { status: 'none', now, then, note: 'Needs two years of history' };
    const behind = s.ret[12] < s.avg[12];
    if (now > then && behind) return { status: 'act', now, then, note: `Slipped from Q${then} to Q${now} and is below its category average` };
    if (now > then) return { status: 'watch', now, then, note: `Slipped from Q${then} to Q${now}, still above its category average` };
    if (now === 4) return { status: 'watch', now, then, note: 'No new slip, but still in the bottom quartile' };
    return { status: 'ok', now, then, note: now < then ? `Improved from Q${then} to Q${now}` : `Steady in Q${now}` };
  }

  /* ---------- overlap ---------- */
  function overlap(a, b) {
    const m = new Map(b.map(s => [s[0], s[2]]));
    const common = a.filter(s => m.has(s[0])).map(s => ({ name: s[1], a: s[2], b: m.get(s[0]), w: Math.min(s[2], m.get(s[0])) }));
    return { pct: sum(common, c => c.w), common: common.sort((x, y) => y.w - x.w) };
  }

  /* ---------- allocation and rebalancing ---------- */
  const modelMix = (targets, types) => {
    const t = [0, 0, 0];
    for (const [c, p] of Object.entries(targets)) mixOf(types[c], c).forEach((x, i) => { t[i] += p * x / 100; });
    return t;
  };
  const out = (gap, band) => Math.abs(gap) > band + 1e-9;

  function rebalance(R, { mode, locks, today }) {
    const V = R.total, b = R.bands;
    const cats = R.categories.map(c => ({ name: c.name, type: c.type, gap: c.gap, move: 0 }));
    const main = c => { const m = mixOf(c.type, c.name); return m.indexOf(Math.max(...m)); };
    const edge = band => band - .5;  // aim half a point inside, so rounding cannot leave a line outside
    for (const c of cats) {
      const a = R.assets[main(c)];
      if (mode === 'edge') c.move = out(c.gap, b.category) ? -Math.sign(c.gap) * (Math.abs(c.gap) - edge(b.category)) : 0;
      else if (out(c.gap, b.category) || (out(a.gap, b.asset) && Math.sign(c.gap) === Math.sign(a.gap) && Math.abs(c.gap) >= 1)) c.move = -c.gap;
    }
    if (mode === 'edge') R.assets.forEach((a, i) => {  // whatever an asset class still needs, shared by its categories
      if (!out(a.gap, b.asset)) return;
      const mine = cats.filter(c => main(c) === i), side = mine.filter(c => Math.sign(c.gap) === Math.sign(a.gap));
      const need = -Math.sign(a.gap) * (Math.abs(a.gap) - edge(b.asset)) - sum(mine, c => c.move), space = sum(side, c => -c.gap - c.move);
      if (need * a.gap < 0 && space) for (const c of side) c.move += (-c.gap - c.move) * Math.min(1, need / space);
    });
    // Sales must equal purchases: fill the difference from the categories with room left.
    let net = sum(cats, c => c.move);
    const room = c => -c.gap - c.move, side = cats.filter(c => Math.sign(room(c)) === -Math.sign(net)), cap = Math.abs(sum(side, room));
    if (Math.abs(net) > 1e-6 && cap) for (const c of side) c.move += room(c) * Math.min(1, Math.abs(net) / cap);

    // Leave out moves under half a point: they cost effort and tax for no real change.
    const worth = list => list.some(c => Math.abs(c.move) >= .5) ? list.filter(c => Math.abs(c.move) >= .5) : list;
    const rank = { act: 0, watch: 1, none: 2, ok: 2 }, sells = [], blocked = [];
    for (const c of worth(cats.filter(c => c.move < -.05))) {
      let need = -c.move * V / 100;
      const pool = R.holdings.filter(h => h.model === c.name && h.lots.length).map(h => {
        const t = sell(h, Math.min(need, h.value), today);
        return { h, cost: t.amount ? (taxOn(merge(R.realised, t.gains), R.slabRate).tax - R.taxNow + t.load) / t.amount : 9 };
      }).sort((x, y) => rank[x.h.quality] - rank[y.h.quality] || x.cost - y.cost);
      for (const { h } of pool) {
        if (need < 500) break;
        if (locks.has(h.id)) continue;
        const want = Math.min(need, h.value), s = sell(h, h.value - want < 1000 ? h.value : Math.floor(want / 100) * 100, today);
        if (s.amount < 500) continue;
        sells.push({ h, category: c.name, ...s }); need -= s.amount;
      }
      if (need > 1000) blocked.push({ category: c.name, amount: need });
    }
    const sold = sum(sells, s => s.amount), cash = sold - sum(sells, s => s.load);
    const want = worth(cats.filter(c => c.move > .05)), total = sum(want, c => c.move);
    const buys = want.map(c => ({ category: c.name, type: c.type, amount: Math.floor(cash * c.move / total / 100) * 100 })).filter(x => x.amount >= 500);
    const gains = merge(...sells.map(s => s.gains));
    const tax = Math.max(0, taxOn(merge(R.realised, gains), R.slabRate).tax - R.taxNow);
    // Net effect after trading, used for the before/after view.
    const after = {};
    for (const c of R.categories) after[c.name] = c.value;
    for (const s of sells) after[s.category] -= s.amount;
    for (const x of buys) after[x.category] += x.amount;
    const V2 = sum(Object.values(after));
    const rows = R.categories.map(c => { const pct = V2 ? after[c.name] / V2 * 100 : 0; return { ...c, after: pct, outAfter: out(pct - c.target, b.category) }; });
    const mix = [0, 0, 0];
    for (const r of rows) mixOf(r.type, r.name).forEach((x, i) => { mix[i] += r.after * x / 100; });
    const assets = R.assets.map((a, i) => ({ ...a, after: mix[i], outAfter: out(mix[i] - a.target, b.asset) }));
    return { sells, buys, blocked, sold, load: sum(sells, s => s.load), tax, gains, rows, assets };
  }

  /* ---------- the whole review ---------- */
  function review({ holdings, profile, config, stats, stocks, types, today, investor, slabRate, otherLT = 0, otherST = 0, overrides = {} }) {
    const mine = holdings.filter(h => investor === null || h.investor === investor).map(h => {
      const category = h.category || overrides[h.code] || null, type = h.category ? h.type : types[category] || null;
      const kind = category ? taxKind(type, category) : 'other';
      return { ...h, category, type, kind, taxVaries: !category || VARIES.has(category),
        model: category ? config.countAs[category] || category : 'Not classified', value: h.units * h.nav,
        cost: h.lots.some(l => l.cost === null) ? null : sum(h.lots, l => l.cost) };
    });
    const live = mine.filter(h => h.value > 1), total = sum(live, h => h.value);
    const targets = profile ? profile.targets : {};  // no model: describe the portfolio, judge nothing
    const R = { holdings: live, every: mine, total, bands: config.bands, slabRate, profile };
    const costed = live.filter(h => h.cost !== null);
    R.cost = sum(costed, h => h.cost); R.gain = sum(costed, h => h.value) - R.cost; R.uncosted = live.length - costed.length;

    // Funds: one scheme is one fund, whatever the folio or plan (direct and regular hold the same shares).
    R.funds = Object.values(groupBy(live, h => h.peer || h.code)).map(hs => {
      const s = stats[hs[0].peer], p = performance(s), q = quartileShift(s), value = sum(hs, h => h.value);
      const quality = [p.status, q.status].includes('act') ? 'act' : [p.status, q.status].includes('watch') ? 'watch' : p.status === 'ok' || q.status === 'ok' ? 'ok' : 'none';
      hs.forEach(h => { h.quality = quality; });
      const plans = [...new Set(hs.map(h => h.plan))];
      return { ...hs[0], plan: plans.length > 1 ? 'Direct and Regular' : plans[0], value, weight: total ? value / total * 100 : 0, folios: hs.length, stats: s, perf: p, quart: q, quality, stocks: stocks[hs[0].peer] || null };
    }).sort((a, b) => b.value - a.value);

    // 1. Allocation
    const names = [...new Set([...Object.keys(targets).filter(c => targets[c] > 0), ...live.map(h => h.model)])];
    R.categories = names.map(name => {
      const inCat = live.filter(h => h.model === name), value = sum(inCat, h => h.value), target = targets[name] || 0;
      const type = types[name] || (inCat[0] && inCat[0].type), actual = total ? value / total * 100 : 0, gap = actual - target;
      return { name, type, value, actual, target, gap, out: out(gap, config.bands.category), satellite: config.satellite.includes(name) };
    });
    const mix = [0, 0, 0];
    for (const h of live) mixOf(h.type, h.category).forEach((x, i) => { mix[i] += h.value * x / 100; });
    const want = modelMix(targets, types);
    R.assets = ASSETS.map((name, i) => {
      const actual = total ? mix[i] / total * 100 : 0, gap = actual - want[i];
      return { name, value: mix[i], actual, target: want[i], gap, out: out(gap, config.bands.asset) };
    });

    const checks = {}, weight = fs => sum(fs, f => f.weight).toFixed(0);
    const outA = R.assets.filter(a => a.out), outC = R.categories.filter(c => c.out);
    const say = a => `${a.name} ${Math.abs(a.gap).toFixed(0)} points ${a.gap > 0 ? 'over' : 'under'}`;
    checks.allocation = outA.length ? { status: 'act', text: outA.map(say).join(', ') }
      : outC.length ? { status: 'watch', text: `${outC.length} ${outC.length === 1 ? 'category' : 'categories'} outside the band` }
      : { status: 'ok', text: 'Every line is inside its band' };

    // 2 and 4. Performance and quartiles
    for (const [key, field, word] of [['performance', 'perf', 'below average'], ['quartile', 'quart', 'slipping']]) {
      const act = R.funds.filter(f => f[field].status === 'act'), watch = R.funds.filter(f => f[field].status === 'watch');
      checks[key] = act.length ? { status: 'act', text: `${act.length} ${act.length === 1 ? 'fund' : 'funds'} ${word}, ${weight(act)}% of value` }
        : watch.length ? { status: 'watch', text: `${watch.length} to watch` }
        : R.funds.some(f => f[field].status === 'ok') ? { status: 'ok', text: 'No fund flagged' } : { status: 'none', text: 'No ranked funds held' };
    }

    // 3. Overlap
    const isEq = f => mixOf(f.type, f.category)[0] >= 35 || f.category === 'Arbitrage';
    const eq = R.funds.filter(f => isEq(f) && f.category !== 'Arbitrage'), known = eq.filter(f => f.stocks);
    const pairs = [];
    known.forEach((a, i) => known.slice(i + 1).forEach(b => pairs.push({ a, b, ...overlap(a.stocks.stocks, b.stocks.stocks) })));
    pairs.sort((x, y) => y.pct - x.pct);
    const look = {};
    for (const f of known) for (const [isin, name, pct] of f.stocks.stocks) {
      const s = look[isin] = look[isin] || { name, pct: 0, funds: [] };
      s.pct += pct * f.weight / 100; s.funds.push({ name: f.name, pct });
    }
    R.overlap = { known, missing: eq.filter(f => !f.stocks), pairs, limit: config.overlapLimit, stocks: Object.values(look).sort((a, b) => b.pct - a.pct) };
    const high = pairs.filter(p => p.pct >= config.overlapLimit);
    const gapNote = R.overlap.missing.length ? `; ${R.overlap.missing.length} without stock data` : '';
    checks.overlap = high.length ? { status: 'act', text: `${high.length} ${high.length === 1 ? 'pair shares' : 'pairs share'} ${config.overlapLimit}% or more${gapNote}` }
      : known.length < 2 ? { status: eq.length < 2 ? 'ok' : 'none', text: eq.length < 2 ? 'Fewer than two equity funds' : 'Stock data needed' }
      : { status: R.overlap.missing.length ? 'watch' : 'ok', text: `Highest is ${pairs[0].pct.toFixed(0)}%${gapNote}` };

    // 5. Core and satellite, with the target taken from the model
    const sat = R.categories.filter(c => c.satellite), actual = sum(sat, c => c.actual), target = sum(sat, c => c.target);
    R.core = { actual, target, gap: actual - target };
    checks.core = out(actual - target, config.bands.asset)
      ? { status: 'act', text: `Satellite ${actual.toFixed(0)}%, model ${target.toFixed(0)}%` } : { status: 'ok', text: `Satellite ${actual.toFixed(0)}%, close to model` };

    // 6. Hedge: gold and silver, then debt and arbitrage. Only a shortfall matters here.
    R.hedge = [{ ...R.assets[2], name: 'Gold and silver', band: config.bands.category }, { ...R.assets[1], name: 'Debt and arbitrage', band: config.bands.asset }]
      .map(h => ({ ...h, short: h.gap < -h.band - 1e-9 }));
    const short = R.hedge.filter(h => h.short);
    checks.hedge = short.length ? { status: 'act', text: short.map(h => `${h.name} ${Math.abs(h.gap).toFixed(0)} points short`).join(', ') }
      : { status: 'ok', text: 'Cushion matches the model' };

    if (!profile) {
      const share = name => R.assets.find(a => a.name === name).actual.toFixed(0);
      checks.allocation = { status: 'info', text: `Equity ${share('Equity')}%, debt ${share('Debt')}%, gold ${share('Gold')}%` };
      checks.core = { status: 'info', text: `Core ${(100 - R.core.actual).toFixed(0)}%, satellite ${R.core.actual.toFixed(0)}%` };
      checks.hedge = { status: 'info', text: `Gold and silver ${share('Gold')}%, debt and arbitrage ${share('Debt')}%` };
    }

    // 7. Tax
    R.realised = merge(realised(mine));
    R.realised.eqLT.gain += otherLT; R.realised.eqST.gain += otherST;
    R.taxNow = taxOn(R.realised, slabRate).tax;
    R.harvest = harvest(live, R.realised, slabRate, today);
    const people = new Set(live.map(h => h.investor)).size, money = x => '₹' + Math.round(x).toLocaleString('en-IN');
    R.manyPeople = people > 1;
    const dated = live.some(h => h.lots.some(l => l.date));
    checks.tax = !dated ? { status: 'none', text: 'Needs purchase dates from a CAMS + KFintech CAS' }
      : people > 1 ? { status: 'none', text: 'Choose one person to see tax' }
      : R.harvest.gainTotal > 5000 ? { status: 'watch', text: `${money(R.harvest.gainTotal)} of gains can be booked tax-free` }
      : R.harvest.losses.some(l => l.saves > 500) ? { status: 'watch', text: 'Losses can reduce this year\'s tax' } : { status: 'ok', text: 'Nothing worth harvesting' };
    R.checks = checks;
    return R;
  }

  root.Engine = { ASSETS, TAX, mixOf, modelMix, addMonths, fyEnd, taxKind, bucket, taxOn, blank, merge, exitLoad, sell, realised, harvest, peerStats, performance, quartileShift, overlap, rebalance, review };
})(globalThis);
