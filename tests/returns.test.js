const test = require('node:test'), assert = require('node:assert');
require('../app/static/returns.js');
const { Returns: X } = globalThis, near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) < d, `${a} is not ${b}`);
test('XIRR of one payment is its yearly growth', () => {
  near(X.xirr([['2020-01-01', -100], ['2022-01-01', 121]], '2022-01-01'), Math.pow(1.21, 365 / 731) - 1, 1e-6);
  near(X.xirr([['2020-01-01', -100], ['2021-01-01', -100], ['2022-01-01', 231]], '2022-01-01'), .1, 2e-3);
  assert.equal(X.xirr([['2020-01-01', -100]], '2022-01-01'), null);
});
test('a withdrawal counts as money received', () => {
  const r = X.xirr([['2020-01-01', -100], ['2021-01-01', 60], ['2022-01-01', 60]], '2022-01-01');
  near(60 / (1 + r) ** (366 / 365) + 60 / (1 + r) ** (731 / 365), 100, 1e-6);
});
test('prices between dates', () => {
  const p = X.daily([['2020-01-01', 10], ['2020-01-03', 12]]);
  assert.equal(p('2019-12-31'), null); assert.equal(p('2020-01-02'), 10); assert.equal(p('2021-01-01'), 12);
  const m = X.monthly(['2020-01-31', '2020-03-02'], [1, 4]);
  near(m('2020-02-15'), Math.pow(4, 15 / 31)); assert.equal(m('2020-01-01'), null); assert.equal(m('2021-01-01'), 4);
});
test('the same money elsewhere', () => {
  const price = X.daily([['2020-01-01', 10], ['2021-01-01', 20], ['2022-01-01', 40]]);
  near(X.mirror([['2020-01-01', -100], ['2021-01-01', -100]], '2022-01-01', price), 400 + 200);
  near(X.mirror([['2020-01-01', -100], ['2021-01-01', 100]], '2022-01-01', price), 400 - 200);
  assert.equal(X.mirror([['2019-01-01', -100]], '2022-01-01', price), null);
  const h = [{ units: 30, nav: 10, flowsComplete: true, flows: [['2020-01-01', -100], ['2021-01-01', -100]] }];
  const e = X.earned(h, '2022-01-01'); assert.equal(e.paid, 200); assert.equal(e.value, 300); assert.ok(e.rate > 0);
  const cash = X.daily([['2020-01-01', 1]]), alt = X.alternative(h, '2022-01-01', () => [[price, .5], [cash, .5]]);
  near(alt.value, 300 + 100);
  assert.equal(X.earned([{ ...h[0], flowsComplete: false }], '2022-01-01').rate, null);
});
