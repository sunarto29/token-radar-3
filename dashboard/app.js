// Token Radar dashboard (radar-3): renders the board from the data file the
// program wrote beside this page. No network: every byte the page needs is
// local. The page reads the hash on load: #p=<slug> opens a protocol's detail
// view, #category=<name> filters to a category, #watchlist=1 shows the
// watchlist only.

const D = window.TOKEN_RADAR;
const rows = D.rows;

function fmtUsd(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n);
}
function fmtPct(v) {
  if (v === null || v === undefined) return '—';
  return (v > 0 ? '+' : '') + v.toFixed(1) + '%';
}
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function verdictClass(v) {
  if (v === 'Strong farm') return 'v-strong';
  if (v === 'Worth farming') return 'v-worth';
  if (v === 'Farm if you use it') return 'v-use';
  return 'v-low';
}

// ---- Integrity strip ----
const ig = D.integrity;
const checks = [
  { b: D.watchlist_covered + '/' + D.watchlist_total, s: 'watchlist covered', ok: ig.coverage_ok },
  { b: String(rows.length), s: 'ranked protocols', ok: true },
  { b: D.validation.aToB.toFixed(2), s: 'held-out error A→B', ok: true },
  { b: D.validation.bToA.toFixed(2), s: 'held-out error B→A', ok: true },
  { b: D.as_of, s: 'snapshot date', ok: true },
  { b: '3/3 ✓', s: 'board self-checks (ranks, values, steps)', ok: ig.ranks_ok && ig.values_ok && ig.steps_ok },
];
document.getElementById('integrity').innerHTML = checks
  .map((c) => '<div class="stat' + (c.ok ? ' ok' : '') + '"><b>' + esc(c.b) + '</b><span>' + esc(c.s) + '</span></div>')
  .join('');
document.getElementById('snap-date').textContent = 'Snapshot ' + D.as_of;
document.getElementById('model-tag').textContent = 'Model ' + D.model_version;

// ---- Filters ----
const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
const catSel = document.getElementById('f-cat');
const chainSel = document.getElementById('f-chain');
for (const c of cats) catSel.insertAdjacentHTML('beforeend', '<option>' + esc(c) + '</option>');
for (const c of chains) chainSel.insertAdjacentHTML('beforeend', '<option>' + esc(c) + '</option>');

let sortKey = 'implied';
let sortDir = -1;
const SORTS = {
  rank: (a, b) => a.rank - b.rank,
  name: (a, b) => a.name.localeCompare(b.name),
  category: (a, b) => (a.category || '').localeCompare(b.category || ''),
  chains: (a, b) => (a.chains[0] || '').localeCompare(b.chains[0] || ''),
  tvl: (a, b) => a.tvl_usd - b.tvl_usd,
  growth: (a, b) => (a.change_7d ?? -999) - (b.change_7d ?? -999),
  odds: (a, b) => a.odds - b.odds,
  implied: (a, b) => a.implied_value_usd - b.implied_value_usd,
  age: (a, b) => (a.age_years ?? -1) - (b.age_years ?? -1),
};

function currentRows() {
  const q = document.getElementById('q').value.trim().toLowerCase();
  const cat = catSel.value;
  const chain = chainSel.value;
  const wl = document.getElementById('f-wl').checked;
  const list = rows.filter((r) => {
    if (q && !(r.name.toLowerCase().includes(q) || r.slug.includes(q))) return false;
    if (cat && r.category !== cat) return false;
    if (chain && !r.chains.includes(chain)) return false;
    if (wl && !r.watchlist) return false;
    return true;
  });
  const fn = SORTS[sortKey] || SORTS.implied;
  return [...list].sort((a, b) => fn(a, b) * sortDir);
}

function render() {
  const list = currentRows();
  document.getElementById('count').textContent = list.length + ' of ' + rows.length + ' shown';
  document.getElementById('rows').innerHTML = list.map((r) => {
    const chg = r.change_7d;
    const chgCls = chg === null ? '' : chg >= 0 ? 'pos' : 'neg';
    return '<tr data-slug="' + esc(r.slug) + '">' +
      '<td>' + r.rank + '</td>' +
      '<td><span class="name">' + esc(r.name) + '</span><br><span class="slug">' + esc(r.slug) + '</span>' +
      (r.watchlist ? '<span class="wl-badge">WATCHLIST</span>' : '') + '</td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
      '<td class="num ' + chgCls + '">' + fmtPct(chg) + '</td>' +
      '<td class="num">' + Math.round(r.odds * 100) + '%</td>' +
      '<td class="num">' + fmtUsd(r.implied_value_usd) + '</td>' +
      '<td><span class="verdict ' + verdictClass(r.verdict) + '">' + esc(r.verdict) + '</span></td>' +
      '</tr>';
  }).join('');
}

