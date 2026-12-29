'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = x => (x < 0 ? '−₹' : '₹') + Math.round(Math.abs(x)).toLocaleString('en-IN');
const pc = (x, d = 1) => x === null || x === undefined ? '–' : `${x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}%`;
const monthName = iso => new Date(iso.slice(0, 7) + '-15').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const dayName = iso => new Date(iso + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const now = new Date(), TODAY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

// Model portfolios, bands and rebalancing are for wealth managers only, once a model is chosen for the client.
const MODELS = () => !!(R && R.profile);
const CHECKS = [['allocation', 'Allocation'], ['performance', 'Performance'], ['overlap', 'Stock overlap'], ['quartile', 'Quartile shift'],
  ['core', 'Core and satellite'], ['hedge', 'Hedge'], ['tax', 'Tax harvesting']];
const WORD = { ok: 'All good', watch: 'Keep an eye on', act: 'Needs review', none: 'Not rated', info: 'For information' };
const EXTRA = { 'Large Cap Index': 'Equity', 'Mid Cap Index': 'Equity', 'Small Cap Index': 'Equity', 'Other Index': 'Equity', 'International': 'Equity', 'Debt Index': 'Debt', 'Gold & Silver': 'Gold' };

const S = { role: 'manager', cur: JSON.parse(sessionStorage.getItem('cur') || 'null'), search: '', goalDraft: null, investor: null, mode: 'target', locks: new Set(), slab: .30, otherLT: 0, otherST: 0,
  period: 36, btReal: 1, btYears: 5, btFund: '', btRule: 1, family: sessionStorage.getItem('family') || null, pair: null, stress: 30, overrides: {}, picks: {}, error: '', busy: '', file: null, draft: null };
let D, R, stats, types, ranks = {};

async function api(path, body, headers = {}) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'X-Portfolio-Review': '1', ...headers }, body: body instanceof Blob ? body : JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000); }

const ICONS = { ok: '<circle cx="10" cy="10" r="9" fill="var(--ok)"/><path d="M6 10.4l2.7 2.7L14 7.5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  watch: '<path d="M10 1.5l9 16.5H1z" fill="var(--watch)" stroke="var(--watch)" stroke-linejoin="round"/><path d="M10 7.5v4.6M10 14.9v.2" stroke="#1b1300" stroke-width="2" stroke-linecap="round"/>',
  act: '<path d="M6.2 1h7.6L19 6.2v7.6L13.8 19H6.2L1 13.8V6.2z" fill="var(--act)"/><path d="M10 5.5v5.6M10 14.3v.2" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  none: '<circle cx="10" cy="10" r="8" fill="none" stroke="var(--none)" stroke-width="2"/><path d="M6.5 10h7" stroke="var(--none)" stroke-width="2" stroke-linecap="round"/>',
  info: '<circle cx="10" cy="10" r="9" fill="var(--wash)"/><path d="M10 9v5M10 6v.2" stroke="var(--soft)" stroke-width="2" stroke-linecap="round"/>' };
const ico = s => `<svg class="ico" viewBox="0 0 20 20" aria-hidden="true">${ICONS[s]}</svg>`;
const st = (s, word) => `<span class="st">${ico(s)}${esc(word || WORD[s])}</span>`;
const tip = t => `data-tip="${esc(t)}"`;
const card = (title, sub, body, side = '') => `<section class="card"><header><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${side}</header>${body}</section>`;
const colour = type => type === 'Gold' ? 'go' : type === 'Debt' ? 'db' : 'eq';
const catColour = c => { const m = Engine.mixOf(c.type, c.name); return ['eq', 'db', 'go'][m.indexOf(Math.max(...m))]; };
const seg = (name, opts, val) => `<div class="seg" role="group" aria-label="${name}">${opts.map(([v, l]) => `<button data-set="${name}" data-val="${v}" aria-pressed="${String(v) === String(val)}">${l}</button>`).join('')}</div>`;

function compute() {
  const c = D.client; if (!c) { R = null; return; }
  R = Engine.review({ holdings: c.holdings, profile: S.role === 'manager' ? profileOf(record()) : null, config: D.config, stats, stocks: D.stocks, types, today: TODAY,
    investor: S.investor, slabRate: S.slab, otherLT: S.otherLT, otherST: S.otherST, overrides: S.overrides });
  R.plan = MODELS() && Engine.rebalance(R, { mode: S.mode, locks: S.locks, today: TODAY });
}
function ranked(cat) {
  if (!ranks[cat]) {
    const f = D.dataset.funds.filter(x => x.category === cat && x.type === types[cat]);
    const list = f.length ? Calc.rank(f, { quartile: 25, sortino: 25, sharpe: 25, sd: 25 }, Calc.overnightRate(D.dataset.funds)).ranked : [], type = types[cat];
    // Hybrid and debt use the rule that held up on later data; no equity rule did, so equity keeps Fund Finder's score.
    ranks[cat] = ['Hybrid', 'Debt'].includes(type) ? Backtest.rescore(list, Backtest.IMPROVED.byType[type].weights, Calc) : list;
  }
  return ranks[cat];
}

