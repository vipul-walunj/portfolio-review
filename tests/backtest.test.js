const test = require('node:test'), assert = require('node:assert');
require('../app/static/calc.js'); require('../app/static/engine.js'); require('../app/static/backtest.js');
const { Calc, Engine, Backtest } = globalThis, near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) < d, `${a} is not ${b}`);
const LEN = 62, dates = Array.from({ length: LEN }, (_, i) => new Date(Date.UTC(2021, 9 + i + 1, 0)).toISOString().slice(0, 10));
// Steady growth with a small wobble, so every ratio is defined. rate(m) is the monthly return in month m.
const fund = (code, rate, o = {}) => { const navs = [100]; for (let m = 1; m < LEN; m++) navs.push(navs[m - 1] * (1 + rate(m) + (m % 2 ? .002 : -.002))); return { code, name: code, amc: 'X', type: 'Equity', category: 'Large Cap', live: true, navs, ...o }; };
const flat = r => () => r;
const world = extra => [fund('A', flat(.02)), fund('B', flat(.015)), fund('C', flat(.01)), fund('D', flat(.005)), fund('E', flat(.002)), ...(extra || [])];
const make = funds => Backtest.create({ dates, funds }, Calc, Engine), CAT = 'Equity|Large Cap';

test('picks the two best and grows them equally', () => {
  const b = make(world()), t = b.topTwo(CAT, [{ m: 37, amount: 1000 }]), f = b.byCode;
  assert.deepEqual(t.history[0].picks.map(p => p.code), ['A', 'B']);
  near(t.value, 500 * f.A.navs[61] / f.A.navs[37] + 500 * f.B.navs[61] / f.B.navs[37]);
  assert.equal(t.tax + t.load, 0);
});
test('later NAVs cannot change an earlier pick', () => {
  const a = make(world()), funds = world();
  for (const f of funds) for (let m = 40; m < LEN; m++) f.navs[m] *= f.code === 'E' ? 9 : .5;
  const b = make(funds);
  for (const m of [37, 38, 40]) assert.deepEqual(a.ranking(CAT, m), b.ranking(CAT, m));
  assert.notDeepEqual(a.ranking(CAT, 45), b.ranking(CAT, 45));
});
test('a switch pays tax, worked by hand', () => {
  // A leads, then falls away; C takes over by the yearly review.
  const funds = [fund('A', m => m < 38 ? .02 : -.0), fund('B', flat(.018)), fund('C', m => m < 38 ? .012 : .06), fund('D', flat(.001)), fund('E', flat(.001))];
  const b = make(funds), t = b.topTwo(CAT, [{ m: 37, amount: 1000 }], { anchor: 49, end: 50 }), s = t.history[1];
  assert.equal(s.m, 49); assert.ok(s.sold > 0);
  const gains = s.sold - 500 * (s.sold > 550 && s.sold > 1000 ? 2 : 1);
  near(s.tax, Math.max(0, gains) * .125 * 1.04, .01); assert.equal(s.load, 0);
});
test('money switched within a year pays exit load and the short-term rate', () => {
  const funds = [fund('A', m => m < 38 ? .03 : -.03), fund('B', flat(.018)), fund('C', m => m < 38 ? .012 : .08), fund('D', flat(.001)), fund('E', flat(.001))];
  const b = make(funds), t = b.topTwo(CAT, [{ m: 37, amount: 1 }, { m: 44, amount: 1000 }], { anchor: 49, end: 50 });
  assert.ok(t.history[1].sold > 400); near(t.load, .01 * t.history[1].sold, .02);
});
test('ELSS units stay for three years', () => {
  const E3 = { category: 'ELSS (Tax Saver)' }, funds = [fund('A', m => m < 38 ? .02 : 0, E3), fund('B', flat(.018), E3), fund('C', m => m < 38 ? .012 : .06, E3), fund('D', flat(.001), E3), fund('E', flat(.001), E3)];
  const t = make(funds).topTwo('Equity|ELSS (Tax Saver)', [{ m: 37, amount: 1000 }]);
  assert.ok(t.history.length > 1); assert.equal(t.tax + t.load, 0); assert.ok(t.history.every(h => h.sold === 0));
});
test('a fund that closes earns the category average until the next review', () => {
  const funds = world(); for (let m = 41; m < LEN; m++) funds[0].navs[m] = null;
  const b = make(funds), t = b.topTwo(CAT, [{ m: 37, amount: 1000 }]);
  assert.equal(t.history[0].picks[0].code, 'A'); assert.ok(t.history.slice(1).every(h => h.picks.every(p => p.code !== 'A')));
  assert.ok(Number.isFinite(t.value));
});
test('yearly return, purchases before the test and funds left out', () => {
  const b = make(world());
  near(b.yearly([{ m: 37, amount: 100 }], 121), .1, 1e-9);
  const f = { peer: 'C', name: 'C', category: 'Large Cap' }, last = b.byCode.C.navs[61];
  const h = { peer: 'C', nav: last, lots: [{ date: '2015-01-01', units: 10, cost: 50 }, { date: dates[45], units: 1, cost: 700 }, { date: null, units: 1, cost: 5 }] };
  const r = b.run({ funds: [f, { peer: null, name: 'Index' }], holdings: [h], slab: .3 });
  assert.equal(r.left.length, 1); near(r.skipped, last);
  near(r.rows[0].flows[0].amount, 10 * b.byCode.C.navs[r.rows[0].flows[0].m]); assert.equal(r.rows[0].flows[1].amount, 700);
  assert.equal(b.run({ funds: [f], holdings: [h], years: 2, slab: .3 }).rows[0].invested, 100000);
});