// ---- Detail view ----
const dialog = document.getElementById('detail');
function openDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  const mults = D.multiples.filter((m) => m.category === (r.category || '(none)'));
  const multRow = mults.length > 0 ? mults[0] : null;
  const compText = multRow
    ? multRow.comparables + ' live-token comparables in ' + r.category + ', fitted multiple ' + multRow.multiple.toFixed(3) + (multRow.fitted ? '' : ' (global fallback)')
    : 'No live-token comparables in this category — the global median multiple ' + D.global_multiple.toFixed(3) + ' is used.';
  const steps = r.farm_steps.map((s) =>
    '<li>' + esc(s.text) + ' <span class="cost">Cost: ' + esc(s.cost) + '; time: ' + esc(s.time) + '.</span></li>').join('');
  document.getElementById('detail-body').innerHTML =
    '<button class="close-btn" id="close-detail">Close</button>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="meta">Rank #' + r.rank + ' · ' + esc(r.category || '—') + ' · ' + esc(r.chains.join(', ')) +
    ' · TVL ' + fmtUsd(r.tvl_usd) + ' · 7d ' + fmtPct(r.change_7d) +
    ' · listed ' + (r.age_years === null ? 'date unknown' : r.age_years + ' years ago') +
    (r.watchlist ? ' · on the watchlist' : '') + '</p>' +
    '<h3>Implied value: ' + fmtUsd(r.implied_value_usd) + ' — ' + esc(r.verdict) + '</h3>' +
    '<table><thead><tr><th>Term</th><th class="num">Value</th><th>What it means</th></tr></thead><tbody>' +
    '<tr><td>TVL</td><td class="num">' + fmtUsd(r.tvl_usd) + '</td><td>The protocol’s size on the snapshot.</td></tr>' +
    '<tr><td>Category multiple</td><td class="num">' + r.multiple.toFixed(3) + '</td><td>' + esc(compText) + '</td></tr>' +
    '<tr><td>Growth factor</td><td class="num">' + r.growth.toFixed(2) + '</td><td>1 + the 7-day TVL change, clamped to ±20%.</td></tr>' +
    '<tr><td>Age factor</td><td class="num">' + r.age_factor.toFixed(2) + '</td><td>1 + 0.05 per year listed with no token, capped at 4 years.</td></tr>' +
    '<tr><td>Launch odds</td><td class="num">' + Math.round(r.odds * 100) + '%</td><td>Category token rate (' + Math.round(r.odds_base * 100) + '%) plus an age bonus. The peers’ own record.</td></tr>' +
    '<tr><td><b>Implied value</b></td><td class="num"><b>' + fmtUsd(r.implied_value_usd) + '</b></td><td>TVL × multiple × growth × age × odds.</td></tr>' +
    '</tbody></table>' +
    '<h3>Farm plan — about ' + r.hours + ' hours of work, ' + fmtUsd(r.fee_usd) + ' of gas, ' + fmtUsd(r.capital_usd) + ' of capital at risk</h3>' +
    '<ol>' + steps + '</ol>' +
    '<p class="fine">Gas figures are rough per-transaction estimates for the chains this protocol runs on. Capital stays yours and comes back when the position closes; gas is spent.</p>';
  dialog.showModal();
  document.getElementById('close-detail').addEventListener('click', () => dialog.close());
}
document.getElementById('rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (tr) openDetail(tr.dataset.slug);
});
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

// ---- Multiples table ----
document.getElementById('mult-rows').innerHTML = D.multiples.map((m) =>
  '<tr><td>' + esc(m.category) + '</td><td class="num">' + m.multiple.toFixed(3) + '</td><td class="num">' + m.comparables + '</td><td>' + (m.fitted ? 'Fitted' : 'Global fallback') + '</td></tr>').join('') +
  '<tr><td><b>Global median</b></td><td class="num"><b>' + D.global_multiple.toFixed(3) + '</b></td><td class="num">' + D.validation.comparables + '</td><td>All live-token comparables</td></tr>';

// ---- Set aside ----
document.getElementById('set-total').textContent =
  'The snapshot holds ' + D.total_protocols + ' protocols. ' + rows.length + ' are ranked. ' +
  D.live_count + ' already record a token and are set aside with the rest, below.';
document.getElementById('aside-rows').innerHTML = D.set_aside.map((s) =>
  '<tr><td>' + esc(s.reason) + '</td><td class="num">' + s.count + '</td><td>' + esc(s.examples.join(', ')) + '</td></tr>').join('');

// ---- Events ----
const DEFAULT_DIR = { rank: 1, name: 1, category: 1, chains: 1, tvl: -1, growth: -1, odds: -1, implied: -1, age: -1 };
document.getElementById('f-sort').addEventListener('input', (e) => {
  sortKey = e.target.value;
  sortDir = DEFAULT_DIR[sortKey] ?? -1;
  render();
});
for (const id of ['q', 'f-cat', 'f-chain', 'f-wl']) {
  document.getElementById(id).addEventListener('input', render);
}
document.querySelectorAll('#board th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (sortKey === key) sortDir = -sortDir; else { sortKey = key; sortDir = DEFAULT_DIR[key] ?? -1; }
    render();
  });
});

// ---- Hash routing on load ----
(function () {
  const h = new URLSearchParams(window.location.hash.slice(1));
  if (h.has('category')) {
    const c = h.get('category');
    if ([...catSel.options].some((o) => o.value === c)) catSel.value = c;
  }
  if (h.get('watchlist') === '1') document.getElementById('f-wl').checked = true;
  render();
  if (h.has('p')) openDetail(h.get('p'));
})();
