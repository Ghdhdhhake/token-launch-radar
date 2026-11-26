// Token Launch Radar's page. It renders window.RADAR (rows.js, written beside this page by
// main.ts): the ranked board, its filters, and a detail view per protocol whose factor
// breakdown is the model's own arithmetic. No network: every byte shown is in rows.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var ROWS = DATA.rows;
  var bySlug = {};
  ROWS.forEach(function (r) { bySlug[r.slug] = r; });

  var state = { q: '', cat: 'all', chain: 'all', wl: false, sort: 'rank', dir: 1, selected: null };

  // ------------------------------------------------------------ formatting

  function group(n) {
    var s = String(Math.round(Math.abs(n)));
    var out = '';
    while (s.length > 3) { out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
    return (n < 0 ? '-' : '') + s + out;
  }
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + trim2(n / 1e9) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + trim2(n / 1e6) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + trim2(n / 1e3) + 'K';
    return '$' + group(n);
  }
  function trim2(x) {
    var s = x.toFixed(2);
    return s.indexOf('.') >= 0 ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30.4) + ' mo';
    return days + ' d';
  }
  function fmtMult(x) { return 'x' + x.toFixed(x < 0.1 ? 3 : 2); }

  // ------------------------------------------------------------ dom helper

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'object') node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    }
    return node;
  }

  // ------------------------------------------------------------ hash state

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var p = new URLSearchParams(hash);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('cat')) state.cat = p.get('cat');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('wl') === '1') state.wl = true;
    if (p.get('p')) state.selected = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.cat !== 'all') p.set('cat', state.cat);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.wl) p.set('wl', '1');
    if (state.selected) p.set('p', state.selected);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  // ------------------------------------------------------------ filtering and sorting

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return ROWS.filter(function (r) {
      if (state.wl && !r.wl) return false;
      if (state.cat !== 'all' && (r.cat || 'Uncategorised') !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = (r.name + ' ' + r.slug + ' ' + (r.cat || '') + ' ' + r.chains.join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort, dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl; bv = b.tvl; }
      else if (key === 'chg') { av = a.chg7 === null ? -Infinity : a.chg7; bv = b.chg7 === null ? -Infinity : b.chg7; }
      else if (key === 'val') { av = a.val; bv = b.val; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // ------------------------------------------------------------ static regions

  function renderMeta() {
    var meta = document.getElementById('top-meta');
    meta.appendChild(el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })));
    meta.appendChild(el('span', null, 'Model ', el('b', { text: DATA.model_version })));
    meta.appendChild(el('span', null, el('b', { text: String(DATA.board_size) }), ' protocols ranked'));
  }
  function renderFacts() {
    var facts = document.getElementById('facts');
    var totalTvl = ROWS.reduce(function (s, r) { return s + r.tvl; }, 0);
    var top = ROWS[0];
    [
      ['Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size],
      ['Protocols ranked', String(DATA.board_size)],
      ['Board TVL', fmtUsd(totalTvl)],
      ['Top implied value', fmtUsd(top.val)]
    ].forEach(function (pair) {
      facts.appendChild(el('div', { class: 'fact' }, el('span', { text: pair[0] }), el('b', { text: pair[1] })));
    });
  }
  function renderModelStrip() {
    var strip = document.getElementById('model-strip');
    strip.appendChild(el('h2', { text: 'How a row is priced' }));
    strip.appendChild(el('p', {
      text: 'The multiple is the median market cap to TVL of the tokenized protocols in this snapshot, taken by category where at least four of them price it, else by primary chain, else across the whole market. Nothing is priced from a list of names: change the snapshot and every row moves.'
    }));
    var formula = el('div', { class: 'formula' });
    formula.appendChild(document.createTextNode('implied value  =  TVL x '));
    formula.appendChild(el('em', { text: 'comparable multiple' }));
    formula.appendChild(document.createTextNode(' x '));
    formula.appendChild(el('em', { text: 'momentum (7d)' }));
    formula.appendChild(document.createTextNode(' x '));
    formula.appendChild(el('em', { text: 'maturity (age)' }));
    formula.appendChild(document.createTextNode(' x '));
    formula.appendChild(el('em', { text: 'breadth (chains)' }));
    formula.appendChild(document.createTextNode(' x '));
    formula.appendChild(el('em', { text: 'launch probability' }));
    strip.appendChild(formula);
  }

  // ------------------------------------------------------------ controls

  var qInput = document.getElementById('q');
  var catSelect = document.getElementById('category');
  var chainSelect = document.getElementById('chain');
  var wlBox = document.getElementById('watchlist-only');
  var countEl = document.getElementById('count');

  function fillSelect(select, values, allLabel, current) {
    select.textContent = '';
    select.appendChild(el('option', { value: 'all', text: allLabel }));
    values.forEach(function (v) {
      select.appendChild(el('option', { value: v, text: v, selected: v === current ? 'selected' : null }));
    });
    select.value = current;
  }
  function renderControls() {
    var cats = Array.from(new Set(ROWS.map(function (r) { return r.cat || 'Uncategorised'; }))).sort();
    var chains = Array.from(new Set(ROWS.reduce(function (acc, r) { return acc.concat(r.chains); }, []))).sort();
    fillSelect(catSelect, cats, 'All categories', state.cat);
    fillSelect(chainSelect, chains, 'All chains', state.chain);
    qInput.value = state.q;
    wlBox.checked = state.wl;
  }

  // ------------------------------------------------------------ the board

  var headEl = document.getElementById('board-head');
  var bodyEl = document.getElementById('board-body');
  var emptyEl = document.getElementById('empty');

  var COLUMNS = [
    { key: 'rank', label: 'Rank', num: false },
    { key: 'name', label: 'Protocol', num: false },
    { key: 'tvl', label: 'TVL', num: true },
    { key: 'chg', label: '7d change', num: true },
    { key: 'age', label: 'Age', num: true, sortable: false },
    { key: 'val', label: 'Implied value', num: true },
    { key: 'prob', label: 'Launch prob.', num: true, sortable: false }
  ];

  function renderHead() {
    headEl.textContent = '';
    var tr = el('tr');
    COLUMNS.forEach(function (col) {
      if (col.sortable === false) {
        tr.appendChild(el('th', { scope: 'col', class: col.num ? 'num' : '', text: col.label }));
        return;
      }
      var active = state.sort === col.key;
      var arrow = active ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
      var btn = el('button', {
        type: 'button',
        onclick: function () {
          if (state.sort === col.key) state.dir = -state.dir;
          else { state.sort = col.key; state.dir = col.key === 'name' || col.key === 'rank' ? 1 : -1; }
          renderBoard();
        }
      }, col.label, el('span', { class: 'arrow', text: arrow }));
      tr.appendChild(el('th', { scope: 'col', class: 'sortable' + (col.num ? ' num' : '') }, btn));
    });
    headEl.appendChild(tr);
  }

  function renderBoard() {
    renderHead();
    var list = sortedRows(visibleRows());
    var maxVal = list.reduce(function (m, r) { return Math.max(m, r.val); }, 0) || 1;
    bodyEl.textContent = '';
    list.forEach(function (r) {
      var chgClass = r.chg7 === null ? '' : r.chg7 >= 0 ? 'pos' : 'neg';
      var nameCell = el('td', { class: 'name-cell' },
        el('b', { text: r.name }),
        r.wl ? el('span', { class: 'tag', text: 'WATCHLIST' }) : null,
        el('span', { class: 'sub', text: (r.cat || 'Uncategorised') + ' · ' + (r.chains.length ? r.chains.slice(0, 3).join(', ') : 'no chain recorded') })
      );
      var valueCell = el('td', { class: 'value-cell' },
        el('b', { class: 'num', text: fmtUsd(r.val) }),
        el('div', { class: 'bar', 'aria-hidden': 'true' },
          el('i', { style: 'width:' + Math.max(2, Math.round((r.val / maxVal) * 100)) + '%' }))
      );
      var tr = el('tr', {
        tabindex: '0',
        'aria-selected': state.selected === r.slug ? 'true' : 'false',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num rank', text: String(r.rank) }),
        nameCell,
        el('td', { class: 'num', text: fmtUsd(r.tvl) }),
        el('td', { class: 'num ' + chgClass, text: fmtPct(r.chg7) }),
        el('td', { class: 'num', text: fmtAge(r.age) }),
        valueCell,
        el('td', { class: 'num', text: Math.round(r.prob * 100) + '%' })
      );
      bodyEl.appendChild(tr);
    });
    emptyEl.hidden = list.length > 0;
    document.getElementById('board-table').style.display = list.length > 0 ? '' : 'none';
    countEl.textContent = list.length + ' of ' + DATA.board_size + ' protocols shown';
  }

  // ------------------------------------------------------------ detail view

  var dialog = document.getElementById('detail');
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); renderBoard(); });

  function factorRow(label, why, value) {
    return el('tr', null,
      el('td', null, label, el('div', { class: 'why', text: why })),
      el('td', { class: 'num', text: value })
    );
  }
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    state.selected = slug;
    writeHash();
    renderBoard();
    var baseFdv = Math.round(r.tvl * r.mult);
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'rankline', text: 'Rank ' + r.rank + ' of ' + DATA.board_size + (r.wl ? ' · on the watchlist' : ' · early radar') }),
        el('h2', { id: 'detail-name', text: r.name }),
        el('p', { class: 'sub', text: (r.cat || 'Uncategorised') + ' on ' + (r.chains.length ? r.chains.join(', ') : 'no chain recorded') + ' · records no token' })
      ),
      el('button', { class: 'close-btn', type: 'button', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var body = el('div', { class: 'detail-body' });
    body.appendChild(el('h3', { text: 'The record' }));
    body.appendChild(el('div', { class: 'stats' },
      el('div', { class: 'stat' }, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(r.tvl) })),
      el('div', { class: 'stat' }, el('span', { text: '7d change' }), el('b', { text: fmtPct(r.chg7) })),
      el('div', { class: 'stat' }, el('span', { text: 'Age, no token' }), el('b', { text: fmtAge(r.age) })),
      el('div', { class: 'stat' }, el('span', { text: 'Implied value' }), el('b', { text: fmtUsd(r.val) }))
    ));
    body.appendChild(el('h3', { text: 'How the model prices it' }));
    var factors = el('table', { class: 'factors' },
      factorRow('Comparable multiple', 'median market cap / TVL of tokenized peers', fmtMult(r.mult)),
      factorRow('Base value', 'TVL x the comparable multiple', fmtUsd(baseFdv)),
      factorRow('Momentum', 'seven-day TVL change, bounded', fmtMult(r.mom)),
      factorRow('Maturity', 'track record, read against going tokenless', fmtMult(r.mat)),
      factorRow('Breadth', 'chains the TVL already spans', fmtMult(r.brd)),
      factorRow('Launch probability', 'scale, growth, breadth and age, combined', Math.round(r.prob * 100) + '%'),
      el('tr', { class: 'total' }, el('td', { text: 'Implied value' }), el('td', { class: 'num', text: fmtUsd(r.val) }))
    );
    body.appendChild(factors);
    body.appendChild(el('h3', { text: 'Farm plan' }));
    body.appendChild(el('ol', { class: 'steps' }, r.steps.map(function (s) { return el('li', { text: s }); })));
    body.appendChild(el('p', { class: 'detail-note', text: 'The full five-step plan, with the journal step, is in the entry\'s board data. Costs are the model\'s estimates from the chain\'s typical gas, not quotes.' }));
    dialog.appendChild(body);
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  // ------------------------------------------------------------ wiring

  qInput.addEventListener('input', function () { state.q = qInput.value; writeHash(); renderBoard(); });
  catSelect.addEventListener('change', function () { state.cat = catSelect.value; writeHash(); renderBoard(); });
  chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); renderBoard(); });
  wlBox.addEventListener('change', function () { state.wl = wlBox.checked; writeHash(); renderBoard(); });
  document.getElementById('clear-filters').addEventListener('click', function () {
    state.q = ''; state.cat = 'all'; state.chain = 'all'; state.wl = false;
    renderControls(); writeHash(); renderBoard();
  });

  readHash();
  renderMeta();
  renderFacts();
  renderModelStrip();
  renderControls();
  renderBoard();
  if (state.selected) openDetail(state.selected);
})();