function notes() {
  const out = [], c = D.client;
  if (MODELS() && !D.config.confirmed) out.push(`<div class="note"><p>These model percentages are samples, not your firm's. Enter your own before using a review with a client.</p><a class="btn" href="#/manager/models">Enter our models</a></div>`);
  const un = [...new Map(R.holdings.filter(h => !h.category).map(h => [h.code, h])).values()];
  if (un.length) out.push(`<div class="note"><p>Choose a category for ${un.length === 1 ? 'this fund' : 'these funds'}. AMFI's category does not say what ${un.length === 1 ? 'it holds' : 'they hold'}.</p>${un.map(h => `<label class="small">${esc(h.name)} <select data-override="${esc(h.code)}"><option value="">Choose…</option>${Object.keys(types).map(t => `<option ${S.overrides[h.code] === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`).join('')}</div>`);
  const w = [...c.warnings, ...R.holdings.flatMap(h => h.notes.map(n => `${h.name}: ${n}`))];
  if (w.length) out.push(`<details class="note" style="display:block"><summary>${w.length} ${w.length === 1 ? 'thing' : 'things'} to check in this statement</summary><ul class="plain small">${w.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>`);
  return out.join('');
}

function splitBar(assets, key, thin) {
  const cls = ['eq', 'db', 'go'], t = assets.reduce((s, a) => s + a[key], 0) || 1;
  return `<div class="split ${thin ? 'thin' : ''}">${assets.map((a, i) => a[key] > .05 ? `<i class="${cls[i]}" style="flex:${a[key] / t} 0 0" ${tip(`${a.name}: ${pc(a[key])}`)}>${!thin && a[key] > 7 ? a[key].toFixed(0) + '%' : ''}</i>` : '').join('')}</div>`;
}
const assetLegend = '<div class="legend"><span><i class="sw eq"></i>Equity</span><span><i class="sw db"></i>Debt and arbitrage</span><span><i class="sw go"></i>Gold and silver</span></div>';

const DETAIL = {
  allocation: () => [...R.assets, ...R.categories].filter(a => a.out).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, 4).map(a => `${a.name} ${a.gap > 0 ? '+' : '−'}${Math.abs(a.gap).toFixed(0)}`).join(', ') || 'Nothing outside its band',
  performance: () => R.funds.filter(f => ['act', 'watch'].includes(f.perf.status)).map(f => f.name).slice(0, 3).join(', ') || 'Compared over 1, 3 and 5 years',
  overlap: () => R.overlap.pairs[0] ? `${R.overlap.pairs[0].a.name} and ${R.overlap.pairs[0].b.name}` : 'Load fund holdings to compare',
  quartile: () => R.funds.filter(f => ['act', 'watch'].includes(f.quart.status)).map(f => f.name).slice(0, 3).join(', ') || 'Compared with a year ago',
  core: () => `${Math.abs(R.core.gap).toFixed(0)} points ${R.core.gap > 0 ? 'above' : 'below'} the model's satellite share`,
  hedge: () => R.hedge.map(h => `${h.name} ${h.actual.toFixed(0)}% against ${h.target.toFixed(0)}%`).join(', '),
  tax: () => R.manyPeople ? 'Limits apply to each person separately' : `${inr(R.harvest.room)} of this year's tax-free limit is unused`
};
const VIEWS = {
  consider() {
    const list = considerations(), comp = comparisons(), yr = x => x === null || x === undefined ? '–' : pc(x * 100);
    const compare = comp.length ? `<h2 class="section">Funds compared with others in their category</h2>
    <p class="soft">Each fund the review flagged, beside funds that rank higher in the same category. Hybrid funds are ranked on how consistently they stayed in the top quarter, and debt funds on 3-year return: in our backtest these rankings held up on later data. Equity funds use Fund Finder's score (quartile consistency, Sortino, Sharpe and volatility, equal weights), but no equity ranking we tested picked better funds reliably, so treat equity ranks as information only. This compares past data and is not a recommendation.${comp.some(c => c.tax) ? ' Each tax estimate assumes only that one fund is sold; the ₹1,25,000 tax-free limit is shared across all sales in the year.' : ''}</p>
    ${comp.map(({ f, k, reasons, others, tax }) => `<section class="card point"><header><div><p class="topic">${esc(f.category)} · ranked ${k.pos} of ${k.of}${f.type === 'Equity' ? ' · equity rank: information only' : ''}</p><h2>${esc(f.name)}</h2></div><div class="num"><b>${inr(f.value)}</b><br><span class="soft small">${pc(f.weight, 0)} of portfolio</span></div></header>
      <div class="two"><div><p class="lab">Why it is listed</p><ul class="plain">${reasons.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        <p class="lab" style="margin-top:12px">Returns</p><p>1 year ${yr(k.row.r1)} · 3 years ${yr(k.row.r3)} · 5 years ${yr(k.row.r5)}</p>
        ${tax ? `<p class="soft small" style="margin-top:8px">If all of it were sold today: gain ${inr(tax.gain)}, estimated tax ${inr(tax.tax)}${tax.load > 1 ? `, exit load ${inr(tax.load)}` : ''}${tax.locked > 1 ? `; ${inr(tax.locked)} is still in the ELSS lock-in` : ''}.</p>` : '<p class="soft small" style="margin-top:8px">Tax on a sale needs purchase dates from a CAMS + KFintech CAS.</p>'}</div>
      <div><p class="lab">Ranked higher in the same category</p>${others.length ? `<table><thead><tr><th>Fund</th><th class="num">Rank</th><th class="num">1 year</th><th class="num">3 years</th></tr></thead><tbody>${others.map(o => `<tr><td>${esc(o.name)}</td><td class="num">${o.rank}</td><td class="num">${yr(o.r1)}</td><td class="num">${yr(o.r3)}</td></tr>`).join('')}</tbody></table>` : '<p class="soft">No fund ranks higher, or the higher-ranked ones are already held.</p>'}</div></div></section>`).join('')}
    <h2 class="section">General points</h2>` : '';
    return `<p class="soft">What this review shows, and the questions an investor usually weighs. These are not recommendations: the right choice depends on the investor's goals, time horizon and tax position.</p>
    ${compare}
    ${pointCards(list)}`;
  },
  overview(client) {
    const groups = ['act', 'watch', 'ok', 'info', 'none'].map(k => [k, CHECKS.filter(([id]) => R.checks[id].status === k)]).filter(g => g[1].length);
    const act = CHECKS.filter(([id]) => R.checks[id].status === 'act').length;
    return `<section class="hero"><p class="soft">Portfolio value</p><p class="big">${inr(R.total)}</p>
      <p class="soft">${R.gain >= 0 ? 'Up' : 'Down'} <b>${inr(Math.abs(R.gain))}</b> on ${inr(R.cost)} invested${R.uncosted ? ' (funds with a known cost)' : ''} · ${R.funds.length} funds</p>
      ${(e => e.rate !== null ? `<p class="soft">Earning <b>${pc(e.rate * 100)} a year</b> (XIRR) since ${dayName(e.first)} · <a href="${S.role === 'client' ? '#/client/returns' : '#/manager/review/returns'}">compare with an index fund</a></p>` : '')(earnedNow())}
      <div class="mix">${splitBar(R.assets, 'actual')}${assetLegend}</div></section>
    ${client ? '<p><a class="btn main" href="#/client/health">See your health check</a></p>' : card(act ? `${act} ${act === 1 ? 'check needs' : 'checks need'} your review` : 'Nothing needs your review', '', groups.map(([k, list]) => `<div class="group"><p class="gtitle">${ico(k)}${WORD[k]}</p>${list.map(([id, l]) => `<button class="find" data-view="${id}"><b>${l}</b><span>${esc(R.checks[id].text)}</span><span class="go-arrow" aria-hidden="true">›</span></button>`).join('')}</div>`).join(''))}
    ${card('Funds held', '', `<div class="scroll"><table><thead><tr><th>Fund</th><th class="num">Value</th><th class="num">Share</th><th>Rating</th></tr></thead><tbody>${R.funds.map(f => `<tr><td><b>${esc(f.name)}</b><small>${esc(f.category || 'Category not known')}${f.plan !== 'Regular' ? ` · ${f.plan} plan${f.plan.includes(' and ') ? 's' : ''}` : ''}${f.folios > 1 ? ` · ${f.folios} holdings` : ''}</small></td><td class="num">${inr(f.value)}</td><td class="num">${pc(f.weight, 0)}</td><td ${tip(`Performance: ${f.perf.note}\nQuartile: ${f.quart.note}`)}>${st(f.quality)}</td></tr>`).join('')}</tbody></table></div>`)}`;
  },

  allocation() {
    if (MODELS()) return modelAllocation();
    const cats = R.categories.filter(c => c.value > 1).sort((a, b) => b.actual - a.actual), top = cats[0].actual;
    return `${card('By asset class', 'Hybrid funds are split using a typical mix for their category.', `${splitBar(R.assets, 'actual')}${assetLegend}
      <div class="figs">${R.assets.map(a => `<div><span>${a.name}</span><strong>${pc(a.actual, 0)}</strong><span>${inr(a.value)}</span></div>`).join('')}</div>`)}
    ${card('By category', '', `<div>${cats.map(c => `<div class="hbar" ${tip(`${c.name}: ${inr(c.value)}\n${R.funds.filter(f => f.model === c.name).map(f => f.name).join('\n')}`)}><span>${esc(c.name)}</span><div><i class="${catColour(c)}" style="width:${c.actual / top * 100}%"></i></div><span class="num">${pc(c.actual, 0)}</span></div>`).join('')}</div>`)}`;
  },

  performance() {
    const m = S.period, rows = R.funds.filter(f => f.stats && f.stats.ret[m] !== null);
    const vals = rows.flatMap(f => [f.stats.ret[m] * 100, f.stats.avg[m] * 100]), lo = Math.min(0, ...vals), hi = Math.max(1, ...vals) * 1.05, x = v => (v - lo) / (hi - lo) * 100;
    const none = R.funds.filter(f => !rows.includes(f));
    return card('How each fund did against similar funds', `Yearly return, to ${dayName(D.dataset.asOf)}. The line marks the average of similar funds.`,
      `<div class="legend"><span><i class="sw eq" style="border-radius:50%"></i>Fund</span><span><i class="sw" style="width:2px;background:var(--ink)"></i>Category average</span></div>
      <div><div class="versus head"><span>Fund</span><span></span><span class="num">Fund</span><span class="num">Average</span><span>All periods</span></div>${rows.map(f => { const r = f.stats.ret[m] * 100, a = f.stats.avg[m] * 100; return `<div class="versus" ${tip(`${f.name}\n${[12, 36, 60].map(k => `${k / 12}Y: ${f.stats.ret[k] === null ? 'no history' : `${pc(f.stats.ret[k] * 100)}, average ${pc(f.stats.avg[k] * 100)}`}`).join('\n')}`)}><span>${esc(f.name)}<small>${esc(f.category)}, ${f.stats.peers} funds</small></span><div class="track"><i class="gap-line" style="left:${x(Math.min(r, a))}%;width:${x(Math.max(r, a)) - x(Math.min(r, a))}%"></i><i class="avg" style="left:${x(a)}%"></i><i class="dot eq" style="left:${x(r)}%"></i></div><span class="num">${pc(r)}</span><span class="num soft">${pc(a)}</span>${st(f.perf.status)}</div>`; }).join('') || '<p class="soft">No fund has this much history.</p>'}</div>
      ${none.length ? `<p class="soft small">Not shown: ${none.map(f => `${esc(f.name)} (${f.stats ? 'not enough history' : 'no category average'})`).join(', ')}.</p>` : ''}`, seg('period', [[12, '1 year'], [36, '3 years'], [60, '5 years']], m))
      + `<p class="soft small">Needs review: below average over two of the three periods. Keep an eye on: below average over one.</p>`;
  },

  quartile() {
    const ds = D.dataset.dates, rows = R.funds.filter(f => f.stats);
    return card('Rank among similar funds, month by month', 'Each bar is one month. Taller is better: Q1 is the top quarter of funds, Q4 the bottom.',
      `<div class="legend">${[1, 2, 3, 4].map(q => `<span><i class="sw q${q}"></i>Q${q}${q === 1 ? ', top quarter' : q === 4 ? ', bottom quarter' : ''}</span>`).join('')}</div>
      <div>${rows.map(f => `<div class="qrow"><span><b style="font-weight:500">${esc(f.name)}</b><br><span class="soft small">${esc(f.category)}</span></span><div><div class="strip">${f.stats.readings.map((q, i) => `<i class="q${q || 0}" ${tip(`${monthName(ds[ds.length - 25 + i])}\n${q ? 'Quartile ' + q : 'Not enough history'}`)}></i>`).join('')}</div><div class="soft small" style="display:flex;justify-content:space-between"><span>${monthName(ds[ds.length - 25])}</span><span>${monthName(ds[ds.length - 1])}</span></div></div><span>${st(f.quart.status)}<br><span class="soft small">${esc(f.quart.note)}</span></span></div>`).join('')}</div>`)
      + `<p class="soft small">Needs review: ranked lower than a year ago and also below the average of similar funds.</p>`;
  },

  overlap() {
    const o = R.overlap, k = o.known, busy = S.busy === 'stocks';
    const auto = o.missing.filter(f => D.autoAmcs.includes(f.amc)), manual = o.missing.filter(f => !D.autoAmcs.includes(f.amc)), noPeer = f => !f.peer;
    const find = (a, b) => o.pairs.find(p => (p.a === a && p.b === b) || (p.a === b && p.b === a));
    const sel = (S.pair && o.pairs.find(p => p.a.code + p.b.code === S.pair)) || o.pairs[0];
    const shade = p => `background:color-mix(in srgb, var(--equity) ${Math.min(100, 8 + p * 1.5).toFixed(0)}%, var(--card))`;
    const stale = k.filter(f => f.stocks.month !== 'unknown' && f.stocks.month < D.expectedMonth);
    return `${o.missing.length || stale.length ? card('Stock data', o.missing.length ? `${o.missing.length} ${o.missing.length === 1 ? 'fund has' : 'funds have'} no stock list yet, so the overlap below is incomplete.` : 'Some stock lists are from an older month.',
      `${auto.length || stale.length ? `<p><button class="btn main" data-do="fetchStocks" ${busy ? 'disabled' : ''}>${busy ? esc(S.jobText || 'Downloading…') : 'Download from AMC websites'}</button></p>` : ''}
      ${manual.length ? `<p>These need a file from the AMC's website, because it does not allow automatic download: <b style="font-weight:500">${manual.map(f => esc(f.name)).join(', ')}</b>. Download its monthly portfolio (Excel or zip), then import it.</p>` : ''}
      ${manual.some(noPeer) ? '<p class="soft small">Index funds and other funds that Fund Finder does not track cannot be matched to a file yet.</p>' : ''}
      ${S.problems ? `<p class="small">${esc(S.problems)}</p>` : ''}<p><button class="btn" data-do="importStocks">Import portfolio files</button></p>`) : ''}
    ${k.length > 1 ? `${card('How much each pair of funds holds in common', `Pairs at ${o.limit}% or more hold largely the same shares. Click a box to see which.`, `<p class="soft small">Column 1 is ${esc(k[0].name)}. The other columns use the row numbers.</p><div class="scroll"><table class="matrix"><thead><tr><th></th>${k.slice(0, -1).map((f, i) => `<th ${tip(f.name)} >${i + 1}</th>`).join('')}</tr></thead><tbody>${k.map((a, i) => !i ? '' : `<tr><th>${i + 1}. ${esc(a.name)}</th>${k.slice(0, -1).map((b, j) => { if (j >= i) return '<td></td>'; const p = find(a, b); return `<td><button class="cell" style="${shade(p.pct)}" data-pair="${esc(p.a.code + p.b.code)}" aria-pressed="${p === sel}" aria-label="${esc(a.name)} and ${esc(b.name)}: ${p.pct.toFixed(0)}%" ${tip(`${a.name}\n${b.name}\n${p.common.length} stocks in common`)}>${p.pct >= o.limit ? '● ' : ''}${p.pct.toFixed(0)}%</button></td>`; }).join('')}</tr>`).join('')}</tbody></table></div><p class="soft small">● marks a pair at or above the limit.</p>`)}
    <div class="two">${card(`${sel.pct.toFixed(0)}% in common`, `${esc(sel.a.name)} and ${esc(sel.b.name)}`, `<div class="scroll"><table><thead><tr><th>Stock</th><th class="num">First fund</th><th class="num">Second fund</th></tr></thead><tbody>${sel.common.slice(0, 12).map(c => `<tr><td>${esc(c.name)}</td><td class="num">${pc(c.a)}</td><td class="num">${pc(c.b)}</td></tr>`).join('')}</tbody></table></div>${sel.common.length > 12 ? `<p class="soft small">and ${sel.common.length - 12} more</p>` : ''}`)}
    ${stocksCard(o)}</div>` : k.length ? stocksCard(o) : ''}`;
  },

  core() {
    const c = R.core, row = (s, t) => `<div><p class="lab">${t}</p><div class="split"><i style="flex:${100 - s} 0 0;background:var(--accent);color:var(--accent-ink)">${s < 92 ? `Core ${(100 - s).toFixed(0)}%` : ''}</i><i style="flex:${s} 0 0;background:color-mix(in srgb, var(--accent) 35%, var(--card));color:var(--ink)">${s > 15 ? `Satellite ${s.toFixed(0)}%` : ''}</i></div></div>`;
    const list = sat => { const cs = R.categories.filter(x => x.satellite === sat && (MODELS() || x.value > 1)).sort((a, b) => b.actual - a.actual); return cs.length ? `<div class="scroll"><table><thead><tr><th>Category</th><th class="num">Share</th>${MODELS() ? '<th class="num">Model</th>' : ''}</tr></thead><tbody>${cs.map(x => `<tr><td><b>${esc(x.name)}</b><small>${R.funds.filter(f => f.model === x.name).map(f => esc(f.name)).join(', ') || 'Nothing held'}</small></td><td class="num">${pc(x.actual, 0)}</td>${MODELS() ? `<td class="num">${pc(x.target)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="soft">Nothing held</p>'; };
    const head = MODELS() ? card(`Satellite is ${c.actual.toFixed(0)}%, against ${c.target.toFixed(0)}% in the model`, `Flagged when it differs by more than ${R.bands.asset} points.`, row(c.actual, 'This portfolio') + row(c.target, `${esc(R.profile.name)} model`), st(R.checks.core.status))
      : card(`${(100 - c.actual).toFixed(0)}% core, ${c.actual.toFixed(0)}% satellite`, 'Core is the steady base. Satellite is the higher-risk part: mid cap, small cap, sectoral and similar funds.', row(c.actual, 'This portfolio'));
    return `${head}
    <div class="two">${card('Core', '', list(false))}${card('Satellite', '', list(true))}</div>${MODELS() ? '<p class="soft small">Choose which categories are satellite under <button class="link" data-go="#/manager/models">Model portfolios</button>.</p>' : ''}`;
  },

  hedge() {
    const fund = i => R.funds.filter(f => Engine.mixOf(f.type, f.category)[i] > 0);
    if (!MODELS()) return `${card('Cushion against a fall', 'Gold, silver, debt and arbitrage tend to hold up when shares fall.', `<div class="figs">${[[2, 'Gold and silver'], [1, 'Debt and arbitrage']].map(([i, n]) => `<div><span>${n}</span><strong>${pc(R.assets[i].actual, 0)}</strong><span>${inr(R.assets[i].value)}</span></div>`).join('')}</div>
      <p class="soft small">Held in: ${R.funds.filter(f => f.type === 'Gold' || Engine.mixOf(f.type, f.category)[1] > 0).map(f => esc(f.name)).join(', ') || 'nothing yet'}</p>`)}
    ${card('If share prices fall', 'A rough guide: only the equity part falls; the rest stays level.', `<div class="stress"><label>Fall of <b id="stressPct">${S.stress}%</b><input type="range" id="stress" min="5" max="60" step="5" value="${S.stress}"></label><div class="figs" id="stressOut">${stressOut()}</div></div>`)}`;
    return `${R.hedge.map((h, i) => card(h.name, h.short ? `${inr(-h.gap / 100 * R.total)} short of the model` : 'At or above the lower edge of its band', `${bandChart([{ ...h, out: h.short, cls: i ? 'db' : 'go', name: 'Share' }], h.band, true)}<p class="soft small">${fund(i ? 1 : 2).map(f => esc(f.name)).join(', ') || 'Nothing held'}</p>`, '')).join('')}
    ${card('If equity markets fall', 'Simple estimate: the equity part falls by this much; debt, arbitrage and gold stay level.', `<div class="stress"><label>Fall of <b id="stressPct">${S.stress}%</b><input type="range" id="stress" min="5" max="60" step="5" value="${S.stress}"></label><div class="figs" id="stressOut">${stressOut()}</div></div>`)}`;
  },

  tax() {
    const h = R.harvest, end = dayName(Engine.fyEnd(TODAY)), lim = Engine.TAX.exempt, used = h.now.exemptUsed;
    if (!R.holdings.some(h => h.lots.some(l => l.date))) return card('Purchase dates needed', 'Tax depends on when each unit was bought. This statement shows the total cost of each fund but not the purchase dates.', '<p>Upload the client\'s CAMS + KFintech <b>detailed</b> statement, covering the first investment to today, to see gains and losses that can be booked.</p>');
    if (R.manyPeople) return card('Choose one person', 'The tax-free limit and set-off rules apply to each person separately.', `<div class="pick">${D.client.investors.map((p, i) => `<button class="btn" data-set="investor" data-val="${i}">${esc(p.name)}</button>`).join('')}</div>`);
    return `${card('This investor', 'Redemptions made this year in this CAS are already counted.', `<div class="inputs"><label class="field">Income tax slab<select data-in="slab">${[0, 5, 10, 15, 20, 25, 30].map(s => `<option value="${s / 100}" ${Math.abs(S.slab - s / 100) < .001 ? 'selected' : ''}>${s}%</option>`).join('')}</select></label>
      <label class="field">Other long-term equity gains (₹)<input type="number" min="0" data-in="otherLT" value="${S.otherLT || ''}" placeholder="0"></label><label class="field">Other short-term equity gains (₹)<input type="number" min="0" data-in="otherST" value="${S.otherST || ''}" placeholder="0"></label></div><p class="soft small">Enter gains from shares or funds outside this CAS.</p>`)}
    ${card('Book long-term gains tax-free', `Sell and reinvest before ${end} to raise the purchase cost.`, `<div class="figs"><div><span>Can be booked now</span><strong>${inr(h.gainTotal)}</strong></div><div><span>Future tax avoided</span><strong>${inr(h.saves)}</strong></div></div>
      <div><p class="lab">Tax-free limit of ${inr(lim)}: ${inr(used)} used, ${inr(h.gainTotal)} available from this portfolio</p><div class="meter"><i style="width:${used / lim * 100}%"></i><i class="two" style="width:${h.gainTotal / lim * 100}%"></i></div></div>
      ${h.gains.length ? `<div class="scroll"><table><thead><tr><th>Sell and reinvest</th><th class="num">Units</th><th class="num">Amount</th><th class="num">Gain booked</th></tr></thead><tbody>${h.gains.map(g => `<tr><td><b>${esc(g.h.name)}</b><small>Folio ${esc(g.h.folio)}</small></td><td class="num">${g.units.toFixed(3)}</td><td class="num">${inr(g.amount)}</td><td class="num">${inr(g.gain)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="soft">No long-term equity gains are available to book.</p>'}`)}
    ${card('Book losses', 'Losses cut tax on gains made this year. Unused losses can be carried forward for eight years if the return is filed on time.', h.losses.length ? `<div class="scroll"><table><thead><tr><th>Sell</th><th class="num">Amount</th><th class="num">Net loss</th><th class="num">Tax saved this year</th></tr></thead><tbody>${h.losses.map(l => `<tr><td><b>${esc(l.h.name)}</b><small>Folio ${esc(l.h.folio)}${l.load > 1 ? `, includes exit load of ${inr(l.load)}` : ''}</small></td><td class="num">${inr(l.amount)}</td><td class="num">${inr(-l.gain)}</td><td class="num">${inr(l.saves)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="soft">No fund can be sold at a net loss, oldest units first.</p>')}
    ${taxNotes()}`;
  },

  backtest: () => backtestView(),
  returns: () => returnsView(),

  plan() {
    const p = R.plan, rows = p.rows.map(r => ({ ...r, cls: catColour(r) })).sort((a, b) => b.target - a.target || b.actual - a.actual);
    const sellRows = p.sells.map(s => `<tr><td><b>${esc(s.h.name)}</b><small>${esc(s.category)}${s.h.quality === 'act' ? ', flagged for review' : ''}${s.gains.unknown ? ', purchase cost unknown' : ''}</small></td><td class="num">${s.units.toFixed(3)}</td><td class="num">${inr(s.amount)}</td><td class="num">${s.gains.unknown ? 'Unknown' : inr(s.gain)}</td><td class="num">${inr(s.load)}</td><td><label class="lock"><input type="checkbox" data-lock="${s.h.id}">Keep this fund</label></td></tr>`).join('');
    const locked = R.holdings.filter(h => S.locks.has(h.id));
    const left = [...p.assets, ...p.rows].filter(x => x.outAfter);
    return `${card('How far to move', S.mode === 'edge' ? 'Moves each flagged line just inside its band. Fewer sales and less tax.' : 'Moves each flagged line back to the model percentage. Very small moves are left out.', `<div class="figs"><div><span>To sell and reinvest</span><strong>${inr(p.sold)}</strong></div><div><span>Extra tax this year</span><strong>${R.manyPeople ? 'Choose one person' : inr(p.tax)}</strong></div><div><span>Exit load</span><strong>${inr(p.load)}</strong></div></div>`, seg('mode', [['target', 'Back to model'], ['edge', 'Inside the band']], S.mode))}
    ${p.sells.length ? `${card('Sell', 'Weak funds go first, then the cheapest to sell. Within a folio, the oldest units go first.', `<div class="scroll"><table><thead><tr><th>Fund</th><th class="num">Units</th><th class="num">Amount</th><th class="num">Gain</th><th class="num">Exit load</th><th></th></tr></thead><tbody>${sellRows}</tbody></table></div>`)}
    ${card('Buy', 'Funds already held come first, then the top three in Fund Finder, using equal weights.', `<div class="scroll"><table><thead><tr><th>Category</th><th class="num">Amount</th><th>Fund</th></tr></thead><tbody>${p.buys.map(b => `<tr><td><b>${esc(b.category)}</b></td><td class="num">${inr(b.amount)}</td><td>${buyPick(b)}</td></tr>`).join('')}</tbody></table></div>`)}` : `<p class="note">${R.categories.some(c => c.out) ? 'Nothing can be sold with the current choices.' : 'Every line is inside its band, so no switches are needed.'}</p>`}
    ${locked.length ? card('Funds you are keeping', '', `<div style="display:grid;gap:8px">${locked.map(h => `<label class="lock"><input type="checkbox" checked data-lock="${h.id}">${esc(h.name)}</label>`).join('')}</div>`) : ''}
    ${p.blocked.length ? `<p class="note">${p.blocked.map(b => `${inr(b.amount)} of ${esc(b.category)} could not be sold because of funds you are keeping or the ELSS lock-in.`).join(' ')}</p>` : ''}
    ${p.sells.length ? card('Before and after', left.length ? `Still outside after these switches: ${left.map(x => esc(x.name)).join(', ')}.` : 'Every line is inside its band after these switches.', bandChart([...p.assets.map((a, i) => ({ ...a, cls: ['eq', 'db', 'go'][i], sub: 'Asset class', b: R.bands.asset })), ...rows], R.bands.category)) : ''}${taxNotes()}`;
  },

  models() {
    const c = S.draft = S.draft || structuredClone(D.config), used = Object.keys(types).filter(t => c.profiles.some(p => p.targets[t]) || S['show_' + t]), rest = Object.keys(types).filter(t => !used.includes(t));
    const tot = p => Object.values(p.targets).reduce((a, b) => a + b, 0);
    return `${S.error ? `<p class="error" role="alert">${esc(S.error)}</p>` : ''}${card('Targets', 'Each model must add up to 100%.', `<div class="scroll"><table class="models"><thead><tr><th>Category</th>${c.profiles.map((p, i) => `<th><input type="text" data-pname="${i}" value="${esc(p.name)}" aria-label="Model name">${c.profiles.length > 1 ? `<br><button class="link small" data-delp="${i}">Remove</button>` : ''}</th>`).join('')}</tr></thead>
      <tbody>${used.map(t => `<tr><td>${esc(t)}</td>${c.profiles.map((p, i) => `<td><input type="number" min="0" max="100" step="0.5" data-p="${i}" data-cat="${esc(t)}" value="${p.targets[t] || ''}" aria-label="${esc(p.name)}, ${esc(t)}"></td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><td>Total</td>${c.profiles.map((p, i) => `<td data-total="${i}" class="${Math.abs(tot(p) - 100) > .01 ? 'bad' : ''}">${+tot(p).toFixed(2)}%</td>`).join('')}</tr></tfoot></table></div>
      <div class="inputs"><label class="field">Add a category<select data-addcat><option value="">Choose…</option>${rest.map(t => `<option>${esc(t)}</option>`).join('')}</select></label><button class="btn" data-do="addProfile">Add a model</button></div>`)}
    ${card('Limits', '', `<div class="inputs"><label class="field">Asset class band (points)<input type="number" min="1" max="50" step="0.5" data-band="asset" value="${c.bands.asset}"></label><label class="field">Category band (points)<input type="number" min="1" max="50" step="0.5" data-band="category" value="${c.bands.category}"></label><label class="field">Overlap limit (%)<input type="number" min="5" max="100" data-band="overlap" value="${c.overlapLimit}"></label></div>`)}
    ${card('How categories are treated', '“Counts as” places a fund under another model line, for example ELSS under Flexi Cap.', `<div class="scroll" style="max-height:420px"><table class="models"><thead><tr><th>Category</th><th>Counts as</th><th>Satellite</th></tr></thead><tbody>${Object.keys(types).map(t => `<tr><td>${esc(t)}</td><td><select data-as="${esc(t)}" aria-label="${esc(t)} counts as"><option value="">Itself</option>${Object.keys(types).filter(x => x !== t).map(x => `<option ${c.countAs[t] === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></td><td><input type="checkbox" data-sat="${esc(t)}" ${c.satellite.includes(t) ? 'checked' : ''} aria-label="${esc(t)} is satellite"></td></tr>`).join('')}</tbody></table></div>`)}
    <div class="note"><label class="lock" style="white-space:normal"><input type="checkbox" id="confirm" ${c.confirmed ? 'checked' : ''}>These are our firm's approved models</label><span><button class="btn" data-do="discard">Discard changes</button> <button class="btn main" data-do="saveModels">Save models</button></span></div>`;
  }
};
/* Points to consider: what the review shows, and the trade-offs usually weighed.
   Worded as observations and questions, never as instructions to buy or sell. */
function considerations() {
  const out = [], names = fs => fs.map(f => f.name), money = inr;
  const add = (topic, title, seen, weigh) => out.push({ topic, title, seen, weigh });
  const pairs = R.overlap.pairs.filter(p => p.pct >= R.overlap.limit);
  if (pairs.length) add('Overlap', `${pairs.length === 1 ? 'Two funds hold' : `${pairs.length} pairs of funds hold`} largely the same shares`,
    pairs.slice(0, 4).map(p => `${p.a.name} and ${p.b.name}: ${p.pct.toFixed(0)}% in common`),
    ['Funds that own the same shares tend to rise and fall together, so holding both adds little spread.', 'Some investors keep both for other reasons, such as different fund managers or an SIP already running.', 'Combining holdings would mean selling units, which can bring tax and exit load.']);
  const crowded = Object.values(R.funds.reduce((m, f) => { if (f.category) (m[f.category] = m[f.category] || []).push(f); return m; }, {})).filter(fs => fs.length >= 3).sort((a, b) => b.length - a.length);
  if (crowded.length) add('Number of funds', 'Several funds in the same category',
    crowded.map(fs => `${fs.length} ${fs[0].category} funds, together ${money(fs.reduce((t, f) => t + f.value, 0))}`),
    ['Funds in one category usually follow similar rules, so the extra ones may not add much variety.', 'Fewer funds are simpler to track and review.', 'Some investors spread money across fund houses on purpose, to avoid depending on one manager.']);
  const weak = R.funds.filter(f => f.quality === 'act');
  if (weak.length) add('Fund performance', `${weak.length} ${weak.length === 1 ? 'fund has' : 'funds have'} trailed similar funds`,
    weak.slice(0, 6).map(f => `${f.name}: ${[f.perf.status === 'act' ? f.perf.note : '', f.quart.status === 'act' ? f.quart.note : ''].filter(Boolean).map(t => t.replace(/^./, c => c.toLowerCase())).join('; ')}`).concat(weak.length > 6 ? [`and ${weak.length - 6} more`] : []),
    ['A weak year can be a passing phase; lagging over several periods says more.', 'It can help to check whether the fund manager, strategy or fund size has changed.', 'Fund Finder ranks every fund in the category for comparison.']);
  const small = R.funds.filter(f => f.weight < 1.5);
  if (small.length >= 3) add('Small holdings', `${small.length} funds are each under 1.5% of the portfolio`,
    [`Together ${money(small.reduce((t, f) => t + f.value, 0))}, or ${pc(small.reduce((t, f) => t + f.weight, 0), 0)} of the total`, ...names(small.slice(0, 5)), ...(small.length > 5 ? [`and ${small.length - 5} more`] : [])],
    ['Very small holdings have little effect on overall returns either way.', 'They still need tracking, and each appears in statements and tax records.', 'Some are the start of a new SIP and will grow over time.']);
  const eq = R.assets[0].actual, cushion = R.assets[1].actual + R.assets[2].actual;
  if (eq >= 75) add('Cushion', `${pc(eq, 0)} of the portfolio is in shares`,
    [`Debt, arbitrage, gold and silver together: ${pc(cushion, 0)}`, `If share prices fell 30%, the portfolio would fall about ${money(R.assets[0].value * .3)}`],
    ['Whether this suits depends on when the money will be needed and how a large fall would feel.', 'Money needed within a few years is often kept in steadier funds.', 'For long-term goals, some investors accept larger swings for higher expected growth.']);
  if (R.core.actual >= 35) add('Higher-risk part', `${pc(R.core.actual, 0)} is in satellite funds`,
    R.categories.filter(c => c.satellite && c.value > 1).sort((a, b) => b.actual - a.actual).map(c => `${c.name}: ${pc(c.actual, 0)}`),
    ['Mid cap, small cap and sectoral funds can rise faster but also fall harder and stay down longer.', 'How much to hold in them is usually tied to the investor\'s time horizon.']);
  if (!R.manyPeople && R.harvest.gainTotal > 5000) add('Tax', `Gains of up to ${money(R.harvest.gainTotal)} can be booked tax-free this year`,
    [`${money(R.harvest.room)} of the ${money(Engine.TAX.exempt)} yearly limit on long-term equity gains is unused`, `The year ends on ${dayName(Engine.fyEnd(TODAY))}`],
    ['Selling and buying back raises the purchase cost, which lowers tax on a later sale.', 'Gains from shares or funds outside this statement also count towards the limit.', 'Buying back starts a new 12-month holding period, and exit load may apply.']);
  if (!R.manyPeople && R.harvest.losses.some(l => l.saves > 500)) add('Tax', 'Some losses could reduce this year\'s tax',
    R.harvest.losses.filter(l => l.saves > 500).slice(0, 4).map(l => `${l.h.name}: loss of ${money(-l.gain)}, tax saving about ${money(l.saves)}`),
    ['Booked losses reduce tax on gains made in the same year.', 'Unused losses can be carried forward for eight years if the return is filed on time.']);
  return out;
}
/* Each flagged fund beside the funds ranked above it in its own category.
   Presented as a comparison of past data: no "sell", "switch" or "buy". */
function comparisons() {
  const flagged = new Map(), why = (f, text) => { if (!flagged.has(f)) flagged.set(f, []); flagged.get(f).push(text); };
  const rankOf = f => { const list = f.peer ? ranked(f.category) : [], i = list.findIndex(x => x.code === f.peer); return i < 0 ? null : { pos: list[i].rank, of: list.length, row: list[i] }; };
  const comparable = f => f.category && !f.category.startsWith('Sectoral') && rankOf(f);
  for (const f of R.funds.filter(f => f.quality === 'act')) why(f, [f.perf.status === 'act' && f.perf.note, f.quart.status === 'act' && f.quart.note].filter(Boolean).join('; '));
  for (const p of R.overlap.pairs.filter(p => p.pct >= R.overlap.limit)) {
    const [a, b] = [p.a, p.b].map(rankOf), lower = !a ? p.a : !b ? p.b : a.pos / a.of >= b.pos / b.of ? p.a : p.b;
    why(lower, `${p.pct.toFixed(0)}% of its shares are also held by ${lower === p.a ? p.b.name : p.a.name}`);
  }
  for (const fs of Object.values(R.funds.reduce((m, f) => { if (f.category) (m[f.category] = m[f.category] || []).push(f); return m; }, {})).filter(fs => fs.length >= 3)) {
    const order = fs.map(f => ({ f, k: rankOf(f) })).sort((x, y) => (x.k ? x.k.pos / x.k.of : 2) - (y.k ? y.k.pos / y.k.of : 2));
    order.slice(2).forEach(({ f }) => why(f, `One of ${fs.length} ${f.category} funds held; ranks lower than ${order.slice(0, 2).map(x => x.f.name).join(' and ')}`));
  }
  const held = new Set(R.funds.map(f => f.peer));
  return [...flagged].filter(([f]) => comparable(f)).map(([f, reasons]) => {
    const k = rankOf(f), others = ranked(f.category).filter(x => x.rank < k.pos && !held.has(x.code)).slice(0, 3);
    let tax = null;
    if (!R.manyPeople) {
      const sales = R.holdings.filter(h => (h.peer || h.code) === (f.peer || f.code)).map(h => Engine.sell(h, Infinity, TODAY));
      const gains = Engine.merge(...sales.map(x => x.gains));
      if (!gains.unknown) tax = { gain: sales.reduce((t, x) => t + x.gain, 0), load: sales.reduce((t, x) => t + x.load, 0), locked: sales.reduce((t, x) => t + x.locked, 0), tax: Math.max(0, Engine.taxOn(Engine.merge(R.realised, gains), S.slab).tax - R.taxNow) };
    }
    if (k.pos <= Math.ceil(k.of / 4)) reasons = [...reasons, `Over three years it still ranks in the top quarter of its category (${k.pos} of ${k.of})`];
    return { f, k, reasons, others, tax };
  }).sort((a, b) => b.f.value - a.f.value);
}
const stocksCard = o => card('Largest stocks across the portfolio', `From ${o.known.length} of ${o.known.length + o.missing.length} equity funds, as a share of the whole portfolio.`, `<div>${o.stocks.slice(0, 12).map(s => `<div class="hbar" ${tip(s.name + '\n' + s.funds.map(f => `${f.name}: ${pc(f.pct)}`).join('\n'))}><span>${esc(s.name)}</span><div><i style="width:${s.pct / o.stocks[0].pct * 100}%"></i></div><span class="num">${pc(s.pct)}</span></div>`).join('')}</div>`);
function modelAllocation() {
  const cats = [...R.categories].sort((a, b) => b.target - a.target || b.actual - a.actual);
  return `${card('Asset classes', `Band: ${R.bands.asset} points either side. Hybrid funds are split using typical category mixes.`, bandChart(R.assets.map((a, i) => ({ ...a, cls: ['eq', 'db', 'go'][i] })), R.bands.asset))}
  ${card('Categories', `Band: ${R.bands.category} points either side.`, bandChart(cats.map(c => ({ ...c, cls: catColour(c), sub: c.satellite ? 'Satellite' : 'Core' })), R.bands.category))}${planLink()}`;
}
const planLink = () => R.plan && R.plan.sells.length ? `<p><button class="btn main" data-view="plan">See the rebalancing plan</button></p>` : '';
const taxNotes = () => `<details class="soft small"><summary>Tax rules and assumptions</summary><ul class="plain"><li>Equity funds: 20% up to 12 months, then 12.5% above ${inr(Engine.TAX.exempt)} a year. Units bought before February 2018 use the 31 January 2018 NAV where it helps.</li><li>Debt funds bought from April 2023: slab rate. Older debt units, gold and international funds: 12.5% after 24 months, otherwise slab rate.</li><li>4% cess is included. Surcharge, rebates and losses carried forward from earlier years are not.</li><li>Exit loads are typical for each category, not read from the scheme document. Check them before placing an order.</li>${R.holdings.some(h => h.taxVaries) ? `<li>Tax treatment depends on the scheme for: ${R.holdings.filter(h => h.taxVaries).map(h => esc(h.name)).join(', ')}. These use the 24-month rule here.</li>` : ''}<li>This is an estimate. The client's tax adviser should confirm it.</li></ul></details>`;
const stressOut = () => { const loss = R.assets[0].value * S.stress / 100, model = R.assets[0].target * S.stress / 100; return `<div><span>This portfolio falls</span><strong>${inr(loss)}</strong></div><div><span>As a share</span><strong>${pc(loss / R.total * 100)}</strong></div>${MODELS() ? `<div><span>${esc(R.profile.name)} model would fall</span><strong>${pc(model)}</strong></div>` : ''}`; };

function bandChart(rows, band, bare) {
  const b = r => r.b || band, max = Math.max(...rows.flatMap(r => [r.actual, r.after || 0, r.target + b(r)])) * 1.06, x = v => Math.max(0, Math.min(100, v / max * 100));
  return `<div class="bands">${bare ? '' : `<div class="legend" style="margin-bottom:6px"><span><i class="sw" style="background:color-mix(in srgb, var(--accent) 20%, transparent);width:22px"></i>Allowed band</span><span><i class="sw" style="width:2px;background:var(--soft)"></i>Model</span>${rows[0].after !== undefined ? '<span><i class="sw" style="border-radius:50%;border:2px solid var(--soft)"></i>Now</span><span><i class="sw eq" style="border-radius:50%"></i>After</span>' : '<span><i class="sw eq" style="border-radius:50%"></i>This portfolio</span>'}</div>
  <div class="band head"><span></span><span></span><span class="num">${rows[0].after !== undefined ? 'After' : 'Now'}</span><span class="num">Model</span><span></span></div>`}
  ${rows.map(r => { const v = r.after ?? r.actual, o = r.after !== undefined ? r.outAfter : r.out, g = v - r.target, lo = Math.max(0, r.target - b(r));
    return `<div class="band" ${tip(`${r.name}\nNow ${pc(r.actual)}${r.after !== undefined ? `, after ${pc(r.after)}` : ''}\nModel ${pc(r.target)}, allowed ${lo.toFixed(0)} to ${(r.target + b(r)).toFixed(0)}%`)}><span>${esc(r.name)}${r.sub ? `<small>${r.sub}</small>` : ''}</span><div class="track"><i class="zone" style="left:${x(lo)}%;width:${x(r.target + b(r)) - x(lo)}%"></i><i class="want" style="left:${x(r.target)}%"></i>${r.after !== undefined && Math.abs(r.after - r.actual) > .3 ? `<i class="gap-line" style="left:${x(Math.min(r.after, r.actual))}%;width:${x(Math.max(r.after, r.actual)) - x(Math.min(r.after, r.actual))}%"></i><i class="dot was" style="left:${x(r.actual)}%"></i>` : ''}<i class="dot ${r.cls}" style="left:${x(v)}%"></i></div><span class="num">${pc(v)}</span><span class="num soft">${pc(r.target)}</span>${o ? st('act', `${Math.abs(g).toFixed(1)} ${g > 0 ? 'over' : 'under'}`) : st('ok', 'In band')}</div>`; }).join('')}</div>`;
}
function buyPick(b) {
  const held = R.funds.filter(f => f.model === b.category && f.quality !== 'act').map(f => [f.code, `${f.name} (held)`]);
  const top = ranked(b.category).slice(0, 3).filter(f => !held.some(h => h[0] === f.code)).map(f => [f.code, `${f.name} (rank ${f.rank})`]);
  const all = [...held, ...top];
  if (!all.length) return '<span class="soft">Choose a fund; Fund Finder does not rank this category</span>';
  return `<select data-pick="${esc(b.category)}" aria-label="Fund to buy in ${esc(b.category)}">${all.map(([c, n]) => `<option value="${esc(c)}" ${S.picks[b.category] === c ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
}
/* ---------- backtest (wealth manager only) ---------- */
let BT = null, btMemo = {};
async function loadHistory() {
  if (S.hist !== undefined || S.histBusy) return;
  S.histBusy = true;
  try { useHistory((await api('/api/history')).history); } catch (e) { S.hist = null; S.histError = e.message; }
  S.histBusy = false; if (['backtest', 'returns'].includes(S.r.arg) || ['returns', 'report'].includes(S.r.page)) draw();
}
function useHistory(h) { S.hist = h; btMemo = {}; BT = h ? Backtest.create(h, Calc, Engine) : null; }
const pts = x => { const n = Math.abs(x * 100).toFixed(1); return `${n === '0.0' ? '' : x < 0 ? '−' : '+'}${n} points`; };
const yearPc = x => x === null ? 'under a year' : `${pc(x * 100)} a year`;
const aheadBehind = x => Math.abs(x) < 1 ? 'level' : `${inr(Math.abs(x))} ${x > 0 ? 'more' : 'less'}`;
const btRule = () => S.btRule === 1 ? Backtest.IMPROVED : Backtest.CURRENT;
function btRecords() {
  const key = S.slab + '|' + S.btRule;
  btMemo.records = btMemo.records || {};
  if (!btMemo.records[key]) btMemo.records[key] = BT.categories.filter(c => !/Sectoral/.test(c)).map(c => BT.record(c, { years: 3, slab: S.slab, rule: btRule() })).filter(Boolean);
  return btMemo.records[key];
}
function btResult(real) {
  const key = (real ? 'real' : S.btYears) + '|' + S.btRule;
  if (btMemo.R !== R) { btMemo.R = R; btMemo.runs = {}; }
  return btMemo.runs[key] = btMemo.runs[key] || BT.run({ funds: R.funds, holdings: R.holdings, years: real ? null : S.btYears, slab: S.slab, rule: btRule() });
}
/* How the improved rule was chosen: on data up to Backtest.SPLIT only, then checked on the months after. */
function ruleEvidence() {
  if (!btMemo.evidence) {
    const cut = { dates: S.hist.dates.slice(0, Backtest.SPLIT + 1), funds: S.hist.funds.map(f => ({ ...f, navs: f.navs.slice(0, Backtest.SPLIT + 1) })) }, train = Backtest.create(cut, Calc, Engine);
    btMemo.evidence = ['Equity', 'Hybrid', 'Debt'].map(type => ({ type, rows: [Backtest.CURRENT, Backtest.IMPROVED].map(rule => ({ rule,
      train: train.evaluate(rule, type, Backtest.NEED, Backtest.SPLIT - 36, 3), later3: BT.evaluate(rule, type, Backtest.SPLIT, BT.last, 3), later1: BT.evaluate(rule, type, Backtest.SPLIT, BT.last, 1) })) }));
  }
  const cell = x => x ? `${pts(x.gap)}<small>ahead ${pc(x.won * 100, 0)} of the time</small>` : '–', split = monthName(BT.dates[Backtest.SPLIT]);
  const verdict = e => { const [c, i] = e.rows; return i.later1 && i.later3 && i.later1.gap > c.later1.gap && i.later3.gap > c.later3.gap && i.later3.gap > 0 ? st('ok', 'Held up') : st('act', 'Did not hold up'); };
  const pick = { Equity: 'Lowest volatility', Hybrid: 'Most consistent quartile', Debt: 'Best 3-year return' };
  return card('How the improved rule was chosen', `56 candidate rules were tried on month-ends up to ${split} only. The best one for each asset class was then checked once on the months after ${split}, which it had not seen.`,
    `<div class="scroll"><table><thead><tr><th>Asset class</th><th>Rule</th><th class="num">Up to ${split}, 3-year holds</th><th class="num">After, 3-year holds</th><th class="num">After, 1-year holds</th><th>Later check</th></tr></thead><tbody>${btMemo.evidence.map(e => e.rows.map((r, i) => `<tr><td>${i ? '' : `<b>${e.type}</b>`}</td><td>${i ? `${pick[e.type]}, then hold` : 'Current score, switch yearly'}</td><td class="num">${cell(r.train)}</td><td class="num">${cell(r.later3)}</td><td class="num">${cell(r.later1)}</td><td>${i ? verdict(e) : ''}</td></tr>`).join('')).join('')}</tbody></table></div>
    <p class="soft small">Gaps are yearly, after tax and exit load, against the category average. "Then hold" means a fund is kept and new money goes to the current top 2, so there are no switching costs. The later check covers only about four years, so treat it as a first sign, not proof. For equity, the rule did not hold up: we do not rely on any score to pick equity funds.</p>`);
}
function backtestView() {
  if (S.hist === undefined) { loadHistory(); return '<p class="soft">Loading fund history…</p>'; }
  const busy = S.busy === 'history', button = text => `<button class="btn main" data-do="fetchHistory" ${busy ? 'disabled' : ''}>${busy ? esc(S.jobText || 'Downloading…') : text}</button>`;
  const trouble = S.histError ? `<p class="error" role="alert">${esc(S.histError)}</p>` : '';
  if (!BT) return card('Fund history needed', 'The backtest needs month-end NAVs since October 2013, including funds that have since closed or merged.', `${trouble}<p>${button('Download from AMFI')}</p><p class="soft small">This usually takes a few minutes the first time, or longer when AMFI is slow. If it stops, press the button again to continue. After that, only new months are downloaded.</p>`);
  const stale = BT.dates.at(-1).slice(0, 7) < D.dataset.asOf.slice(0, 7) ? `<div class="note"><p>Fund history ends in ${monthName(BT.dates.at(-1))}. A newer month is available.</p>${button('Update')}</div>` : '';
  const dated = R.holdings.some(h => h.lots.some(l => l.date && l.cost)), real = dated && S.btReal === 1, res = btResult(real);
  const controls = `<div class="bar"><div class="pick">${seg('btRule', [[1, 'Improved rule'], [0, 'Current score']], S.btRule)}${dated ? seg('btReal', [[1, "Client's own purchases"], [0, '₹1 lakh in each fund']], real ? 1 : 0) : ''}${real ? '' : seg('btYears', [[1, '1 year'], [3, '3 years'], [5, '5 years'], [10, '10 years']], S.btYears)}</div></div>
    <p class="soft">${real ? "The client's purchases that are still held, on the same dates and for the same amounts, put into the two funds our score ranked highest in the same category at that time." : `₹1 lakh put into each fund ${S.btYears} ${S.btYears === 1 ? 'year' : 'years'} ago, beside ₹1 lakh split between the two funds our score ranked highest in the same category at that time.`} ${S.btRule === 1 ? 'Improved rule: hybrid funds are ranked on quartile consistency, debt funds on 3-year return and equity funds on low volatility. Funds are kept once bought, and new money goes to the current top 2.' : 'Current score: the top 2 are picked again every year, and switches pay tax and exit load.'}${dated ? '' : ' This statement has no purchase dates, so equal amounts are used.'}</p>`;
  const leftOut = res.left.length ? `<details class="soft small"><summary>${res.left.length} ${res.left.length === 1 ? 'fund' : 'funds'} not tested</summary><ul class="plain">${res.left.map(x => `<li>${esc(x.f.name)}: ${esc(x.why)}</li>`).join('')}</ul></details>` : '';
  if (!res.rows.length) return `${trouble}${stale}${controls}${card('Nothing to test', '', `<p>None of these funds can be tested ${real ? 'on their own purchases' : 'over this period'}.</p>${leftOut}`)}${trackCard([])}`;
  const row = res.rows.find(r => r.f.peer === S.btFund), x = row || res.total, heldNow = x.held.at(-1), gap = x.top.value - heldNow, won = res.rows.filter(r => r.top.value > r.held.at(-1)).length;
  const fig = (name, value, rate, cls) => `<div><span><i class="key ${cls}"></i>${name}</span><strong>${inr(value)}</strong><span>${yearPc(rate)}</span></div>`;
  return `${trouble}${stale}${controls}
    ${card(`Our top 2 would be worth ${gap > -1 && gap < 1 ? 'the same' : aheadBehind(gap)}`, `${row ? esc(row.f.name) : `All ${res.rows.length} tested ${res.rows.length === 1 ? 'fund' : 'funds'} together`} · ${inr(x.invested)} put in from ${monthName(BT.dates[x.first])} · ${row ? '' : `our top 2 came out ahead in ${won} of ${res.rows.length}`}`.replace(/ · $/, ''),
      `<div class="figs">${fig(row ? 'Fund held' : 'Funds held', heldNow, x.rates.held, 'held')}${fig('Our top 2, after costs', x.top.value, x.rates.top, 'top2')}${fig('Category average', x.avg.at(-1), x.rates.avg, 'avg2')}</div>
      ${btChart(x)}<p class="soft small">Switching our top 2 cost ${inr(x.top.tax)} in tax and ${inr(x.top.load)} in exit load, already taken off. Neither side counts tax on a final sale.</p>`,
      `<label class="small">Show <select data-btfund><option value="">All funds together</option>${res.rows.map(r => `<option value="${esc(r.f.peer)}" ${r === row ? 'selected' : ''}>${esc(r.f.name)}</option>`).join('')}</select></label>`)}
    ${trackCard(res.rows.map(r => `${BT.byCode[r.f.peer].type}|${BT.byCode[r.f.peer].category}`))}
    ${ruleEvidence()}
    ${row ? btHistory(row) : ''}
    ${card('Fund by fund', '', `<div class="scroll"><table><thead><tr><th>Fund held</th><th class="num">Put in</th><th class="num">Fund held now</th><th class="num">Our top 2 now</th><th class="num">Difference</th><th class="num">Yearly gap</th></tr></thead><tbody>${res.rows.map(r => { const h = r.held.at(-1), g = r.top.value - h; return `<tr><td><button class="link" data-btpick="${esc(r.f.peer)}">${esc(r.f.name)}</button><small>${esc(r.f.category)}, from ${monthName(BT.dates[r.first])}</small></td><td class="num">${inr(r.invested)}</td><td class="num">${inr(h)}</td><td class="num">${inr(r.top.value)}</td><td class="num">${g > 0 ? '+' : ''}${inr(g)}</td><td class="num">${r.rates.top === null ? '–' : pts(r.rates.top - r.rates.held)}</td></tr>`; }).join('')}</tbody></table></div>${leftOut}${real && res.skipped > 1 ? `<p class="soft small">Units worth ${inr(res.skipped)} today were left out because their purchase date or cost is missing, or they were bought after ${monthName(BT.dates.at(-1))}.</p>` : ''}`)}
    <details class="soft small"><summary>How this backtest works</summary><ul class="plain"><li>Each year's top 2 are chosen with NAVs up to the month before the purchase. The current score weighs quartile consistency, Sortino, Sharpe and volatility over three years equally. The improved rule is described above.</li><li>Funds that later closed or merged take part while they existed. If a chosen fund closes, its money earns the category average until the next yearly review.</li><li>Categories are the ones AMFI uses now. They were standardised in 2018, so some funds followed a different mandate before that, and a few funds closed before 2018 have no category and are missing.</li><li>Both sides use regular-plan growth NAVs at month-ends, so values will differ from the statement, most of all for direct plans and payout options.</li><li>Purchases before ${monthName(BT.dates[37])} join on the first test date at their value then. Units redeemed earlier are not in the statement's holdings, so they are not tested.</li><li>Tax uses today's rules and the ${S.slab * 100}% slab, without the tax-free limit. ELSS units are switched only after three years.</li><li>The funds held today are compared with hindsight: they are the ones the client still has, which tends to favour them over long periods. The track record against the category average does not have this problem.</li><li>The backtest cannot know whether a fund was closed to new money at the time.</li></ul></details>`;
}
function trackCard(held) {
  const all = btRecords(), mine = all.filter(r => held.includes(r.cat)).sort((a, b) => b.won / b.starts - a.won / a.starts), sum = (k, rs = all) => rs.reduce((t, r) => t + r[k], 0), rate = sum('won') / sum('starts');
  const line = (name, r, n) => `<tr><td>${name}</td><td class="num">${pc(r.won / r.starts * 100, 0)}</td><td class="num">${pts(r.edge)}</td><td class="num">${pts(r.gross)}</td><td class="num">${n ? '–' : `${pts(r.worst)} to ${pts(r.best).replace(' points', '')}`}</td></tr>`;
  const total = { won: sum('won'), starts: sum('starts'), edge: sum('edge') / all.length, gross: sum('gross') / all.length };
  return card(`Track record: ahead of the category average ${pc(rate * 100, 0)} of the time`, `${btRule().name}: our top 2 held for three years from every possible starting month since ${monthName(BT.dates[37])}, across ${all.length} categories.`,
    `${rate < .6 ? `<div class="note"><p>${ico('watch')} ${rate < .5 ? 'After costs, the rule has trailed the category average more often than it has beaten it.' : 'The rule has beaten the category average only slightly more often than not.'} A good result for one client is not evidence that the rule works.</p></div>` : ''}
    <div class="scroll"><table><thead><tr><th>Category</th><th class="num">Ahead after costs</th><th class="num">Average yearly gap</th><th class="num">Gap before costs</th><th class="num">Worst to best</th></tr></thead><tbody>${mine.map(r => line(esc(r.cat.split('|')[1]), r)).join('')}${line(`<b>All ${all.length} categories</b>`, total, true)}</tbody></table></div><p class="soft small">Gaps are against the category average, per year. Starting months overlap, so they are not independent tests.</p>`);
}
function btHistory(r) {
  return card('What our score picked each year', esc(r.f.category), `<div class="scroll"><table><thead><tr><th>Bought</th><th>Top 2 at that time</th><th class="num">Rank of the fund held</th><th class="num">Switching cost</th></tr></thead><tbody>${[...r.top.history].reverse().map(h => `<tr><td>${monthName(h.date)}</td><td>${h.picks.map(p => `${esc(p.name)}${p.live ? '' : ' <span class="soft">(since closed or merged)</span>'}`).join('<br>')}</td><td class="num">${h.own ? `${h.own} of ${h.of}` : 'Not ranked'}</td><td class="num">${h.tax + h.load > 1 ? inr(h.tax + h.load) : '–'}</td></tr>`).join('')}</tbody></table></div>`);
}
function btChart(x) {
  const lines = [['avg2', x.avg], ['held', x.held], ['top2', x.top.series]], n = x.held.length, top = Math.max(...lines.flatMap(l => l[1])) * 1.05;
  if (n < 2) return '';
  btMemo.chart = x;
  const step = [1, 2, 2.5, 5, 10].map(k => k * 10 ** Math.floor(Math.log10(top / 4))).find(s => top / s <= 5), ticks = []; for (let t = 0; t <= top; t += step) ticks.push(t);
  const path = s => s.map((v, i) => `${i ? 'L' : 'M'}${(i / (n - 1) * 1000).toFixed(1)} ${(300 - v / top * 300).toFixed(1)}`).join('');
  const short = v => v >= 1e7 ? `₹${+(v / 1e7).toFixed(1)} cr` : v >= 1e5 ? `₹${+(v / 1e5).toFixed(1)} lakh` : inr(v);
  return `<div class="chart" role="img" aria-label="Value over time. Funds held end at ${inr(x.held.at(-1))}, our top 2 at ${inr(x.top.value)}, the category average at ${inr(x.avg.at(-1))}."><div class="yax">${ticks.map(t => `<span style="bottom:${t / top * 100}%">${short(t)}</span>`).join('')}</div>
    <div class="plot" data-plot>${ticks.map(t => `<i class="grid" style="bottom:${t / top * 100}%"></i>`).join('')}<svg viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">${lines.map(([c, s]) => `<path class="${c}" d="${path(s)}"/>`).join('')}</svg><i class="cross" hidden></i></div>
    <div class="xax"><span>${monthName(BT.dates[x.first])}</span><span>${monthName(BT.dates.at(-1))}</span></div></div>`;
}
function plotTip(e, el) {
  const plot = e.target.closest?.('[data-plot]'), old = $('.cross'); if (!plot) { if (old) old.hidden = true; return false; }
  const x = btMemo.chart, box = plot.getBoundingClientRect(), n = x.held.length, i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - box.left) / box.width * (n - 1))));
  old.hidden = false; old.style.left = `${i / (n - 1) * 100}%`;
  el.textContent = `${monthName(BT.dates[x.first + i])}\nHeld: ${inr(x.held[i])}\nOur top 2: ${inr(x.top.series[i])}\nCategory average: ${inr(x.avg[i])}`;
  return true;
}

/* ---------- returns: XIRR and the same money elsewhere ---------- */
const navEnd = () => R.every.reduce((a, h) => h.navDate > a ? h.navDate : a, '') || TODAY;
function earnedNow() { if (btMemo.earnR !== R) { btMemo.earnR = R; btMemo.earned = Returns.earned(R.every, navEnd()); } return btMemo.earned; }
function returnsData() {
  if (btMemo.retR === R && btMemo.retH === S.hist) return btMemo.ret;
  const end = navEnd(), b = S.hist && S.hist.benchmarks, eq = b && Returns.daily(b.equity.navs), safe = b && Returns.daily(b.safe.navs), prices = {};
  const catPrice = h => { const own = BT && h.peer && BT.byCode[h.peer]; if (!own) return null; const k = own.type + '|' + own.category; return prices[k] = prices[k] || Returns.monthly(BT.dates, BT.categoryIndex(k)); };
  const index = h => { const e = Engine.mixOf(h.type, h.category)[0] / 100; return [[eq, e], [safe, 1 - e]]; };
  const groups = Object.values(R.every.reduce((m, h) => { const k = h.peer || h.code; (m[k] = m[k] || []).push(h); return m; }, {}));
  const rows = groups.map(hs => ({ name: hs[0].name, category: hs[0].category, own: Returns.earned(hs, end),
    index: eq ? Returns.alternative(hs, end, index) : null, cat: catPrice(hs[0]) ? Returns.alternative(hs, end, h => [[catPrice(h), 1]]) : null }))
    .sort((a, b) => b.own.value - a.own.value);
  const total = Returns.earned(R.every, end), flows = total.flows;
  let catValue = 0, catMissing = [];
  for (const r of rows) { if (r.cat) catValue += r.cat.value; else { catValue += r.own.value; if (r.own.flows.length) catMissing.push(r.name); } }
  const cat = BT && rows.some(r => r.cat) && !rows.some(r => r.own.flows.length && !r.cat && r.category && BT.categories.some(c => c.endsWith('|' + r.category))) ? { value: catValue, rate: Returns.xirr([...flows, [end, catValue]], end) } : null;
  btMemo.retR = R; btMemo.retH = S.hist;
  return btMemo.ret = { end, rows, total, index: eq ? Returns.alternative(R.every, end, index) : null, cat, catMissing };
}
function returnsView() {
  const client = S.role === 'client', e = earnedNow();
  if (!e.flows.length) return card('Returns need the transaction history', 'This statement shows what each fund cost but not when the money went in, so a yearly return cannot be worked out.',
    `<div class="figs"><div><span>Invested</span><strong>${inr(R.cost)}</strong></div><div><span>Value now</span><strong>${inr(R.total)}</strong></div><div><span>Gain</span><strong>${pc(R.cost ? R.gain / R.cost * 100 : 0)}</strong></div></div><p class="soft small">${client ? 'Your' : "The client's"} CAMS + KFintech detailed statement has every transaction.</p>`);
  if (S.hist === undefined) { loadHistory(); }
  const d = returnsData(), t = d.total, yr = x => x === null || x === undefined ? '–' : pc(x * 100);
  const need = !S.hist || !S.hist.benchmarks ? `<div class="note"><p>To compare with an index fund, download the index fund history (a few minutes, once).</p><button class="btn main" data-do="fetchHistory" ${S.busy === 'history' ? 'disabled' : ''}>${S.busy === 'history' ? esc(S.jobText || 'Downloading…') : 'Download'}</button></div>` : '';
  const line = (name, value, rate, cls) => `<tr><td><i class="key ${cls}"></i>${name}</td><td class="num">${value === null ? '–' : inr(value)}</td><td class="num"><b>${yr(rate)}</b></td></tr>`;
  const missing = !t.complete ? `<p class="note small">Some funds start part-way through the statement, so their early payments are unknown and the yearly return is not shown for them. Request a CAS from the first investment.</p>` : '';
  return `${need}${card(`${client ? 'You have' : 'This portfolio has'} earned ${t.rate === null ? '–' : pc(t.rate * 100)} a year`, `Every payment in and out since ${dayName(t.first)}, valued on ${dayName(d.end)}. This is the XIRR: the yearly rate that turns those payments into today's value.`,
    `<div class="figs"><div><span>Paid in</span><strong>${inr(t.paid)}</strong></div><div><span>Taken out</span><strong>${inr(t.got)}</strong></div><div><span>Value now</span><strong>${inr(t.value)}</strong></div><div><span>Gain</span><strong>${inr(t.gain)}</strong></div></div>${missing}
    <p class="lab">The same payments, on the same dates, made elsewhere</p><div class="scroll"><table><thead><tr><th></th><th class="num">Would be worth now</th><th class="num">Yearly return</th></tr></thead><tbody>
    ${line(client ? 'Your funds' : "The client's funds", t.value + 0, t.rate, 'held')}${d.index ? line('A Nifty 50 index fund for the equity part, a liquid fund for the rest', d.index.value, d.index.rate, 'top2') : ''}${d.cat ? line('The average fund in each of the same categories', d.cat.value, d.cat.rate, 'avg2') : ''}</tbody></table></div>
    <p class="soft small">Index fund: ${d.index ? 'UTI Nifty 50 Index Fund and UTI Liquid Fund, regular growth plans, which include their costs.' : 'not loaded yet.'} Hybrid funds are split using a typical mix for their category. Category averages start in October 2013${d.catMissing.length ? `; funds without one (${esc(d.catMissing.slice(0, 3).join(', '))}${d.catMissing.length > 3 ? ' and others' : ''}) count at their own value` : ''}. Taxes paid on sales are not included. Past returns do not guarantee future returns.</p>`)}
  ${card('Fund by fund', '', `<div class="scroll"><table><thead><tr><th>Fund</th><th class="num">Paid in</th><th class="num">Value and taken out</th><th class="num">Yearly return</th><th class="num">Index fund mix</th><th class="num">Category average</th></tr></thead><tbody>${d.rows.filter(r => r.own.flows.length).map(r => `<tr><td><b>${esc(r.name)}</b><small>${esc(r.category || '')}${r.own.first ? `, since ${monthName(r.own.first)}` : ''}${r.own.value < 1 ? ', fully sold' : ''}</small></td><td class="num">${inr(r.own.paid)}</td><td class="num">${inr(r.own.value + r.own.got)}</td><td class="num"><b>${yr(r.own.rate)}</b></td><td class="num">${r.index && r.own.rate !== null ? yr(r.index.rate) : '–'}</td><td class="num">${r.cat && r.own.rate !== null ? yr(r.cat.rate) : '–'}</td></tr>`).join('')}</tbody></table></div>
    <p class="soft small">Each fund's figures include switches in and out of it. "–" means the money went in before the comparison's data begins, the statement starts part-way, or the money has been invested for under a month.</p>`)}`;
}

/* ---------- households ---------- */
function households() { const out = {}; for (const c of D.clients || []) if (c.household) (out[c.household] = out[c.household] || []).push(c); return out; }
function familyPage(name) {
  const members = households()[name], lasts = members.map(c => c.reviews.at(-1)).filter(Boolean), total = lasts.reduce((t, r) => t + r.total, 0);
  return page(`<div><p class="soft"><a class="back" href="#/manager">‹ Clients</a></p><h1>${esc(name)}</h1><p class="soft">${members.length} ${members.length === 1 ? 'person' : 'people'}</p></div>
    <div class="pick"><button class="btn main" data-do="familyReview" ${lasts.length ? '' : 'disabled'}>Review the household together</button></div>`,
    `<div class="figs tiles"><div><span>Value at last reviews</span><strong>${inr(total)}</strong></div><div><span>People with a saved review</span><strong>${lasts.length} of ${members.length}</strong></div></div>
    ${card('Members', '', `<div class="scroll"><table class="clients"><thead><tr><th>Name</th><th>Last review</th><th class="num">Value</th><th class="num">Share</th><th>Attention</th></tr></thead><tbody>${members.map(c => { const l = c.reviews.at(-1); return `<tr data-go="#/manager/client/${c.id}" tabindex="0"><td><a href="#/manager/client/${c.id}"><b>${esc(c.name)}</b></a></td><td>${l ? dayName(l.date) : '–'}</td><td class="num">${l ? inr(l.total) : '–'}</td><td class="num">${l && total ? pc(l.total / total * 100, 0) : '–'}</td><td><div class="chips">${attention(c).out.map(([s, t]) => st(s, t)).join('')}</div></td></tr>`; }).join('')}</tbody></table></div>
    <p class="soft small">The household review joins each person's latest saved review. A fund held by two people is shown once, with both holdings. Add someone to the household from their Details tab.</p>`)}`);
}

/* ---------- reminders and actions ---------- */
function comingUp() {
  const soon = Engine.addMonths(TODAY, 1), out = [];
  for (const c of D.clients || []) {
    const last = c.reviews.at(-1), due = last && Engine.addMonths(last.date, c.reviewEvery || 6);
    if (due && due <= soon) out.push({ kind: 'review', date: due, c, text: `Review ${esc(c.name)}` });
    for (const a of c.actions || []) if (!a.done && a.due && a.due <= soon) out.push({ kind: 'action', date: a.due, c, text: `${esc(c.name)}: ${esc(a.text)}` });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
function comingUpCard() {
  const list = comingUp();
  if (!list.length) return '';
  return card('Coming up', 'Reviews due and actions due within a month, and anything overdue.', `<div>${list.slice(0, 12).map(x => `<a class="find" href="#/manager/client/${x.c.id}${x.kind === 'action' ? '/actions' : ''}"><b class="withico">${ico(x.date < TODAY ? 'act' : 'watch')}${x.text}</b><span>${x.kind === 'review' ? 'Review' : 'Action'} ${x.date < TODAY ? 'overdue since' : 'due'} ${dayName(x.date)}</span><span class="go-arrow" aria-hidden="true">›</span></a>`).join('')}</div>${list.length > 12 ? `<p class="soft small">and ${list.length - 12} more</p>` : ''}`);
}
function actionsPage(c) {
  const acts = (c.actions || []).map((a, i) => ({ ...a, i })), open = acts.filter(a => !a.done).sort((a, b) => (a.due || '9').localeCompare(b.due || '9')), done = acts.filter(a => a.done).reverse();
  return `<form id="actionForm" class="card"><div class="inputs"><label class="field" style="flex:1 1 320px">Something agreed with ${esc(c.name.split(' ')[0])}<input type="text" name="text" required style="width:100%"></label><label class="field">By<input type="date" name="due"></label><button class="btn main">Add</button></div></form>
    ${card(`Open (${open.length})`, '', open.length ? open.map(a => `<label class="action"><input type="checkbox" data-done="${a.i}"><span><b>${esc(a.text)}</b><small>${a.due ? `${a.due < TODAY ? `${st('act', 'Overdue')} · ` : ''}by ${dayName(a.due)} · ` : ''}added ${dayName(a.created)}</small></span><button class="link small" data-delaction="${a.i}" type="button">Delete</button></label>`).join('') : '<p class="soft">Nothing open.</p>')}
    ${done.length ? `<details class="card"><summary>Done (${done.length})</summary>${done.map(a => `<label class="action"><input type="checkbox" checked data-done="${a.i}"><span><s>${esc(a.text)}</s><small>done ${dayName(a.done)}</small></span></label>`).join('')}</details>` : ''}`;
}

/* ---------- printable client report ---------- */
function reportPage(rec) {
  if (S.hist === undefined) loadHistory();
  const c = D.client, who = S.family || (rec ? rec.name : c.investors.map(x => x.name).join(', ')), e = earnedNow(), d = e.flows.length ? returnsData() : null, yr = x => x === null || x === undefined ? '–' : pc(x * 100);
  const g = rec && rec.goals, acts = rec ? (rec.actions || []).filter(a => !a.done) : [], order = ['act', 'watch', 'ok', 'info', 'none'];
  const xr = {}; if (d) for (const r of d.rows) xr[r.name] = r.own.rate;
  const back = S.role === 'client' ? '#/client' : '#/manager/review';
  return `<main class="page"><div class="bar noprint"><p><a class="back" href="${back}">‹ Back</a></p><div class="pick"><button class="btn main" data-do="print">Print or save as PDF</button></div></div>
  <article class="report">
    <header class="rhead"><div><p class="kicker">${esc(D.site.firm)}${D.site.arn ? ` · ARN ${esc(D.site.arn)}` : ''}</p><h1>Portfolio review</h1><p class="big2">${esc(who)}</p></div><div class="soft small" style="text-align:right">Prepared ${dayName(TODAY)}<br>${c.statement ? `Statement to ${dayName(c.statement)}` : ''}${c.sample ? '<br>Sample portfolio' : ''}</div></header>
    <section><h2>Summary</h2><div class="figs"><div><span>Value</span><strong>${inr(R.total)}</strong></div><div><span>Invested</span><strong>${inr(R.cost)}</strong></div><div><span>Gain</span><strong>${inr(R.gain)}</strong></div>${e.rate !== null ? `<div><span>Yearly return (XIRR)</span><strong>${pc(e.rate * 100)}</strong></div>` : ''}<div><span>Funds</span><strong>${R.funds.length}</strong></div></div>
      ${d && (d.index || d.cat) ? `<p class="soft">The same payments on the same dates would have earned ${[d.index && `${yr(d.index.rate)} a year in a Nifty 50 index fund and liquid fund mix`, d.cat && `${yr(d.cat.rate)} a year in the average fund of the same categories`].filter(Boolean).join(', and ')}.</p>` : ''}
      <div class="mix">${splitBar(R.assets, 'actual')}${assetLegend}</div></section>
    <section><h2>Funds held</h2><table><thead><tr><th>Fund</th><th class="num">Value</th><th class="num">Share</th><th class="num">Yearly return</th></tr></thead><tbody>${R.funds.map(f => `<tr><td>${esc(f.name)}<small>${esc(f.category || '')}</small></td><td class="num">${inr(f.value)}</td><td class="num">${pc(f.weight, 0)}</td><td class="num">${yr(xr[f.name])}</td></tr>`).join('')}</tbody></table></section>
    <section><h2>Health check</h2><table><tbody>${[...CHECKS].sort((a, b) => order.indexOf(R.checks[a[0]].status) - order.indexOf(R.checks[b[0]].status)).map(([id, l]) => `<tr><td style="width:34%"><b class="withico">${ico(R.checks[id].status)}${l}</b></td><td>${WORD[R.checks[id].status]}: ${esc(R.checks[id].text)}</td></tr>`).join('')}</tbody></table></section>
    ${(list => list.length ? `<section><h2>Things to think about</h2>${list.map(x => `<div class="rpoint"><h3>${esc(x.title)}</h3><ul class="plain">${x.seen.map(t => `<li>${esc(t)}</li>`).join('')}</ul><p class="soft small">${x.weigh.map(esc).join(' ')}</p></div>`).join('')}</section>` : '')(considerations())}
    ${g ? `<section><h2>Your goals</h2><p>${esc(GOALS[0][2][g.answers.goal] || '')}${g.answers.horizon !== undefined ? `, needed ${esc(GOALS[1][2][g.answers.horizon].toLowerCase())}` : ''}.${g.suggested ? ` Your answers point to a <b>${esc(g.suggested.toLowerCase())}</b> risk profile.` : ''}</p></section>` : ''}
    ${acts.length ? `<section><h2>What we agreed</h2><ul class="plain">${acts.map(a => `<li>${esc(a.text)}${a.due ? ` (by ${dayName(a.due)})` : ''}</li>`).join('')}</ul></section>` : ''}
    <footer class="rfoot">Mutual fund investments are subject to market risks. Read all scheme-related documents carefully. Past performance does not guarantee future returns. This review describes the portfolio and compares it with past data; it is not a recommendation to buy or sell. Tax figures are estimates; please confirm them with your tax adviser.${D.site.email || D.site.phone ? ` Contact: ${esc([D.site.email, D.site.phone].filter(Boolean).join(', '))}.` : ''}</footer>
  </article></main>`;
}

/* ================= Site: home page, client view, wealth manager view ================= */
const REVIEW_TABS = [['overview', 'Overview'], ['returns', 'Returns'], ['consider', 'Points to consider'], ...CHECKS, ['backtest', 'Backtest']];
const GOALS = [
  ['goal', 'What is this money mainly for?', ['Building wealth over time', 'Retirement', "A child's education", 'Buying a home', 'Regular income', 'Something else']],
  ['horizon', 'When will you need most of it?', ['Within 3 years', 'In 3 to 5 years', 'In 5 to 10 years', 'After 10 years or more'], [0, 1, 2, 3]],
  ['age', 'Your age', ['Under 30', '30 to 45', '45 to 60', 'Over 60'], [3, 2, 1, 0]],
  ['fall', 'If your investments fell 20% in a year, you would most likely…', ['Sell everything to stop further loss', 'Sell some of them', 'Wait for prices to recover', 'Invest more while prices are low'], [0, 1, 2, 3]],
  ['income', 'How steady is your income?', ['Not steady', 'Fairly steady', 'Very steady'], [0, 1, 2]],
  ['emergency', 'Do you have savings for six months of expenses, outside these investments?', ['No', 'Partly', 'Yes'], [0, 1, 2]],
  ['experience', 'How long have you invested in equity funds?', ['Not yet', 'Less than 3 years', '3 years or more'], [0, 1, 2]]];
const RISK = ['Conservative', 'Moderately conservative', 'Moderate', 'Growth', 'Aggressive'];
function suggest(a) {
  const scored = GOALS.filter(g => g[3]);
  if (scored.some(g => a[g[0]] === undefined)) return null;
  let i = Math.min(4, Math.floor(scored.reduce((t, g) => t + g[3][a[g[0]]], 0) * 5 / 16));
  if (a.horizon === 0) i = Math.min(i, 1); else if (a.horizon === 1) i = Math.min(i, 2);
  return RISK[i];
}
const record = () => (D.clients || []).find(c => c.id === S.cur) || null;
// The client on screen: the client page's own record, otherwise the one linked to the open statement.
const pageClient = () => S.r.mode === 'manager' && S.r.page === 'client' ? (D.clients || []).find(c => c.id === S.r.arg) || null : record();
const profileOf = rec => { const n = rec ? rec.profile : S.tempProfile; return D.config.profiles.find(p => p.name === n) || null; };
const days = iso => Math.round((Date.parse(TODAY) - Date.parse(iso)) / 864e5);
const ago = iso => { const d = days(iso); return d < 1 ? 'today' : d < 45 ? `${d} ${d === 1 ? 'day' : 'days'} ago` : d < 540 ? `${Math.round(d / 30.4)} months ago` : `${(d / 365).toFixed(1)} years ago`; };
const norm = s => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
const go = h => { if (location.hash === h) route(); else location.hash = h; };

function route() {
  const [mode = '', page = '', arg = '', sub = ''] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  S.r = { mode: ['client', 'manager'].includes(mode) ? mode : '', page, arg, sub };
  const role = S.r.mode === 'client' ? 'client' : 'manager';
  if (role !== S.role) S.role = role;
  S.error = ''; sessionStorage.setItem('cur', JSON.stringify(S.cur)); S.family ? sessionStorage.setItem('family', S.family) : sessionStorage.removeItem('family');
  update(true);
}
const tabs = (list, label) => `<nav class="tabs" aria-label="${label}"><div>${list.map(([href, text, on, status]) => `<a href="${href}" ${on ? 'aria-current="page"' : ''}>${status ? ico(status) : ''}${esc(text)}</a>`).join('')}</div></nav>`;
function header() {
  const m = S.r.mode, a = (h, t, on) => `<a href="${h}" ${on ? 'aria-current="page"' : ''}>${t}</a>`;
  return `<header class="top"><div class="in"><a class="brand" href="#/"><span class="mark" aria-hidden="true">${esc(D.site.firm.trim()[0] || 'Y')}</span>${esc(D.site.firm)}</a>
    <nav class="modes" aria-label="Site">${a('#/', 'Home', !m)}${a('#/client', 'Client view', m === 'client')}${a('#/manager', 'Wealth manager', m === 'manager')}</nav></div></header>`;
}
const foot = () => `<footer class="foot"><div class="in"><p><b>${esc(D.site.firm)}</b>${D.site.arn ? ` · ARN ${esc(D.site.arn)}` : ''}${D.site.email ? ` · ${esc(D.site.email)}` : ''}${D.site.phone ? ` · ${esc(D.site.phone)}` : ''}</p>
  <p>Mutual fund investments are subject to market risks. Read all scheme-related documents carefully. Past performance does not guarantee future returns. Reviews compare past data and are not recommendations.</p>
  <p>Fund data: NAVs ${dayName(D.dataset.latestNav)}, rankings ${monthName(D.dataset.asOf)}. Everything stays on this computer.</p></div></footer>`;
function draw(topScroll) {
  $('#tip').hidden = true;
  const ae = document.activeElement, focus = ae && ['in', 'set', 'lock', 'pair', 'view', 'profile'].map(k => ae.dataset?.[k] !== undefined ? `[data-${k}="${CSS.escape(ae.dataset[k])}"]${ae.dataset.val !== undefined ? `[data-val="${CSS.escape(ae.dataset.val)}"]` : ''}` : '').find(Boolean);
  const body = !S.r.mode ? home() : S.r.mode === 'client' ? clientSite() : managerSite();
  document.title = `${D.site.firm} · ${!S.r.mode ? 'Portfolio reviews' : S.r.mode === 'client' ? 'Client view' : 'Wealth manager'}`;
  $('#app').innerHTML = `${header()}${body}${foot()}`;
  if (focus) $(focus)?.focus({ preventScroll: true });
  if (topScroll) scrollTo(0, 0);
}
const page = (h, inner, wide) => `<main class="page${wide ? ' wide' : ''}">${h ? `<div class="bar">${h}</div>` : ''}${inner}</main>`;
const errorBox = () => S.error ? `<p class="error" role="alert">${esc(S.error)}</p>` : '';

/* ---------- home ---------- */
const BLURB = { allocation: 'How the money is split between shares, debt and gold.', performance: 'Each fund against the average of similar funds over 1, 3 and 5 years.', overlap: 'How many of the same shares different funds own.', quartile: 'Whether a fund has slipped in the rankings of its category.', core: 'The balance between the steady base and the higher-risk part.', hedge: 'How much would cushion a fall in share prices.', tax: 'Gains that can be booked tax-free and losses that can cut tax.' };
function home() {
  return `<main class="home">
  <section class="lead"><div class="in"><p class="kicker">Portfolio review</p><h1>${esc(D.site.tagline || 'Mutual fund portfolio reviews')}</h1>
    <p class="soft">A clear, regular check-up of a mutual fund portfolio: what it holds, how each fund is doing, and the points worth talking through.</p>
    <div class="doors"><a class="door" href="#/client"><b>I am a client</b><span>See a plain-language summary of your portfolio and tell us about your goals.</span><span class="go-arrow" aria-hidden="true">›</span></a>
      <a class="door" href="#/manager"><b>I am a wealth manager</b><span>Client records, full reviews, fund comparisons, model portfolios and notes.</span><span class="go-arrow" aria-hidden="true">›</span></a></div></div></section>
  <section class="in"><h2 class="section">How it works</h2><ol class="steps">
    <li><b>Download your statement</b><span>Get a detailed CAS from CAMS or KFintech, or your CDSL or NSDL statement.</span></li>
    <li><b>Open it here</b><span>The statement is read on this computer. Nothing is uploaded to the internet.</span></li>
    <li><b>Talk it through</b><span>Go through the review with your wealth manager and decide what suits your goals.</span></li></ol></section>
  <section class="in"><h2 class="section">What every review looks at</h2><div class="checks">${CHECKS.map(([id, l]) => `<div><b>${l}</b><span>${BLURB[id]}</span></div>`).join('')}</div></section></main>`;
}

/* ---------- client view ---------- */
function clientSite() {
  const c = D.client, p = S.r.page || (c ? 'summary' : 'upload');
  const list = [['#/client', 'My portfolio', p === 'summary'], ['#/client/returns', 'My returns', p === 'returns'], ['#/client/health', 'Health check', p === 'health' || p === 'check'], ['#/client/goals', 'My goals', p === 'goals'], ['#/client/report', 'Report', p === 'report'], ['#/client/upload', 'Upload statement', p === 'upload']];
  if (p === 'report' && c) return `${tabs(list, 'Client')}${reportPage(null)}`;
  const who = c ? (c.investors.length > 1 ? c.investors.map(x => x.name.split(' ')[0]).join(' and ') : c.investors[0].name) : '';
  const needs = !c && !['goals', 'upload'].includes(p);
  const inner = needs || p === 'upload' ? uploadForm('client') : p === 'goals' ? goalsPage() : p === 'returns' ? returnsView() : p === 'health' ? clientHealth() : p === 'check' && CHECKS.some(x => x[0] === S.r.arg) ? `<p><a class="back" href="#/client/health">‹ Health check</a></p>${notes()}${VIEWS[S.r.arg]()}` : clientSummary();
  const title = needs || p === 'upload' ? 'Upload your statement' : p === 'goals' ? 'My goals' : p === 'returns' ? 'My returns' : p === 'health' ? 'Health check' : p === 'check' ? (CHECKS.find(x => x[0] === S.r.arg) || [, 'Health check'])[1] : `Hello${who ? ', ' + esc(who) : ''}`;
  return `${tabs(list, 'Client')}${page(`<div><h1>${title}</h1>${c && p !== 'upload' && p !== 'goals' ? `<p class="soft">${c.sample ? 'Sample portfolio · invented holdings in real funds' : `Statement to ${c.statement ? dayName(c.statement) : 'its latest date'}`}</p>` : ''}</div>`, inner)}`;
}
function clientSummary() { return `${VIEWS.overview(true)}${VIEWS.allocation()}`; }
function clientHealth() {
  const order = ['act', 'watch', 'ok', 'info', 'none'], list = [...CHECKS].sort((a, b) => order.indexOf(R.checks[a[0]].status) - order.indexOf(R.checks[b[0]].status));
  return `<p class="soft">Seven checks on your portfolio, in plain words. Open any of them to see the detail.</p>
  ${card('Your checks', '', list.map(([id, l]) => `<a class="find" href="#/client/check/${id}"><b class="withico">${ico(R.checks[id].status)}${l}</b><span>${WORD[R.checks[id].status]}: ${esc(R.checks[id].text)}</span><span class="go-arrow" aria-hidden="true">›</span></a>`).join(''))}
  <h2 class="section">Things to think about</h2><p class="soft">These are observations, not recommendations. The right choice depends on your goals, time horizon and tax position. Your wealth manager can go through them with you.</p>${pointCards(considerations())}`;
}
function goalsPage(manager) {
  const rec = manager ? pageClient() : record(), saved = (rec && rec.goals) || S.pendingGoals, g = S.goalDraft = S.goalDraft || structuredClone(saved || { answers: {} }), sug = suggest(g.answers);
  const where = manager ? '' : rec && D.vault.unlocked ? `<p class="soft small">Your answers are saved privately for ${esc(rec.name)}.</p>` : '<p class="soft small">Your answers stay on this computer until your wealth manager saves them with your record.</p>';
  return `${saved && saved.date ? `<div class="note"><p>Last answered on ${dayName(saved.date)}.${saved.suggested ? ` These answers point to a <b>${esc(saved.suggested.toLowerCase())}</b> risk profile.` : ''}</p></div>` : ''}
  <form id="goalsForm" class="card qs"><header><div><h2>Tell us about your goals</h2><p>About two minutes. There are no right or wrong answers.</p></div></header>
  ${GOALS.map(([k, q, opts]) => `<fieldset><legend>${esc(q)}</legend><div class="opts">${opts.map((o, i) => `<label><input type="radio" name="${k}" value="${i}" ${g.answers[k] === i ? 'checked' : ''}>${esc(o)}</label>`).join('')}</div></fieldset>`).join('')}
  <div class="inputs"><label class="field">Monthly amount you are comfortable investing (₹, optional)<input type="number" min="0" step="500" name="sip" value="${g.sip || ''}"></label></div>
  <label class="field">Anything else we should know<textarea name="note" rows="3">${esc(g.note || '')}</textarea></label>
  <p id="sug" class="soft">${sug ? `Your answers point to a <b>${sug.toLowerCase()}</b> risk profile. Your wealth manager will go through it with you.` : 'Answer every question to see the risk profile your answers point to.'}</p>
  ${where}<div><button class="btn main">Save my answers</button></div></form>`;
}
function uploadForm(mode) {
  return `${errorBox()}<form id="casForm" class="card upload"><header><div><h2>${mode === 'client' ? 'Your Consolidated Account Statement' : 'Client statement'}</h2><p>A CAMS + KFintech detailed CAS shows tax and purchase dates. A CDSL or NSDL statement shows holdings and cost.</p></div></header>
    <label class="drop" id="drop"><input type="file" id="casFile" accept="application/pdf,.pdf"><strong>${S.file ? esc(S.file.name) : 'Drop the CAS PDF here, or click to choose'}</strong><span class="soft small">PDF, as received by email</span></label>
    <div class="inputs"><label class="field">PDF password<input type="password" id="casPass" autocomplete="off"></label><button class="btn main" ${S.busy ? 'disabled' : ''}>${S.busy || 'Open statement'}</button></div>
    <p class="soft small">The statement is read on this computer only.${mode === 'manager' ? ' It is saved only if you save the review to a client, encrypted with your password.' : ''}</p></form>
  <p><button class="link" data-do="sample">Try it with a sample portfolio</button>${D.client ? ` · <button class="link" data-do="close">Close the open statement</button>` : ''}</p>`;
}
const pointCards = list => list.length ? list.map((x, i) => `<section class="card point"><header><div><p class="topic">${i + 1} · ${esc(x.topic)}</p><h2>${esc(x.title)}</h2></div></header>
  <div class="two"><div><p class="lab">What the review shows</p><ul class="plain">${x.seen.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div><div><p class="lab">Things to weigh</p><ul class="plain">${x.weigh.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div></div></section>`).join('')
  : card('Nothing stands out', '', '<p>The review found no overlap, crowding, weak funds or tax points worth discussing.</p>');

/* ---------- wealth manager view ---------- */
function managerSite() {
  if (!D.vault.unlocked) return page('', unlockPage());
  const p = S.r.page || 'clients', rec = record();
  const list = [['#/manager', 'Clients', ['clients', 'client', 'family'].includes(p)], ['#/manager/review', D.client ? `Review: ${S.family || (rec ? rec.name : D.client.investors[0].name)}` : 'Review a statement', ['review', 'new', 'report'].includes(p)], ['#/manager/models', 'Model portfolios', p === 'models'], ['#/manager/settings', 'Settings', p === 'settings']];
  const body = p === 'report' && D.client ? reportPage(rec) : p === 'family' && households()[S.r.arg] ? familyPage(S.r.arg) : p === 'review' && D.client ? reviewPage() : p === 'review' || p === 'new' ? page('<div><h1>Review a statement</h1></div>', uploadForm('manager'))
    : p === 'client' && D.clients.some(c => c.id === S.r.arg) ? clientPage(D.clients.find(c => c.id === S.r.arg))
    : p === 'models' ? page(`<div><h1>Model portfolios</h1><p class="soft">Assign a model to a client to see band checks and a rebalancing plan in their review.</p></div>`, VIEWS.models())
    : p === 'settings' ? settingsPage() : dashboard();
  return `${tabs(list, 'Wealth manager')}${body}`;
}
function unlockPage() {
  const first = !D.vault.exists;
  return `<form id="unlockForm" class="card narrow"><header><div><h2>${first ? 'Set a password for client records' : 'Unlock client records'}</h2>
    <p>${first ? 'Client records, notes and saved reviews are encrypted on this computer with this password.' : 'Enter the wealth manager password.'}</p></div></header>${errorBox()}
    <label class="field">Password<input type="password" id="vaultPass" autocomplete="${first ? 'new-password' : 'current-password'}" required></label>
    ${first ? `<label class="field">Type it again<input type="password" id="vaultPass2" autocomplete="new-password" required></label><p class="note small">There is no way to recover the records if this password is forgotten. Keep it somewhere safe.</p>` : ''}
    <div><button class="btn main" ${S.busy ? 'disabled' : ''}>${S.busy || (first ? 'Create and unlock' : 'Unlock')}</button></div></form>`;
}
function attention(c) {
  const last = c.reviews.at(-1), out = [];
  let score = 0;
  if (!last) { out.push(['act', 'No review yet']); score += 50; }
  else {
    const act = Object.values(last.checks).filter(s => s === 'act').length, watch = Object.values(last.checks).filter(s => s === 'watch').length;
    if (act) { out.push(['act', `${act} ${act === 1 ? 'check needs' : 'checks need'} review`]); score += act * 10; }
    const due = Engine.addMonths(last.date, c.reviewEvery || 6);
    if (due < TODAY) { out.push(['act', `Review overdue since ${dayName(due)}`]); score += 15 + days(due) / 30; }
    else if (days(due) > -30) { out.push(['watch', `Review due ${dayName(due)}`]); score += 5; }
    if (watch && !act) { out.push(['watch', `${watch} to keep an eye on`]); score += watch; }
  }
  const late = (c.actions || []).filter(a => !a.done && a.due && a.due < TODAY).length;
  if (late) { out.push(['act', `${late} ${late === 1 ? 'action' : 'actions'} overdue`]); score += late * 8; }
  if (!c.goals) { out.push(['watch', 'Goals not answered']); score += 3; }
  if (!out.length) out.push(['ok', 'Up to date']);
  return { out, score };
}
function dashboard() {
  const q = norm(S.search), all = D.clients.map(c => ({ c, a: attention(c), last: c.reviews.at(-1), prev: c.reviews.at(-2) })).sort((x, y) => y.a.score - x.a.score || x.c.name.localeCompare(y.c.name));
  const shown = all.filter(x => !q || norm(x.c.name).includes(q)), total = all.reduce((t, x) => t + (x.last ? x.last.total : 0), 0), need = all.filter(x => x.a.out[0][0] === 'act').length;
  const open = D.client ? `<div class="note"><p>Open statement: <b>${esc(D.client.investors.map(x => x.name).join(', '))}</b>${record() ? ` · linked to ${esc(record().name)}` : ' · not saved to a client yet'}</p><a class="btn main" href="#/manager/review">Continue the review</a></div>` : '';
  return page(`<div><h1>Clients</h1><p class="soft">Sorted by what needs attention first.</p></div><div class="pick"><a class="btn main" href="#/manager/new">Review a new statement</a></div>`,
    `${open}<div class="figs tiles"><div><span>Clients</span><strong>${all.length}</strong></div><div><span>Value at last reviews</span><strong>${inr(total)}</strong></div><div><span>Need attention</span><strong>${need}</strong></div><div><span>Reviews due in 30 days</span><strong>${comingUp().filter(x => x.kind === 'review').length}</strong></div></div>
    ${comingUpCard()}
    ${card('All clients', '', `<div class="inputs"><label class="field">Find a client<input type="text" id="search" value="${esc(S.search)}" placeholder="Name" autocomplete="off"></label>
      <form id="addClient" class="inputs"><label class="field">Add a client<input type="text" name="name" placeholder="Full name" required></label><button class="btn">Add</button></form></div>
      ${shown.length ? `<div class="scroll"><table class="clients"><thead><tr><th>Client</th><th>Last review</th><th class="num">Value</th><th class="num">Change</th><th>Model</th><th>Attention</th></tr></thead><tbody>${shown.map(({ c, a, last, prev }) => `<tr data-go="#/manager/client/${c.id}" tabindex="0"><td><a href="#/manager/client/${c.id}"><b>${esc(c.name)}</b></a>${c.household ? `<small><a href="#/manager/family/${encodeURIComponent(c.household)}">${esc(c.household)}</a></small>` : ''}${c.email || c.phone ? `<small>${esc([c.email, c.phone].filter(Boolean).join(' · '))}</small>` : ''}</td>
        <td>${last ? `${dayName(last.date)}<small>${ago(last.date)}</small>` : '<span class="soft">–</span>'}</td><td class="num">${last ? inr(last.total) : '–'}</td><td class="num">${last && prev ? `${last.total >= prev.total ? '+' : '−'}${pc(Math.abs((last.total / prev.total - 1) * 100))}` : '–'}</td>
        <td>${esc(c.profile || '–')}</td><td><div class="chips">${a.out.map(([s, t]) => st(s, t)).join('')}</div></td></tr>`).join('')}</tbody></table></div>` : `<p class="soft">${all.length ? 'No client matches that name.' : 'No clients yet. Add one, or review a statement and save it to a new client.'}</p>`}`)}`, true);
}
function clientPage(c) {
  const t = S.r.sub || 'summary', base = `#/manager/client/${c.id}`, g = c.goals, last = c.reviews.at(-1), prev = c.reviews.at(-2);
  const open = (c.actions || []).filter(a => !a.done).length;
  const list = [[base, 'Summary', t === 'summary'], [base + '/actions', `Actions${open ? ` (${open})` : ''}`, t === 'actions'], [base + '/goals', 'Goals and risk', t === 'goals'], [base + '/notes', `Notes${c.notes.length ? ` (${c.notes.length})` : ''}`, t === 'notes'], [base + '/details', 'Details', t === 'details']];
  const profileSel = `<label>Model portfolio<select data-profile="${c.id}"><option value="">No model</option>${D.config.profiles.map(p => `<option ${c.profile === p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`;
  let inner;
  if (t === 'goals') inner = g ? `${card('Risk profile', '', `<div class="figs"><div><span>Answers point to</span><strong>${esc(g.suggested || 'Incomplete')}</strong></div><div><span>Model assigned</span><strong>${esc(c.profile || 'None')}</strong></div></div>
      ${g.suggested && D.config.profiles.some(p => p.name === g.suggested) && c.profile !== g.suggested ? `<p><button class="btn" data-do="useSuggested">Assign the ${esc(g.suggested)} model</button></p>` : ''}<p class="soft small">Answered on ${dayName(g.date)}.</p>`)}
      ${card('Answers', '', `<table><tbody>${GOALS.map(([k, q, o]) => `<tr><td>${esc(q)}</td><td><b>${g.answers[k] === undefined ? '–' : esc(o[g.answers[k]])}</b></td></tr>`).join('')}<tr><td>Monthly amount comfortable investing</td><td><b>${g.sip ? inr(g.sip) : '–'}</b></td></tr><tr><td>Anything else</td><td>${esc(g.note || '–')}</td></tr></tbody></table>`)}
      <p><a class="btn" href="#/manager/client/${c.id}/answer">Update the answers with the client</a></p>`
    : `<p class="soft">${esc(c.name)} has not answered the goals questions yet.</p><p><a class="btn main" href="#/manager/client/${c.id}/answer">Fill them in together</a> <button class="btn" data-do="clientGoals">Open in client view</button></p>`;
  else if (t === 'answer') inner = goalsPage(true);
  else if (t === 'actions') inner = actionsPage(c);
  else if (t === 'notes') inner = `<form id="noteForm" class="card"><label class="field">Add a private note<textarea name="text" rows="3" required placeholder="Only visible in the wealth manager view"></textarea></label><div><button class="btn main">Save note</button></div></form>
      ${c.notes.length ? [...c.notes].reverse().map((n, i) => `<section class="card notecard"><header><div><p class="topic">${dayName(n.date)}</p></div><button class="link small" data-delnote="${c.notes.length - 1 - i}">Delete</button></header><p>${esc(n.text).replace(/\n/g, '<br>')}</p></section>`).join('') : '<p class="soft">No notes yet.</p>'}`;
  else if (t === 'details') inner = `<form id="clientForm" class="card"><div class="inputs"><label class="field">Name<input type="text" name="name" value="${esc(c.name)}" required></label><label class="field">Email<input type="text" name="email" value="${esc(c.email || '')}"></label><label class="field">Phone<input type="text" name="phone" value="${esc(c.phone || '')}"></label>
      <label class="field">Household<input type="text" name="household" value="${esc(c.household || '')}" placeholder="For example, Sharma family" list="households"></label><datalist id="households">${Object.keys(households()).map(h => `<option value="${esc(h)}">`).join('')}</datalist>
      <label class="field">Review every<select name="reviewEvery">${[3, 6, 12].map(m => `<option value="${m}" ${(c.reviewEvery || 6) === m ? 'selected' : ''}>${m} months</option>`).join('')}</select></label></div>
      <p class="soft small">The name is matched against the investor name on a statement, to link new statements to this client. Clients with the same household are shown together and can be reviewed as one portfolio.</p><div><button class="btn main">Save details</button></div></form>
      ${card('Delete this client', 'Removes the record, notes and every saved review. This cannot be undone.', `<div><button class="btn danger" data-do="deleteClient">Delete ${esc(c.name)}</button></div>`)}`;
  else {
    const changed = last && prev ? CHECKS.filter(([id]) => last.checks[id] !== prev.checks[id]) : [];
    inner = `${last ? card(`Latest review: ${dayName(last.date)}`, last.statement ? `Statement to ${dayName(last.statement)}${last.profile ? ` · ${esc(last.profile)} model` : ''}` : '', `<div class="figs"><div><span>Value</span><strong>${inr(last.total)}</strong></div><div><span>Invested</span><strong>${inr(last.cost)}</strong></div><div><span>Funds</span><strong>${last.funds}</strong></div>${prev ? `<div><span>Since ${dayName(prev.date)}</span><strong>${last.total >= prev.total ? '+' : '−'}${inr(Math.abs(last.total - prev.total)).replace('−', '')}</strong></div>` : ''}</div>
        <div class="chips">${CHECKS.map(([id, l]) => `<span ${tip(WORD[last.checks[id]])}>${st(last.checks[id], l)}</span>`).join('')}</div>
        ${prev ? `<p class="lab">Compared with the review before</p>${changed.length ? `<ul class="plain">${changed.map(([id, l]) => `<li>${l}: ${WORD[prev.checks[id]]} → <b>${WORD[last.checks[id]]}</b></li>`).join('')}</ul>` : '<p class="soft">No check changed its rating.</p>'}` : ''}`,
      `<button class="btn main" data-open="${last.id}">Open this review</button>`) : `<p class="soft">No saved reviews yet.</p>`}
      <p><button class="btn ${last ? '' : 'main'}" data-do="newForClient">Review a new statement for ${esc(c.name)}</button></p>
      ${c.reviews.length > 1 ? card('All reviews', '', `<div class="scroll"><table><thead><tr><th>Date</th><th class="num">Value</th><th class="num">Invested</th><th>Checks needing review</th><th></th></tr></thead><tbody>${[...c.reviews].reverse().map(r => `<tr><td>${dayName(r.date)}<small>${esc(r.profile || 'No model')}</small></td><td class="num">${inr(r.total)}</td><td class="num">${inr(r.cost)}</td><td>${CHECKS.filter(([id]) => r.checks[id] === 'act').map(x => x[1]).join(', ') || '<span class="soft">None</span>'}</td><td><button class="link" data-open="${r.id}">Open</button> · <button class="link" data-delreview="${r.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>`) : ''}`;
  }
  const next = last ? Engine.addMonths(last.date, c.reviewEvery || 6) : null;
  return `${page(`<div><p class="soft"><a class="back" href="#/manager">‹ Clients</a>${c.household ? ` · <a href="#/manager/family/${encodeURIComponent(c.household)}">${esc(c.household)}</a>` : ''}</p><h1>${esc(c.name)}</h1>${next ? `<p class="soft">Next review ${next < TODAY ? '<b>overdue</b> since' : 'due'} ${dayName(next)}</p>` : ''}</div><div class="pick">${profileSel}</div>`, `<div class="subtabs">${tabs(list, 'Client record')}</div>${inner}`)}`;
}
function reviewPage() {
  const c = D.client, rec = record(), v = REVIEW_TABS.some(x => x[0] === S.r.arg) || (S.r.arg === 'plan' && R.plan) ? S.r.arg : 'overview';
  const list = [...REVIEW_TABS.map(([id, l]) => [`#/manager/review/${id}`, l, v === id, R.checks[id] ? R.checks[id].status : null]), ...(R.plan ? [['#/manager/review/plan', 'Rebalancing', v === 'plan']] : [])];
  const others = D.clients.filter(x => x.id !== S.cur);
  const link = `<label>Client<select data-link><option value="">${rec ? esc(rec.name) : 'Not saved to a client'}</option>${rec ? '<option value="none">Unlink</option>' : ''}${others.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}<option value="new">New client: ${esc(c.investors[0].name)}</option></select></label>`;
  const head = `<div><p class="soft">${c.sample ? 'Sample portfolio · invented holdings in real funds' : `${esc(c.investors.map(x => x.name).join(', '))}${c.statement ? ` · statement to ${dayName(c.statement)}` : ''}`}</p><h1>${S.family ? esc(S.family) : rec ? esc(rec.name) : esc(c.investors[0].name)}</h1></div>
    <div class="pick">${S.family ? '' : link}<label>Model portfolio<select data-profile="${rec ? rec.id : ''}"><option value="">No model</option>${D.config.profiles.map(p => `<option ${R.profile && R.profile.name === p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    ${c.investors.length > 1 ? `<label>Investor<select data-in="investor"><option value="">Everyone</option>${c.investors.map((p, i) => `<option value="${i}" ${S.investor === i ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
    ${S.family ? '' : `<button class="btn main" data-do="saveReview">${rec ? 'Save review' : 'Save to a client'}</button>`}<a class="btn" href="#/manager/report">Client report</a><button class="btn" data-do="close">Close</button></div>`;
  const quick = rec && ['consider', 'plan', 'overview'].includes(v) ? `<form id="quickAction" class="quick"><label class="field">Agreed with the client<input type="text" name="text" required placeholder="For example, move the Small Cap SIP to the Flexi Cap fund"></label><label class="field">By<input type="date" name="due"></label><button class="btn">Add to actions</button></form>` : '';
  const fam = S.family ? `<div class="note"><p>Household review of ${c.investors.length} people, from their latest saved reviews. It is not saved; save each person's statement on its own. Use the Investor box to see one person.</p></div>` : '';
  return `${page(head, `<div class="subtabs">${tabs(list, 'Review')}</div>${fam}${notes()}${VIEWS[v]()}${quick}`)}`;
}
function settingsPage() {
  const s = D.site, held = Object.keys(D.stocks.funds || D.stocks).length;
  return page('<div><h1>Settings</h1></div>', `<form id="siteForm" class="card"><header><div><h2>Firm details</h2><p>Shown on the home page and at the foot of every page.</p></div></header>
    <div class="inputs"><label class="field">Firm name<input type="text" name="firm" value="${esc(s.firm)}"></label><label class="field">ARN<input type="text" name="arn" value="${esc(s.arn)}"></label><label class="field">Email<input type="text" name="email" value="${esc(s.email)}"></label><label class="field">Phone<input type="text" name="phone" value="${esc(s.phone)}"></label></div>
    <label class="field">Tagline<input type="text" name="tagline" value="${esc(s.tagline)}"></label><div><button class="btn main">Save details</button></div></form>
  ${card('Stock lists', `${held} fund portfolios are stored for the overlap check. Lists for ${D.autoAmcs.length} fund houses download automatically from a review's Stock overlap tab.`, '<div><button class="btn" data-do="importStocks">Import portfolio files</button></div>')}
  ${card('Client records', `${D.clients.length} ${D.clients.length === 1 ? 'client' : 'clients'}, encrypted on this computer.`, '<div><button class="btn" data-do="lock">Lock now</button></div><p class="soft small">Locking also closes any open statement. Records unlock again with the password.</p>')}`);
}

/* ---------- actions and events ---------- */
function update(top) { compute(); draw(top); }
function matchClient() {
  if (!D.clients) return;
  const names = D.client.investors.map(p => norm(p.name)), hit = D.clients.find(c => names.includes(norm(c.name)));
  if (hit) S.cur = hit.id;
}
async function open(load) {
  S.error = ''; S.busy = 'Reading…'; draw();
  try {
    D.client = await load(); const keep = S.cur;
    Object.assign(S, { investor: null, locks: new Set(), overrides: {}, picks: {}, pair: null, otherLT: 0, otherST: 0, file: null, problems: '', cur: null, tempProfile: null, family: null });
    if (S.linkTo) { S.cur = S.linkTo; S.linkTo = null; } else if (S.role === 'client' && keep) S.cur = keep; else matchClient();
    S.busy = ''; go(S.role === 'client' ? '#/client' : '#/manager/review');
  } catch (e) { S.error = e.message; S.busy = ''; draw(); }
}
async function saveClient(c, quiet) {
  const saved = await api('/api/clients/save', { client: c });
  D.clients = [...D.clients.filter(x => x.id !== saved.id), saved];
  if (!quiet) toast('Saved');
  return saved;
}
async function locked(e) { if (e.message === 'Locked') { D.vault.unlocked = false; D.clients = null; go('#/manager'); return true; } toast(e.message); return false; }
const blankClient = name => ({ name, email: '', phone: '', profile: '', goals: S.pendingGoals || null, notes: [] });
const base64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(f); });

const DO = {
  sample: () => open(() => api('/api/sample', {})),
  async close() { await api('/api/close', {}); D.client = null; S.cur = null; S.family = null; S.draft = null; go(S.role === 'client' ? '#/client/upload' : '#/manager'); },
  importStocks: () => $('#stockFile').click(),
  async fetchStocks() {
    S.busy = 'stocks'; S.problems = ''; S.jobText = 'Starting…'; draw();
    try {
      await api('/api/stocks/fetch', { codes: R.funds.map(f => f.peer).filter(Boolean) });
      for (;;) {
        await new Promise(r => setTimeout(r, 700));
        const j = await api('/api/status'); S.jobText = j.message;
        if (!j.running) { S.problems = Object.values(j.problems).join('. '); break; }
        if (S.r.arg === 'overlap') draw();
      }
      D.stocks = await api('/api/stocks');
    } catch (e) { S.problems = e.message; }
    S.busy = ''; update();
  },
  async fetchHistory() {
    S.busy = 'history'; S.histError = ''; S.jobText = 'Starting…'; draw();
    try {
      await api('/api/history/fetch', {});
      for (;;) {
        await new Promise(r => setTimeout(r, 1000));
        const j = await api('/api/status'); S.jobText = `Downloading: ${j.message}`;
        if (!j.running) { S.histError = Object.values(j.problems).join('. '); break; }
        if (S.r.arg === 'backtest') draw();
      }
      useHistory((await api('/api/history')).history);
    } catch (e) { S.histError = e.message; }
    S.busy = ''; draw();
  },
  addProfile() { S.draft.profiles.push({ name: 'New model', targets: {} }); draw(); },
  discard() { S.draft = null; S.error = ''; draw(); },
  async saveModels() {
    S.draft.confirmed = $('#confirm').checked;
    try { D.config = await api('/api/config', S.draft); S.draft = null; S.error = ''; update(true); toast('Models saved'); }
    catch (e) { S.error = e.message; draw(true); }
  },
  async lock() { await api('/api/vault/lock', {}); Object.assign(D, { client: null, clients: null }); D.vault.unlocked = false; S.cur = null; go('#/manager'); },
  async saveReview() {
    try {
      if (!record()) { S.cur = (await saveClient(blankClient(D.client.investors[0].name), true)).id; }
      const inv = S.investor; S.investor = null; compute();
      const summary = { date: TODAY, statement: D.client.statement || '', total: R.total, cost: R.cost, funds: R.funds.length, profile: R.profile ? R.profile.name : '', checks: Object.fromEntries(CHECKS.map(([id]) => [id, R.checks[id].status])), investors: D.client.investors.map(p => p.name) };
      S.investor = inv;
      const saved = await api('/api/reviews/save', { clientId: S.cur, summary });
      D.clients = [...D.clients.filter(x => x.id !== saved.id), saved]; update(); toast(`Review saved for ${saved.name}`);
    } catch (e) { locked(e); }
  },
  print: () => window.print(),
  async familyReview() {
    const members = households()[S.r.arg], ids = members.map(c => c.reviews.at(-1)).filter(Boolean).map(r => r.id);
    try { D.client = await api('/api/reviews/combine', { ids }); Object.assign(S, { investor: null, locks: new Set(), overrides: {}, picks: {}, pair: null, cur: null, family: S.r.arg }); go('#/manager/review'); }
    catch (e) { locked(e); }
  },
  async useSuggested() { const c = pageClient(); c.profile = c.goals.suggested; await saveClient(c); update(); },
  clientGoals() {
    const c = pageClient();
    if (D.client && S.cur && S.cur !== c.id && !confirm(`The open statement is linked to ${record().name}. Link it to ${c.name} instead?`)) return;
    S.cur = c.id; S.goalDraft = null; go('#/client/goals');
  },
  newForClient() { S.linkTo = pageClient().id; go('#/manager/new'); },
  async deleteClient() {
    const c = pageClient(); if (!confirm(`Delete ${c.name}, their notes and all saved reviews? This cannot be undone.`)) return;
    await api('/api/clients/delete', { id: c.id }); D.clients = D.clients.filter(x => x.id !== c.id); S.cur = null; go('#/manager'); toast(`${c.name} deleted`);
  }
};
async function openReview(id) {
  try { D.client = await api('/api/reviews/open', { id }); Object.assign(S, { family: null, investor: null, locks: new Set(), overrides: {}, picks: {}, pair: null }); go('#/manager/review'); }
  catch (e) { locked(e); }
}
const SUBMIT = {
  casForm() { const pass = $('#casPass').value; if (!S.file) { S.error = 'Choose the CAS PDF first.'; return draw(); } open(async () => api('/api/cas', { pdf: await base64(S.file), password: pass })); },
  async unlockForm() {
    const p = $('#vaultPass').value, p2 = $('#vaultPass2');
    if (p2 && p !== p2.value) { S.error = 'The two passwords do not match.'; return draw(); }
    S.busy = 'Unlocking…'; S.error = ''; draw();
    try { await api('/api/vault/unlock', { password: p }); D.vault = { exists: true, unlocked: true }; D.clients = (await api('/api/clients')).clients; if (D.client) matchClient(); }
    catch (e) { S.error = e.message; }
    S.busy = ''; update(true);
  },
  async goalsForm(f) {
    const answers = {}; for (const [k] of GOALS) { const v = f.querySelector(`[name="${k}"]:checked`); if (v) answers[k] = +v.value; }
    const g = { answers, sip: +f.sip.value || 0, note: f.note.value.trim(), date: TODAY, suggested: suggest(answers) };
    S.goalDraft = null; const rec = S.role === 'manager' ? pageClient() : record();
    if (rec && D.vault.unlocked) { try { rec.goals = g; await saveClient(rec, true); } catch (e) { return locked(e); } }
    else S.pendingGoals = g;
    toast(S.role === 'client' ? 'Thank you. Your answers are saved.' : 'Answers saved');
    S.role === 'manager' ? go(`#/manager/client/${rec.id}/goals`) : draw(true);
  },
  async noteForm(f) { const c = pageClient(); c.notes = [...c.notes, { date: TODAY, text: f.text.value.trim() }]; try { await saveClient(c); draw(); } catch (e) { locked(e); } },
  async actionForm(f) { const c = pageClient(); c.actions = [...(c.actions || []), { text: f.text.value.trim(), due: f.due.value || null, created: TODAY, done: null }]; try { await saveClient(c, true); draw(); toast('Action added'); } catch (e) { locked(e); } },
  async quickAction(f) { return SUBMIT.actionForm(f); },
  async clientForm(f) { const c = pageClient(); Object.assign(c, { name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim(), household: f.household.value.trim(), reviewEvery: +f.reviewEvery.value }); try { await saveClient(c); draw(); } catch (e) { locked(e); } },
  async addClient(f) { try { const c = await saveClient(blankClient(f.name.value.trim()), true); S.pendingGoals = null; go(`#/manager/client/${c.id}`); } catch (e) { locked(e); } },
  async siteForm(f) { D.site = await api('/api/site', Object.fromEntries(['firm', 'tagline', 'arn', 'email', 'phone'].map(k => [k, f[k].value]))); draw(); toast('Firm details saved'); }
};

document.addEventListener('click', e => {
  const t = e.target.closest('[data-view],[data-do],[data-set],[data-pair],[data-delp],[data-open],[data-delnote],[data-delreview],[data-btpick],[data-delaction],tr[data-go]'); if (!t) return;
  const d = t.dataset;
  if (d.view) go(S.role === 'client' ? (d.view === 'overview' ? '#/client' : `#/client/check/${d.view}`) : d.view === 'models' ? '#/manager/models' : `#/manager/review/${d.view}`);
  else if (d.do) DO[d.do]();
  else if (d.go && !e.target.closest('a')) go(d.go);
  else if (d.btpick) { S.btFund = d.btpick; draw(true); }
  else if (d.delaction) { e.preventDefault(); const c = pageClient(); c.actions = c.actions.filter((_, i) => i !== +d.delaction); saveClient(c, true).then(() => draw(), locked); }
  else if (d.open) openReview(d.open);
  else if (d.delnote) { const c = pageClient(); c.notes = c.notes.filter((_, i) => i !== +d.delnote); saveClient(c, true).then(() => draw(), locked); }
  else if (d.delreview) { if (!confirm('Delete this saved review?')) return; api('/api/reviews/delete', { clientId: S.cur, id: d.delreview }).then(c => { D.clients = [...D.clients.filter(x => x.id !== c.id), c]; draw(); }, locked); }
  else if (d.pair) { S.pair = d.pair; draw(); }
  else if (d.delp) { S.draft.profiles.splice(+d.delp, 1); draw(); }
  else if (d.set) { S[d.set] = d.set === 'mode' ? d.val : +d.val; update(); }
});
document.addEventListener('keydown', e => { const t = e.target; if (e.key === 'Enter' && t.matches('tr[data-go]')) go(t.dataset.go); });
document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.btfund !== undefined) { S.btFund = t.value; draw(); }
  else if (d.in) { S[d.in] = d.in === 'investor' ? (t.value === '' ? null : +t.value) : Math.max(0, +t.value || 0); update(); }
  else if (d.profile !== undefined) {
    const rec = (D.clients || []).find(c => c.id === d.profile);
    if (rec) { rec.profile = t.value; try { await saveClient(rec, true); } catch (err) { return locked(err); } } else S.tempProfile = t.value;
    update();
  } else if (d.link !== undefined) {
    if (t.value === 'new') { try { S.cur = (await saveClient(blankClient(D.client.investors[0].name), true)).id; S.pendingGoals = null; } catch (err) { return locked(err); } }
    else if (t.value === 'none') S.cur = null; else if (t.value) S.cur = t.value;
    sessionStorage.setItem('cur', JSON.stringify(S.cur)); update();
  }
  else if (d.done !== undefined) { const c = pageClient(); c.actions[+d.done].done = t.checked ? TODAY : null; try { await saveClient(c, true); draw(); } catch (err) { locked(err); } }
  else if (d.lock) { t.checked && !S.locks.has(+d.lock) ? S.locks.add(+d.lock) : S.locks.delete(+d.lock); update(); }
  else if (d.pick) S.picks[d.pick] = t.value;
  else if (d.override !== undefined) { S.overrides[d.override] = t.value; update(); }
  else if (d.addcat !== undefined && t.value) { S['show_' + t.value] = true; draw(); }
  else if (d.as) { t.value ? S.draft.countAs[d.as] = t.value : delete S.draft.countAs[d.as]; }
  else if (d.sat) { const s = new Set(S.draft.satellite); t.checked ? s.add(d.sat) : s.delete(d.sat); S.draft.satellite = [...s]; }
  else if (t.id === 'confirm') S.draft.confirmed = t.checked;
  else if (t.id === 'casFile') { S.file = t.files[0] || null; const p = $('#casPass').value; draw(); $('#casPass').value = p; $('#casPass').focus(); }
  else if (t.closest('#goalsForm') && t.type === 'radio') {
    S.goalDraft.answers[t.name] = +t.value; const s = suggest(S.goalDraft.answers);
    if (s) $('#sug').innerHTML = `Your answers point to a <b>${s.toLowerCase()}</b> risk profile. Your wealth manager will go through it with you.`;
  }
  else if (t.id === 'stockFile') {
    const names = [];
    for (const f of t.files) try { names.push(...(await api('/api/stocks/import', f, { 'X-File-Name': encodeURIComponent(f.name) })).found); } catch (err) { toast(`${f.name}: ${err.message}`); }
    t.value = '';
    if (names.length) { D.stocks = await api('/api/stocks'); update(); toast(`Stock lists loaded for ${names.length} ${names.length === 1 ? 'fund' : 'funds'}`); }
  }
});
document.addEventListener('input', e => {
  const t = e.target, d = t.dataset;
  if (t.id === 'stress') { S.stress = +t.value; $('#stressPct').textContent = S.stress + '%'; $('#stressOut').innerHTML = stressOut(); }
  else if (t.id === 'search') { S.search = t.value; draw(); const s = $('#search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  else if (t.closest('#goalsForm') && S.goalDraft && t.name === 'sip') S.goalDraft.sip = +t.value || 0;
  else if (t.closest('#goalsForm') && S.goalDraft && t.name === 'note') S.goalDraft.note = t.value;
  else if (d.pname) S.draft.profiles[+d.pname].name = t.value;
  else if (d.p) {
    const p = S.draft.profiles[+d.p]; +t.value ? p.targets[d.cat] = +t.value : delete p.targets[d.cat];
    const sum = Object.values(p.targets).reduce((a, b) => a + b, 0), cell = $(`[data-total="${d.p}"]`);
    cell.textContent = `${+sum.toFixed(2)}%`; cell.classList.toggle('bad', Math.abs(sum - 100) > .01); S['show_' + d.cat] = true;
  } else if (d.band) d.band === 'overlap' ? S.draft.overlapLimit = +t.value : S.draft.bands[d.band] = +t.value;
});
document.addEventListener('submit', e => { e.preventDefault(); const f = e.target; if (SUBMIT[f.id]) SUBMIT[f.id](f); });
for (const [ev, on] of [['dragover', true], ['dragleave', false], ['drop', false]]) document.addEventListener(ev, e => {
  e.preventDefault(); const z = $('#drop'); if (!z) return; z.classList.toggle('over', on);
  if (ev === 'drop' && e.dataTransfer.files[0]) { S.file = e.dataTransfer.files[0]; draw(); $('#casPass').focus(); }
});
document.addEventListener('pointermove', e => {
  const t = e.target.closest?.('[data-tip]'), el = $('#tip');
  if (!plotTip(e, el)) { if (!t) { el.hidden = true; return; } el.textContent = t.dataset.tip; }
  el.hidden = false;
  const r = el.getBoundingClientRect();
  el.style.left = Math.min(e.clientX + 14, innerWidth - r.width - 8) + 'px';
  el.style.top = (e.clientY + 18 + r.height > innerHeight ? e.clientY - r.height - 12 : e.clientY + 18) + 'px';
});
addEventListener('hashchange', route);

(async () => {
  $('#app').innerHTML = '<div class="start"><p class="soft">Loading fund data…</p></div>';
  try {
    D = await api('/api/state');
    const t2 = {};
    for (const [t, cs] of Object.entries(D.dataset.categories)) for (const c of cs) t2[c] = t;
    types = { ...t2, ...EXTRA };
    stats = Engine.peerStats(D.dataset.funds, Calc);
    if (D.vault.unlocked) D.clients = (await api('/api/clients')).clients;
    route();
  } catch (e) { $('#app').innerHTML = `<div class="start"><h1>Portfolio Review could not start</h1><p class="error">${esc(e.message)}</p></div>`; }
})();
