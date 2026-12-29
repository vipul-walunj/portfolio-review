const test = require('node:test'), assert = require('node:assert');
require('../app/static/calc.js'); require('../app/static/engine.js');
const E = globalThis.Engine, T = '2026-12-17', near = (a, b, d = 1) => assert.ok(Math.abs(a - b) < d, `${a} is not ${b}`);
const hold = (id, category, type, lots, o = {}) => ({ id, investor: 0, folio: '1', code: category + id, name: category, amc: 'X', plan: 'Regular', type, category, peer: null, nav: 10, lots, sold: [], notes: [], units: lots.reduce((s, l) => s + l.units, 0), ...o });
const lot = (date, units, cost, x = {}) => ({ date, units, cost, ...x });
const types = { 'Large Cap': 'Equity', 'Small Cap': 'Equity', 'Corporate Bond': 'Debt', 'Gold & Silver': 'Gold', 'Arbitrage': 'Hybrid', 'Flexi Cap': 'Equity', 'ELSS (Tax Saver)': 'Equity' };
const config = { bands: { asset: 5, category: 3 }, overlapLimit: 40, countAs: { 'ELSS (Tax Saver)': 'Flexi Cap' }, satellite: ['Small Cap'] };
const profile = { name: 'T', targets: { 'Large Cap': 50, 'Small Cap': 10, 'Corporate Bond': 30, 'Gold & Silver': 10 } };
const review = (holdings, o = {}) => E.review({ holdings, profile, config, stats: {}, stocks: {}, types, today: T, investor: null, slabRate: .3, ...o });

