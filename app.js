(function () {
  'use strict';

  var DATA = window.CATALOGUE;
  var ITEMS = DATA.items;
  var CATS = DATA.meta.categories;
  var COLS = DATA.meta.thumb.cols;
  var PER = DATA.meta.thumb.per;
  var ROWS = PER / COLS;
  var BATCH = 60;

  var $ = function (s) { return document.querySelector(s); };

  /* ---------- storage (safe if the browser blocks it) ---------- */
  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };

  var FORMATS = [
    ['links', 'Links only'],
    ['name-link', 'Name – link'],
    ['full', 'Name – price – link'],
    ['md', 'Markdown list'],
    ['csv', 'CSV rows']
  ];

  var state = {
    cat: -1, q: '', sort: 'default', min: '', max: '', hideOos: false,
    fmt: store.get('mf.fmt', 'name-link'),
    picks: new Set((store.get('mf.picks', []) || []).filter(function (id) { return ITEMS[id]; })),
    ids: [], shown: 0
  };
  if (!FORMATS.some(function (f) { return f[0] === state.fmt; })) state.fmt = 'name-link';

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function slug(s) { return s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function money(it) {
    return it.p == null ? '' : (it.a ? '≈' : '') + '£' + it.p.toFixed(2);
  }
  function title(it) { return it.n || 'Untitled'; }
  function fmtNum(n) { return n.toLocaleString('en-GB'); }
  var SRC = { S: 'Shop', Y: 'Yupoo', A: 'Album' };

  function thumbStyle(id) {
    var sheet = Math.floor(id / PER), slot = id % PER;
    var col = slot % COLS, row = Math.floor(slot / COLS);
    var x = COLS > 1 ? col / (COLS - 1) * 100 : 0;
    var y = ROWS > 1 ? row / (ROWS - 1) * 100 : 0;
    var n = sheet < 10 ? '0' + sheet : '' + sheet;
    return 'background-image:url(sprites/s' + n + '.webp);background-position:' + x.toFixed(3) + '% ' + y.toFixed(3) + '%';
  }

  var toastTimer;
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    return ok;
  }

  /* ---------- copy formats ---------- */
  function csvq(s) { s = String(s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function line(it, fmt) {
    var nm = title(it), pr = money(it);
    switch (fmt) {
      case 'links': return it.u;
      case 'name-link': return nm + ' – ' + it.u;
      case 'full': return [nm, pr, it.u].filter(Boolean).join(' – ');
      case 'md': return '- [' + nm + '](' + it.u + ')' + (pr ? ' – ' + pr : '');
      case 'csv': return [nm, pr, it.u].map(csvq).join(',');
    }
    return it.u;
  }
  function build(ids, fmt) {
    var withLink = ids.filter(function (id) { return ITEMS[id].u; });
    var lines = withLink.map(function (id) { return line(ITEMS[id], fmt); });
    if (fmt === 'csv') lines.unshift('Item,Price,Link');
    return { text: lines.join('\n'), count: withLink.length, skipped: ids.length - withLink.length };
  }
  function copyIds(ids, label) {
    if (!ids.length) { toast('Nothing to copy yet'); return; }
    var out = build(ids, state.fmt);
    if (!out.count) { toast('None of those have a link'); return; }
    Promise.resolve(copyText(out.text)).then(function (ok) {
      if (!ok) { toast('Copy was blocked – try again or use a different browser'); return; }
      var msg = 'Copied ' + fmtNum(out.count) + ' link' + (out.count === 1 ? '' : 's');
      if (out.skipped) msg += ' (' + out.skipped + ' without a link skipped)';
      toast(msg);
    });
  }

  /* ---------- search index ---------- */
  var HAY = ITEMS.map(function (it) {
    return (title(it) + ' ' + (it.c >= 0 ? CATS[it.c].name : '')).toLowerCase();
  });

  /* ---------- filtering ---------- */
  function compute() {
    var toks = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    var min = parseFloat(state.min), max = parseFloat(state.max);
    var counts = new Array(CATS.length).fill(0), total = 0, ids = [];

    for (var i = 0; i < ITEMS.length; i++) {
      var it = ITEMS[i];
      if (state.hideOos && it.o) continue;
      if (!isNaN(min) && (it.p == null || it.p < min)) continue;
      if (!isNaN(max) && (it.p == null || it.p > max)) continue;
      if (toks.length) {
        var h = HAY[i], ok = true;
        for (var t = 0; t < toks.length; t++) { if (h.indexOf(toks[t]) < 0) { ok = false; break; } }
        if (!ok) continue;
      }
      total++;
      if (it.c >= 0) counts[it.c]++;
      if (state.cat >= 0 && it.c !== state.cat) continue;
      ids.push(i);
    }

    var big = Infinity;
    if (state.sort === 'price-asc') {
      ids.sort(function (a, b) { return (ITEMS[a].p == null ? big : ITEMS[a].p) - (ITEMS[b].p == null ? big : ITEMS[b].p) || a - b; });
    } else if (state.sort === 'price-desc') {
      ids.sort(function (a, b) { return (ITEMS[b].p == null ? -1 : ITEMS[b].p) - (ITEMS[a].p == null ? -1 : ITEMS[a].p) || a - b; });
    } else if (state.sort === 'name') {
      ids.sort(function (a, b) { return title(ITEMS[a]).localeCompare(title(ITEMS[b]), 'en', { sensitivity: 'base', numeric: true }) || a - b; });
    }
    state.ids = ids;
    state.counts = counts;
    state.total = total;
  }

  /* ---------- rendering ---------- */
  function renderRail() {
    var html = '<button type="button" data-cat="-1" aria-current="' + (state.cat === -1) + '"><span>All finds</span><span class="n">' + fmtNum(state.total) + '</span></button>';
    CATS.forEach(function (c, i) {
      html += '<button type="button" data-cat="' + i + '" class="' + (state.counts[i] ? '' : 'none') + '" aria-current="' + (state.cat === i) + '"><span>' + esc(c.name) + '</span><span class="n">' + fmtNum(state.counts[i]) + '</span></button>';
    });
    html += '<p class="hint">Press <kbd>/</kbd> to search, <kbd>0</kbd>–<kbd>9</kbd> to jump to a category, <kbd>P</kbd> for picks.</p>';
    $('#rail').innerHTML = html;
  }

  function cardHTML(id) {
    var it = ITEMS[id], picked = state.picks.has(id), nm = esc(title(it));
    var thumb = it.i
      ? '<div class="thumb" style="' + thumbStyle(id) + '" role="img" aria-label="' + nm + '">'
      : '<div class="thumb none"><span>No photo</span>';
    var nameEl = it.u
      ? '<a class="name" href="' + esc(it.u) + '" target="_blank" rel="noopener noreferrer">' + nm + '</a>'
      : '<span class="name">' + nm + '</span>';
    var price = it.p == null ? '<span class="price"><small>No price</small></span>'
      : '<span class="price">' + (it.a ? '<small>≈</small>' : '') + '£' + it.p.toFixed(2) + '</span>';
    return '<article class="card' + (picked ? ' picked' : '') + (it.o ? ' oos' : '') + '" data-id="' + id + '">' +
      thumb +
      '<button type="button" class="pick" data-act="pick" aria-pressed="' + picked + '" aria-label="' + (picked ? 'Remove from picks' : 'Add to picks') + '">' + (picked ? '✓' : '+') + '</button>' +
      (it.o ? '<span class="flag">Sold out</span>' : '') +
      '</div>' +
      '<div class="info">' + nameEl +
      '<div class="line">' + price + (it.t ? '<span class="src">' + SRC[it.t] + '</span>' : '') + '</div>' +
      (state.cat === -1 && it.c >= 0 ? '<div class="cat">' + esc(CATS[it.c].name) + '</div>' : '') +
      '<div class="acts">' +
      '<button type="button" data-act="copy"' + (it.u ? '' : ' disabled') + '>Copy link</button>' +
      (it.u ? '<a href="' + esc(it.u) + '" target="_blank" rel="noopener noreferrer" aria-label="Open ' + nm + ' in a new tab">Open</a>' : '<a class="disabled" aria-disabled="true">Open</a>') +
      '</div></div></article>';
  }

  function renderMore() {
    var grid = $('#grid');
    var end = Math.min(state.shown + BATCH, state.ids.length);
    var html = '';
    for (var i = state.shown; i < end; i++) html += cardHTML(state.ids[i]);
    grid.insertAdjacentHTML('beforeend', html);
    state.shown = end;
    var left = state.ids.length - state.shown;
    $('#more').hidden = left <= 0;
    $('#moreBtn').textContent = 'Show more (' + fmtNum(left) + ' left)';
  }

  function renderInfo() {
    var n = state.ids.length;
    var where = state.cat >= 0 ? ' in ' + CATS[state.cat].name : '';
    var extra = state.q ? ' for “' + state.q + '”' : '';
    $('#resultInfo').innerHTML = fmtNum(n) + ' find' + (n === 1 ? '' : 's') + '<span>' + esc(where + extra) + '</span>';
    $('#empty').hidden = n > 0;
    $('#grid').hidden = n === 0;
    $('#copyShown').textContent = 'Copy shown links (' + fmtNum(n) + ')';
    $('#copyShown').disabled = n === 0;
    $('#addShown').disabled = n === 0;
  }

  function refresh(scrollTop) {
    compute();
    renderRail();
    renderInfo();
    $('#grid').innerHTML = '';
    state.shown = 0;
    renderMore();
    if (scrollTop) window.scrollTo(0, 0);
  }

  /* ---------- picks ---------- */
  function savePicks() { store.set('mf.picks', Array.from(state.picks)); }

  function updatePicksUI() {
    $('#picksCount').textContent = state.picks.size;
    var list = $('#picksList'), html = '';
    state.picks.forEach(function (id) {
      var it = ITEMS[id];
      html += '<li data-id="' + id + '">' +
        (it.i ? '<div class="mini" style="' + thumbStyle(id) + '"></div>' : '<div class="mini"></div>') +
        '<div class="t"><b title="' + esc(title(it)) + '">' + esc(title(it)) + '</b><span>' + esc(money(it) || 'No price') + (it.u ? '' : ' · no link') + '</span></div>' +
        '<button type="button" class="icon" data-act="unpick" aria-label="Remove ' + esc(title(it)) + ' from picks">✕</button></li>';
    });
    list.innerHTML = html;
    $('#copyPicks').disabled = $('#csvPicks').disabled = $('#clearPicks').disabled = state.picks.size === 0;
  }

  function setPick(id, on) {
    if (on) state.picks.add(id); else state.picks.delete(id);
    savePicks();
    var card = $('#grid .card[data-id="' + id + '"]');
    if (card) {
      card.classList.toggle('picked', on);
      var b = card.querySelector('.pick');
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', on ? 'Remove from picks' : 'Add to picks');
      b.textContent = on ? '✓' : '+';
    }
    updatePicksUI();
  }

  function openDrawer() {
    var d = $('#drawer');
    d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
    $('#scrim').hidden = false;
    $('#closeDrawer').focus();
  }
  function closeDrawer() {
    var d = $('#drawer');
    d.classList.remove('open'); d.setAttribute('aria-hidden', 'true');
    $('#scrim').hidden = true;
    $('#picksBtn').focus();
  }
  function drawerOpen() { return $('#drawer').classList.contains('open'); }

  /* ---------- category selection + url hash ---------- */
  function selectCat(i, fromHash) {
    state.cat = i;
    if (!fromHash) {
      var h = i < 0 ? location.pathname + location.search : '#' + slug(CATS[i].name);
      try { history.replaceState(null, '', h); } catch (e) {}
    }
    refresh(true);
    var cur = $('#rail [aria-current="true"]');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  function catFromHash() {
    var h = location.hash.replace(/^#/, '');
    for (var i = 0; i < CATS.length; i++) if (slug(CATS[i].name) === h) return i;
    return -1;
  }

  /* ---------- wiring ---------- */
  function fillFormats() {
    var html = FORMATS.map(function (f) { return '<option value="' + f[0] + '">' + f[1] + '</option>'; }).join('');
    ['#fmtMain', '#fmtDrawer'].forEach(function (s) { $(s).innerHTML = html; $(s).value = state.fmt; });
  }

  function init() {
    $('#subtitle').textContent = fmtNum(ITEMS.length) + ' finds · ' + CATS.length + ' categories';
    fillFormats();
    var start = catFromHash();
    state.cat = start;
    refresh(false);
    updatePicksUI();

    var debounce;
    $('#q').addEventListener('input', function (e) {
      clearTimeout(debounce);
      debounce = setTimeout(function () { state.q = e.target.value.trim(); refresh(false); }, 140);
    });
    $('#sort').addEventListener('change', function (e) { state.sort = e.target.value; refresh(false); });
    $('#min').addEventListener('input', function (e) { state.min = e.target.value; refresh(false); });
    $('#max').addEventListener('input', function (e) { state.max = e.target.value; refresh(false); });
    $('#hideOos').addEventListener('change', function (e) { state.hideOos = e.target.checked; refresh(false); });
    $('#resetBtn').addEventListener('click', function () {
      state.q = state.min = state.max = ''; state.hideOos = false; state.sort = 'default';
      $('#q').value = $('#min').value = $('#max').value = ''; $('#hideOos').checked = false; $('#sort').value = 'default';
      refresh(false);
    });

    $('#rail').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-cat]');
      if (b) selectCat(parseInt(b.getAttribute('data-cat'), 10), false);
    });
    window.addEventListener('hashchange', function () { var c = catFromHash(); if (c !== state.cat) selectCat(c, true); });

    $('#grid').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act]');
      if (!btn) return;
      var id = parseInt(btn.closest('.card').getAttribute('data-id'), 10);
      if (btn.getAttribute('data-act') === 'pick') setPick(id, !state.picks.has(id));
      else if (btn.getAttribute('data-act') === 'copy') {
        Promise.resolve(copyText(ITEMS[id].u)).then(function (ok) { toast(ok ? 'Link copied' : 'Copy was blocked – try again'); });
      }
    });

    $('#moreBtn').addEventListener('click', renderMore);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        if (entries[0].isIntersecting && state.shown < state.ids.length) renderMore();
      }, { rootMargin: '900px' }).observe($('#more'));
    }

    $('#addShown').addEventListener('click', function () {
      var added = 0;
      state.ids.forEach(function (id) { if (!state.picks.has(id)) { state.picks.add(id); added++; } });
      savePicks(); updatePicksUI();
      document.querySelectorAll('#grid .card').forEach(function (c) {
        c.classList.add('picked');
        var b = c.querySelector('.pick'); b.textContent = '✓'; b.setAttribute('aria-pressed', 'true'); b.setAttribute('aria-label', 'Remove from picks');
      });
      toast('Added ' + fmtNum(added) + ' to your picks');
    });
    $('#copyShown').addEventListener('click', function () { copyIds(state.ids); });

    function onFmt(e) {
      state.fmt = e.target.value; store.set('mf.fmt', state.fmt);
      $('#fmtMain').value = $('#fmtDrawer').value = state.fmt;
    }
    $('#fmtMain').addEventListener('change', onFmt);
    $('#fmtDrawer').addEventListener('change', onFmt);

    $('#picksBtn').addEventListener('click', openDrawer);
    $('#closeDrawer').addEventListener('click', closeDrawer);
    $('#scrim').addEventListener('click', closeDrawer);
    $('#picksList').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act="unpick"]');
      if (b) setPick(parseInt(b.closest('li').getAttribute('data-id'), 10), false);
    });
    $('#copyPicks').addEventListener('click', function () { copyIds(Array.from(state.picks)); });
    $('#clearPicks').addEventListener('click', function () {
      if (!state.picks.size) return;
      var n = state.picks.size;
      state.picks.clear(); savePicks(); updatePicksUI();
      document.querySelectorAll('#grid .card.picked').forEach(function (c) {
        c.classList.remove('picked');
        var b = c.querySelector('.pick'); b.textContent = '+'; b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Add to picks');
      });
      toast('Cleared ' + fmtNum(n) + ' picks');
    });
    $('#csvPicks').addEventListener('click', function () {
      var out = build(Array.from(state.picks), 'csv');
      var blob = new Blob(['\ufeff' + out.text], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'my-picks.csv';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });

    document.addEventListener('keydown', function (e) {
      var tag = (e.target.tagName || '').toLowerCase();
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (e.key === 'Escape') {
        if (drawerOpen()) closeDrawer();
        else if (document.activeElement === $('#q')) { $('#q').blur(); }
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); $('#q').focus(); $('#q').select(); }
      else if (/^[0-9]$/.test(e.key)) {
        var n = parseInt(e.key, 10);
        if (n === 0) selectCat(-1, false); else if (n <= CATS.length) selectCat(n - 1, false);
      } else if (e.key === 'p' || e.key === 'P') { drawerOpen() ? closeDrawer() : openDrawer(); }
    });
  }

  if (!DATA || !ITEMS) {
    document.body.innerHTML = '<p style="padding:2rem">Could not load data/items.js. Make sure the data folder was uploaded.</p>';
  } else {
    init();
  }
})();