test('holding periods', () => {
  assert.equal(E.bucket('equity', '2025-12-17', T), 'eqST');   // exactly 12 months is still short term
  assert.equal(E.bucket('equity', '2025-12-16', T), 'eqLT');
  assert.equal(E.bucket('debt', '2023-04-01', T), 'slab');
  assert.equal(E.bucket('debt', '2023-03-31', T), 'otherLT');
  assert.equal(E.bucket('other', '2024-12-17', T), 'slab');
  assert.equal(E.bucket('other', '2024-12-16', T), 'otherLT');
  assert.equal(E.addMonths('2024-02-29', 12), '2025-02-28');
});
test('tax on gains, worked by hand', () => {
  const b = E.blank(); b.eqLT.gain = 225000; b.eqST.gain = 50000;
  near(E.taxOn(b, .3).tax, (100000 * .125 + 50000 * .2) * 1.04);
});
test('set-off: long-term losses never reduce short-term gains', () => {
  const b = E.blank(); b.eqST.gain = 100000; b.eqLT.loss = 100000;
  near(E.taxOn(b, .3).tax, 20800); assert.equal(E.taxOn(b, .3).carry, 100000);
  const c = E.blank(); c.eqST.loss = 60000; c.slab.gain = 50000; c.otherLT.gain = 50000;
  near(E.taxOn(c, .3).tax, 40000 * .125 * 1.04);
});
test('grandfathered cost uses January 2018 NAV, capped at sale value', () => {
  const h = { ...hold(0, 'Large Cap', 'Equity', [lot('2015-01-01', 1000, 2000, { fmv: 7 })]), kind: 'equity' };
  near(E.sell(h, Infinity, T).gain, 3000);
  h.lots[0].fmv = 12; near(E.sell(h, Infinity, T).gain, 0);
});
test('sales use the oldest units first and respect the ELSS lock-in', () => {
  const h = { ...hold(0, 'ELSS (Tax Saver)', 'Equity', [lot('2020-01-01', 100, 500), lot('2025-01-01', 100, 900)]), kind: 'equity' };
  const s = E.sell(h, Infinity, T);
  near(s.amount, 1000); near(s.gain, 500); near(s.locked, 1000);
});
test('unknown cost is reported, not guessed', () => {
  const h = { ...hold(0, 'Large Cap', 'Equity', [lot(null, 100, null)]), kind: 'equity' };
  const s = E.sell(h, Infinity, T); near(s.gains.unknown, 1000); assert.equal(s.gain, 0);
});
test('gain harvest stops at the tax-free limit', () => {
  const R = review([hold(0, 'Large Cap', 'Equity', [lot('2020-01-01', 100000, 500000)])]);
  near(R.harvest.gainTotal, 125000, 2); near(R.harvest.gains[0].amount, 250000, 5);
  near(review([hold(0, 'Large Cap', 'Equity', [lot('2020-01-01', 100000, 500000)])], { otherLT: 100000 }).harvest.gainTotal, 25000, 2);
});
test('loss harvest finds the best oldest-first stopping point', () => {
  const R = review([hold(0, 'Large Cap', 'Equity', [lot('2023-01-01', 1000, 15000), lot('2024-01-01', 1000, 4000)])], { otherST: 100000 });
  near(R.harvest.losses[0].gain, -5000); assert.equal(R.harvest.losses[0].saves, 0); // long-term loss, short-term gain
});
test('bands, core/satellite and hedge', () => {
  const R = review([hold(0, 'Large Cap', 'Equity', [lot('2020-01-01', 6000, 30000)]), hold(1, 'Small Cap', 'Equity', [lot('2020-01-01', 2500, 10000)]), hold(2, 'Corporate Bond', 'Debt', [lot('2022-01-01', 1500, 10000)])]);
  assert.equal(R.checks.allocation.status, 'act'); near(R.assets[0].gap, 25, .01);
  near(R.core.actual, 25, .01); assert.equal(R.checks.core.status, 'act'); assert.ok(R.hedge.every(h => h.short));
});
test('rebalancing returns to model, balances, and honours kept funds', () => {
  const hs = [hold(0, 'Large Cap', 'Equity', [lot('2020-01-01', 60000, 300000)]), hold(1, 'Small Cap', 'Equity', [lot('2020-01-01', 25000, 100000)]), hold(2, 'Corporate Bond', 'Debt', [lot('2022-01-01', 15000, 100000)])];
  const R = review(hs), p = E.rebalance(R, { mode: 'target', locks: new Set(), today: T });
  near(p.sold, 250000, 200); near(p.buys.reduce((s, b) => s + b.amount, 0), 250000, 400);
  assert.ok(![...p.rows, ...p.assets].some(x => x.outAfter)); assert.ok(p.tax > 0);
  const e = E.rebalance(R, { mode: 'edge', locks: new Set(), today: T }); assert.ok(e.sold < p.sold * .9, `${e.sold} ${p.sold}`); assert.ok(![...e.rows, ...e.assets].some(x => x.outAfter));
  const k = E.rebalance(R, { mode: 'target', locks: new Set([1]), today: T });
  assert.ok(!k.sells.some(s => s.h.id === 1)); assert.equal(k.blocked[0].category, 'Small Cap');
});
test('random portfolios: trades always balance and stay possible', () => {
  let x = 7; const rnd = () => (x = x * 16807 % 2147483647) / 2147483647;
  for (let n = 0; n < 400; n++) {
    const hs = Object.keys(types).map((c, i) => hold(i, c, types[c], [lot(rnd() > .5 ? '2019-05-01' : '2026-05-01', rnd() * 90000 + 1, rnd() * 900000)]));
    const R = review(hs);
    for (const mode of ['target', 'edge']) {
      const p = E.rebalance(R, { mode, locks: new Set(), today: T }), bought = p.buys.reduce((s, b) => s + b.amount, 0);
      assert.ok(bought <= p.sold + 1 && p.sold - p.load - bought < 1500, `${p.sold} ${bought}`);
      if (mode === 'edge') assert.ok(p.sold <= E.rebalance(R, { mode: 'target', locks: new Set(), today: T }).sold + 2000);
      assert.ok(p.sells.every(s => s.amount <= s.h.value + .01) && Number.isFinite(p.tax));
      if (mode === 'target' && !p.blocked.length) assert.ok(!p.rows.some(r => r.outAfter && Math.abs(r.after - r.target) > 3.5));
    }
  }
});
test('overlap is the sum of the smaller weights', () => {
  const o = E.overlap([['A', 'a', 10], ['B', 'b', 5]], [['A', 'a', 4], ['C', 'c', 9]]);
  assert.equal(o.pct, 4); assert.equal(o.common.length, 1);
});
test('quartile flag needs both a slip and a below-average return', () => {
  const r = (then, now) => Object.assign(Array(25).fill(2), { 12: then, 24: now });
  const s = (then, now, ret) => ({ readings: r(then, now), ret: { 12: ret }, avg: { 12: .1 }, category: 'Large Cap' });
  assert.equal(E.quartileShift(s(1, 3, .05)).status, 'act'); assert.equal(E.quartileShift(s(1, 2, .12)).status, 'watch'); assert.equal(E.quartileShift(s(3, 2, .12)).status, 'ok');
});
test('without a model nothing is judged on allocation, core or hedge', () => {
  const R = review([hold(0, 'Large Cap', 'Equity', [lot('2020-01-01', 6000, 30000)]), hold(1, 'Gold & Silver', 'Gold', [lot('2022-01-01', 1000, 9000)])], { profile: null });
  for (const k of ['allocation', 'core', 'hedge']) assert.equal(R.checks[k].status, 'info');
  near(R.assets[2].actual, 100 / 7, .01); assert.equal(R.categories.length, 2);
});
test('direct and regular plans of one scheme count as one fund', () => {
  const R = review([hold(0, 'Large Cap', 'Equity', [lot('2020-01-01', 100, 500)], { code: 'a', peer: 'p' }), hold(1, 'Large Cap', 'Equity', [lot('2020-01-01', 100, 500)], { code: 'b', peer: 'p', plan: 'Direct' })], { profile: null });
  assert.equal(R.funds.length, 1); assert.equal(R.funds[0].plan, 'Direct and Regular'); near(R.funds[0].weight, 100, .01);
});
