/*
 * editor.js – owner-only edit mode. site.js loads it only on a browser unlocked with the owner's secret link.
 *
 *  - Pictures: Upload / Delete on every picture marked data-slot (profile, logos, projects ...)
 *  - "Edit page": every text in the [data-edit] parts of index.html becomes editable; Bold / Italic / Link
 *    tools; items marked data-repeat can be moved, copied (= add a new one) or deleted.
 *  - "Publications & links": publications (type, title, authors, venue, year, location, status, highlights,
 *    picture, project / paper / code links with a "show" tick), profile links, tab title and description.
 *  - Save: commits new pictures to assets/uploads/, assets/data/images.json, assets/data/site.json and the
 *    updated index.html to the GitHub repo. The GitHub token is kept only in this browser (localStorage).
 */
(function () {
  'use strict';
  var SP = window.SP;
  if (!SP) return;
  var C = SP.CONFIG, TBA = SP.TBA;
  var TOKEN_KEY = 'sp_gh_token', API = 'https://api.github.com';
  var STATUSES = ['Accepted', 'Under review'];

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { return null; } }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, fn) { var b = el('button', cls, text); b.type = 'button'; if (fn) b.onclick = fn; return b; }

  var token = ls(TOKEN_KEY), branch = null, busy = false, statusMsg = '';
  var slotPending = {};          // slot -> {kind:'put', b64, ext, url} | {kind:'del'}
  var draft = null;              // working copy of SP.data while editing
  var pubPics = {};              // pub id -> {b64, ext, url} (new picture, not saved yet)

  document.documentElement.classList.add('ed-admin');

  // ---------------- state helpers ----------------
  function cleanDraft() { return draft ? SP.clone(draft) : SP.clone(SP.data); }
  function dataDirty() { return !!draft && (JSON.stringify(cleanDraft()) !== JSON.stringify(SP.data) || Object.keys(pubPics).length > 0); }
  function changeCount() { return Object.keys(slotPending).length + (dataDirty() ? 1 : 0) + (pageDirty ? 1 : 0) + (metaDirty() ? 1 : 0); }
  var pageDirty = false;         // page text / items changed (see "whole-page editing")
  var meta = null, metaSnap = null;
  function metaDirty() { return !!meta && JSON.stringify(meta) !== metaSnap; }
  function previews() { var o = {}; Object.keys(pubPics).forEach(function (k) { o[k] = pubPics[k].url; }); return o; }
  function renderPreview() {
    var d = draft || SP.data;
    SP.renderPubs(d.publications, previews());
    SP.applyLinks(d.links);
  }

  // ---------------- panel ----------------
  var panel = el('div', 'ed-panel'); panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'Site editor');
  document.body.appendChild(panel);
  if (ss('sp_admin_min') === '1') panel.classList.add('ed-collapsed');

  function renderPanel() {
    panel.innerHTML = '';
    var n = changeCount();
    var head = el('div', 'ed-head');
    head.appendChild(el('div', 'ed-title', 'Site editor' + (n ? ' (' + n + ')' : '')));
    var collapsed = panel.classList.contains('ed-collapsed');
    var min = btn('ed-min', collapsed ? '+' : '–', function () {
      var c = panel.classList.toggle('ed-collapsed'); ss('sp_admin_min', c ? '1' : null); renderPanel();
    });
    min.setAttribute('aria-label', collapsed ? 'Expand editor' : 'Minimise editor');
    head.appendChild(min); panel.appendChild(head);
    if (collapsed) return;

    if (!token) {
      panel.appendChild(el('p', 'ed-help', 'You can edit now. To Save, paste a GitHub token (fine-grained, "Contents: Read and write" on ' + C.repo + '). It stays only in this browser.'));
      var inp = el('input', 'ed-input'); inp.type = 'password'; inp.placeholder = 'github_pat_...'; inp.id = 'ed-token'; inp.autocomplete = 'off';
      inp.onkeydown = function (e) { if (e.key === 'Enter') connect(inp.value.trim()); };
      panel.appendChild(inp);
      var r0 = el('div', 'ed-row');
      r0.appendChild(btn('ed-btn ed-primary', 'Connect', function () { var t = inp.value.trim(); if (t) connect(t); }));
      panel.appendChild(r0);
    } else {
      panel.appendChild(el('p', 'ed-help', n ? n + ' unsaved change' + (n > 1 ? 's' : '') + '. Press Save to publish.' : 'Upload / Delete on any picture, or edit publications and links.'));
    }
    var r1 = el('div', 'ed-row');
    var pg = btn('ed-btn ed-page-btn' + (pageOn ? ' is-on' : ''), pageOn ? '✓ Editing page — click to stop' : '✎ Edit page (text, pictures, links)', function () { setPageMode(!pageOn); });
    pg.id = 'ed-page'; pg.disabled = busy; pg.setAttribute('aria-pressed', pageOn ? 'true' : 'false');
    panel.appendChild(pg);
    var pubs = btn('ed-btn', 'Publications & links', openSheet); pubs.id = 'ed-open'; pubs.disabled = busy;
    r1.appendChild(pubs); panel.appendChild(r1);
    var r2 = el('div', 'ed-row');
    var save = btn('ed-btn ed-primary', 'Save', saveAll); save.id = 'ed-save'; save.disabled = busy || !n || !token;
    var discard = btn('ed-btn', 'Discard', discardAll); discard.id = 'ed-discard'; discard.disabled = busy || !n;
    var exit = btn('ed-btn', 'Exit', exitAdmin); exit.disabled = busy;
    r2.appendChild(save); r2.appendChild(discard); r2.appendChild(exit); panel.appendChild(r2);
    if (token) panel.appendChild(btn('ed-link', 'Disconnect token', function () { token = null; branch = null; ls(TOKEN_KEY, null); renderPanel(); }));
    var lock = btn('ed-link ed-lock', 'Lock this device (hide the editor here)', function () {
      if (changeCount()) { setStatus('You have unsaved changes. Save or Discard first.'); return; }
      if (SP.lockDevice) SP.lockDevice();
      token = null; branch = null; exitAdmin();
    });
    lock.disabled = busy; panel.appendChild(lock);
    if (statusMsg) { var st = el('p', 'ed-status', statusMsg); st.id = 'ed-status'; st.setAttribute('role', 'status'); panel.appendChild(st); }
  }
  function setStatus(m) { statusMsg = m; renderPanel(); }

  function discardAll() {
    slotPending = {}; draft = null; pubPics = {};
    restorePage();
    if (meta) { meta = JSON.parse(metaSnap); applyMeta(); }
    SP.applyMap(SP.map); renderPreview(); refreshBars(); closeSheet(); setStatus('Changes discarded.');
  }
  function exitAdmin() {
    if (changeCount()) { setStatus('You have unsaved changes. Save or Discard first.'); return; }
    setPageMode(false);
    ss('sp_admin', null); ss('sp_admin_min', null);
    document.documentElement.classList.remove('ed-admin');
    panel.remove(); bars.forEach(function (b) { b.el.remove(); }); closeSheet(); ibar.remove(); tb.remove();
  }

  // ---------------- GitHub ----------------
  function gh(method, path, body) {
    return fetch(API + path, {
      method: method,
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      if (r.status === 404) return null;
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error((j && j.message) || ('GitHub error ' + r.status));
        return j;
      });
    });
  }
  function ghRaw(p) {
    return fetch(API + cpath(p) + '?ref=' + encodeURIComponent(branch) + '&t=' + Date.now(), {
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store'
    }).then(function (r) {
      if (!r.ok) throw new Error('Could not read ' + p + ' from GitHub (' + r.status + ')');
      return r.text();
    });
  }
  function cpath(p) { return '/repos/' + C.repo + '/contents/' + p.split('/').map(encodeURIComponent).join('/'); }
  function getSha(p) { return gh('GET', cpath(p) + '?ref=' + encodeURIComponent(branch)).then(function (j) { return j && j.sha; }); }
  function putFile(p, b64, msg) {
    return getSha(p).then(function (sha) { var b = { message: msg, content: b64, branch: branch }; if (sha) b.sha = sha; return gh('PUT', cpath(p), b); });
  }
  function delFile(p, msg) {
    return getSha(p).then(function (sha) { return sha ? gh('DELETE', cpath(p), { message: msg, sha: sha, branch: branch }) : null; });
  }
  function ensureBranch() {
    if (branch) return Promise.resolve();
    return gh('GET', '/repos/' + C.repo).then(function (repo) {
      if (!repo) throw new Error('Repository ' + C.repo + ' not found, or the token cannot see it.');
      if (repo.permissions && !repo.permissions.push) throw new Error('This token cannot write to the repository.');
      branch = repo.default_branch || 'main';
    });
  }
  function connect(t) {
    if (!t) return;
    token = t; branch = null; setStatus('Checking token…');
    ensureBranch().then(function () {
      syncFromRepo();
      ls(TOKEN_KEY, t); setStatus('Connected to ' + C.repo + ' (' + branch + ').');
    }).catch(function (e) { token = null; ls(TOKEN_KEY, null); setStatus('Could not connect: ' + e.message); });
  }
  function utf8b64(s) { return btoa(unescape(encodeURIComponent(s))); }
  function owned(p) { return typeof p === 'string' && p.indexOf(C.uploadDir) === 0; }

  function saveAll() {
    if (busy || !changeCount() || !token) return;
    if (SP.loaded && !(SP.loaded.data && SP.loaded.map)) { setStatus('The page data did not load completely (slow network?). Reload the page, then make the change again.'); return; }
    busy = true; setStatus('Saving…'); refreshBars(); renderSheet();
    var nextMap = SP.clone(SP.map);
    var nextData = cleanDraft();
    var before = new Set();
    Object.keys(SP.map).forEach(function (k) { if (owned(SP.map[k])) before.add(SP.map[k]); });
    SP.data.publications.forEach(function (p) { if (owned(p.image)) before.add(p.image); });
    var jobs = [], done = 0;
    Object.keys(slotPending).forEach(function (slot) {
      var j = slotPending[slot];
      if (j.kind === 'put') jobs.push(function () {
        var path = C.uploadDir + slot + '-' + Date.now() + '.' + j.ext;
        return putFile(path, j.b64, 'Upload picture for ' + slot).then(function () { nextMap[slot] = path; });
      });
      else jobs.push(function () { delete nextMap[slot]; return Promise.resolve(); });
    });
    Object.keys(pubPics).forEach(function (id) {
      var pic = pubPics[id];
      var pub = nextData.publications.filter(function (p) { return p.id === id; })[0];
      if (!pub) return;
      jobs.push(function () {
        var path = C.uploadDir + 'pub-' + id.replace(/[^\w-]/g, '') + '-' + Date.now() + '.' + pic.ext;
        return putFile(path, pic.b64, 'Upload picture for publication ' + id).then(function () { pub.image = path; });
      });
    });
    var total = jobs.length + 1;
    var chain = ensureBranch();
    jobs.forEach(function (fn) { chain = chain.then(fn).then(function () { done++; setStatus('Saving… ' + done + ' / ' + total); }); });
    var page = null;
    chain = chain.then(function () {
      return buildIndex(nextMap, nextData).then(function (res) {
        page = res;
        // forget pictures of items that were deleted from the page
        var slots = {}; [].slice.call(res.doc.querySelectorAll('img[data-slot]')).forEach(function (i) { slots[i.getAttribute('data-slot')] = 1; });
        Object.keys(nextMap).forEach(function (k) { if (!slots[k]) delete nextMap[k]; });
      });
    }).then(function () {
      var w = [];
      if (JSON.stringify(nextMap) !== JSON.stringify(SP.map)) w.push(putFile(C.mapPath, utf8b64(JSON.stringify(nextMap, null, 2) + '\n'), 'Update images.json'));
      return Promise.all(w).then(function () {
        if (JSON.stringify(nextData) !== JSON.stringify(SP.data)) return putFile(C.dataPath, utf8b64(JSON.stringify(nextData, null, 2) + '\n'), 'Update site.json');
      }).then(function () {
        if (page.html !== page.src) return putFile('index.html', utf8b64(page.html), 'Update page content');
      });
    }).then(function () {
      // remove uploaded pictures nothing uses any more
      var after = new Set();
      Object.keys(nextMap).forEach(function (k) { if (owned(nextMap[k])) after.add(nextMap[k]); });
      nextData.publications.forEach(function (p) { if (owned(p.image)) after.add(p.image); });
      (page.html.match(/assets\/uploads\/[^"'\s)<>]+/g) || []).forEach(function (u) { after.add(u); });
      (page.src.match(/assets\/uploads\/[^"'\s)<>]+/g) || []).forEach(function (u) { before.add(u); });
      var unused = []; before.forEach(function (p) { if (!after.has(p)) unused.push(p); });
      return unused.reduce(function (c, p) { return c.then(function () { return delFile(p, 'Remove unused picture'); }); }, Promise.resolve());
    });
    chain.then(function () {
      SP.map = nextMap; SP.data = SP.normalize(nextData);
      slotPending = {}; pubPics = {}; draft = null;
      SP.applyMap(SP.map); renderPreview();
      snapPage(); if (meta) metaSnap = JSON.stringify(meta);
      statusMsg = 'Saved. Everyone will see it in about 1–2 minutes.';
    }).catch(function (e) {
      statusMsg = 'Save failed: ' + e.message + ' Nothing is lost; press Save again.';
    }).then(function () { busy = false; renderPanel(); refreshBars(); renderSheet(); });
  }

  // ---------------- reading a picture ----------------
  function readImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) { reject(new Error('Please choose an image file (JPG, PNG, WebP…).')); return; }
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('Could not read the file.')); };
      fr.onload = function () {
        var keepPng = /png|gif|webp|svg/.test(file.type);
        var im = new Image();
        im.onerror = function () { reject(new Error('This file is not an image.')); };
        im.onload = function () {
          var w = im.naturalWidth || 800, h = im.naturalHeight || 800, k = Math.min(1, C.maxSide / Math.max(w, h));
          var tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
          // High-quality downscale: halve step by step, then draw at the final size.
          var src = im, sw = w, sh = h;
          while (sw / 2 >= tw && sh / 2 >= th) {
            var half = document.createElement('canvas');
            half.width = Math.round(sw / 2); half.height = Math.round(sh / 2);
            var hc = half.getContext('2d'); hc.imageSmoothingEnabled = true; hc.imageSmoothingQuality = 'high';
            hc.drawImage(src, 0, 0, half.width, half.height);
            src = half; sw = half.width; sh = half.height;
          }
          var c = document.createElement('canvas'); c.width = tw; c.height = th;
          var ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          if (!keepPng) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tw, th); }
          ctx.drawImage(src, 0, 0, tw, th);
          // Small enough already and no resize needed: keep the original file bytes (best quality).
          if (k === 1 && /jpe?g|png|webp/.test(file.type) && file.size <= 8 * 1024 * 1024) {
            var ext = /png/.test(file.type) ? 'png' : (/webp/.test(file.type) ? 'webp' : 'jpg');
            resolve({ url: fr.result, b64: String(fr.result).split(',')[1], ext: ext });
            return;
          }
          var url = c.toDataURL(keepPng ? 'image/png' : 'image/jpeg', 0.92);
          resolve({ url: url, b64: url.split(',')[1], ext: keepPng ? 'png' : 'jpg' });
        };
        im.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  // ---------------- Upload / Delete bars on page pictures ----------------
  var bars = [];
  function makeBar(img) {
    var slot = img.dataset.slot;
    var bar = el('div', 'ed-bar');
    var file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    var up = btn('ed-mini', '', function () { file.click(); }); twin(up, 'Upload', '⤒', 'Upload a new picture');
    var del = btn('ed-mini ed-danger', 'Delete', function () {
      if (slotPending[slot] && slotPending[slot].kind === 'put' && !SP.map[slot]) delete slotPending[slot];
      else slotPending[slot] = { kind: 'del' };
      SP.showSlot(slot, img.dataset.def); statusMsg = ''; renderPanel(); refreshBars();
    });
    twin(del, 'Delete', '✕', 'Delete the uploaded picture (back to the original)');
    var tag = el('span', 'ed-tag', 'unsaved');
    file.onchange = function () {
      var f = file.files && file.files[0]; file.value = '';
      readImage(f).then(function (r) {
        slotPending[slot] = { kind: 'put', b64: r.b64, ext: r.ext };
        SP.showSlot(slot, r.url); statusMsg = ''; renderPanel(); refreshBars();
      }).catch(function (e) { setStatus(e.message); });
    };
    bar.appendChild(up); bar.appendChild(del);
    var lnk = img.closest('a');
    if (lnk && img.closest('[data-edit]')) bar.appendChild(twin(btn('ed-mini ed-only-page', '', function () {
      var u = window.prompt('Web address this picture opens (leave empty to keep it):', lnk.getAttribute('href') || '');
      if (u == null) return; u = fixUrl(u); if (!u) return;
      lnk.setAttribute('href', u); if (/^https?:/i.test(u)) { lnk.target = '_blank'; lnk.rel = 'external nofollow noopener'; }
      pageChanged();
    }), 'Link', '🔗', 'Change where this picture links to'));
    bar.appendChild(tag); bar.appendChild(file);
    document.body.appendChild(bar);
    bars.push({ el: bar, img: img, slot: slot, up: up, del: del, tag: tag });
    img.addEventListener('load', schedule);
  }
  function twin(b, full, short, label) {
    b.innerHTML = ''; var l = el('span', 'ed-l', full), sh = el('span', 'ed-s', short); sh.setAttribute('aria-hidden', 'true');
    b.appendChild(l); b.appendChild(sh); b.setAttribute('aria-label', label); b.title = label; return b;
  }
  function rebuildBars() {
    bars.forEach(function (b) { b.el.remove(); }); bars = [];
    SP.refreshImgs().forEach(makeBar); refreshBars();
  }
  SP.imgs.forEach(makeBar);
  function refreshBars() {
    bars.forEach(function (b) {
      var p = slotPending[b.slot];
      b.del.disabled = busy || !((p && p.kind === 'put') || (!p && SP.map[b.slot]));
      b.up.disabled = busy;
      b.tag.style.display = p ? '' : 'none';
    });
    place();
  }
  function inView(img) {
    var g = img.closest('.project-gallery, .interests-gallery'); if (!g) return true;
    var a = g.getBoundingClientRect(), r = img.getBoundingClientRect();
    return r.left >= a.left - 2 && r.right <= a.right + 2;
  }
  function place() {
    var sx = window.pageXOffset, sy = window.pageYOffset;
    bars.forEach(function (b) {
      var r = b.img.getBoundingClientRect();
      var hide = !document.documentElement.classList.contains('ed-admin') || !r.width || !r.height || !inView(b.img);
      b.el.style.display = hide ? 'none' : '';
      if (hide) return;
      b.el.style.left = (r.left + sx + 4) + 'px';
      b.el.style.top = (r.bottom + sy - b.el.offsetHeight - 4) + 'px';
      b.el.classList.toggle('ed-bar-sm', r.width < 140);
      b.el.style.maxWidth = Math.max(r.width - 8, 60) + 'px';
    });
    placeItemBar(); placeTb();
  }
  var raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; place(); }); }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('load', schedule);
  function watchBoxes() {
    [].slice.call(document.querySelectorAll('.project-gallery, .interests-gallery, .news-scrollable')).forEach(function (g) {
      if (!g._edWatch) { g._edWatch = true; g.addEventListener('scroll', schedule, { passive: true }); }
    });
  }
  watchBoxes();

  window.addEventListener('beforeunload', function (e) { if (changeCount()) { e.preventDefault(); e.returnValue = ''; } });

  // ---------------- "Publications & links" sheet ----------------
  var sheet = null;
  function openSheet() {
    if (!draft) draft = SP.clone(SP.data);
    if (!sheet) {
      sheet = el('div', 'ed-sheet'); sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', 'Publications and links');
      document.body.appendChild(sheet);
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sheet && sheet.classList.contains('ed-open')) closeSheet(); });
    }
    sheet.classList.add('ed-open'); document.documentElement.classList.add('ed-noscroll');
    renderSheet();
    var first = sheet.querySelector('input,button'); if (first) first.focus();
  }
  function closeSheet() {
    if (!sheet) return;
    sheet.classList.remove('ed-open'); document.documentElement.classList.remove('ed-noscroll');
    if (draft && !dataDirty()) draft = null;
    renderPanel(); place();
  }
  var previewTimer = 0;
  function changed() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(function () { renderPreview(); renderPanel(); }, 150);
  }

  function field(label, value, onInput, opts) {
    opts = opts || {};
    var w = el('label', 'ed-field');
    w.appendChild(el('span', 'ed-label', label));
    var i;
    if (opts.options) {
      i = el('select', 'ed-input');
      opts.options.forEach(function (o) { var op = el('option', null, o || '— none —'); op.value = o; if (o === value) op.selected = true; i.appendChild(op); });
      i.onchange = function () { onInput(i.value); changed(); };
    } else {
      i = el('input', 'ed-input'); i.type = opts.type || 'text'; i.value = value == null ? '' : value;
      if (opts.placeholder) i.placeholder = opts.placeholder;
      if (opts.inputmode) i.inputMode = opts.inputmode;
      i.oninput = function () { onInput(i.value); changed(); };
    }
    if (opts.name) i.name = opts.name;
    i.disabled = busy;
    w.appendChild(i);
    if (opts.hint) w.appendChild(el('span', 'ed-hint', opts.hint));
    return w;
  }
  function linkVal(v) { return (v === TBA) ? '' : v; }
  function linkSet(obj, key) { return function (v) { v = v.trim(); obj[key] = v ? v : TBA; }; }

  // ----- Authors: one box per author, + Add author, reorder, remove -----
  function authorsEditor(p) {
    if (!Array.isArray(p.authors)) p.authors = SP.normAuthors(p.authors);
    var box = el('div', 'ed-field ed-authors');
    box.appendChild(el('span', 'ed-label', 'Authors (in order)'));
    p.authors.forEach(function (a, k) {
      var row = el('div', 'ed-author');
      var n = el('input', 'ed-input'); n.type = 'text'; n.value = a.name; n.placeholder = 'Full name'; n.disabled = busy;
      n.setAttribute('aria-label', 'Author ' + (k + 1) + ' name');
      n.oninput = function () { a.name = n.value; changed(); };
      var u = el('input', 'ed-input'); u.type = 'url'; u.value = a.url || ''; u.placeholder = 'Homepage link (optional)'; u.disabled = busy;
      u.setAttribute('aria-label', 'Author ' + (k + 1) + ' homepage');
      u.oninput = function () { a.url = u.value.trim(); changed(); };
      var up = btn('ed-icon', '↑', function () { p.authors.splice(k - 1, 0, p.authors.splice(k, 1)[0]); changed(); renderSheet(); });
      up.disabled = busy || k === 0; up.setAttribute('aria-label', 'Move author up');
      var dn = btn('ed-icon', '↓', function () { p.authors.splice(k + 1, 0, p.authors.splice(k, 1)[0]); changed(); renderSheet(); });
      dn.disabled = busy || k === p.authors.length - 1; dn.setAttribute('aria-label', 'Move author down');
      var rm = btn('ed-icon ed-icon-danger', '✕', function () { p.authors.splice(k, 1); changed(); renderSheet(); });
      rm.disabled = busy; rm.setAttribute('aria-label', 'Remove author');
      row.appendChild(n); row.appendChild(u); row.appendChild(up); row.appendChild(dn); row.appendChild(rm);
      box.appendChild(row);
    });
    var add = btn('ed-btn', '+ Add author', function () {
      p.authors.push({ name: '', url: '' }); changed(); renderSheet();
      var rows = sheet.querySelectorAll('.ed-card[data-id="' + p.id + '"] .ed-author input[type=text]');
      if (rows.length) rows[rows.length - 1].focus();
    });
    add.disabled = busy;
    box.appendChild(add);
    box.appendChild(el('span', 'ed-hint', '"' + C.me + '" is shown in bold automatically. Write "et al." as a name to shorten the list.'));
    return box;
  }

  // ----- Highlights: coloured badges you switch on/off -----
  function tagsEditor(p) {
    if (!Array.isArray(p.tags)) p.tags = [];
    var box = el('div', 'ed-field');
    box.appendChild(el('span', 'ed-label', 'Highlights (click to turn on/off)'));
    var wrap = el('div', 'ed-tags');
    SP.TAGS.forEach(function (t) {
      var on = p.tags.indexOf(t.key) >= 0;
      var b = el('button', 'ed-tag-toggle pub-tag tag-' + t.key + (on ? ' is-on' : ''));
      b.type = 'button'; b.disabled = busy; b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.innerHTML = '<i class="fas ' + t.icon + '" aria-hidden="true"></i> ';
      b.appendChild(document.createTextNode(t.label + (on ? ' ✓' : '')));
      b.onclick = function () {
        var i = p.tags.indexOf(t.key);
        if (i >= 0) p.tags.splice(i, 1); else p.tags.push(t.key);
        p.tags = SP.TAGS.map(function (x) { return x.key; }).filter(function (k) { return p.tags.indexOf(k) >= 0; });
        changed(); renderSheet();
      };
      wrap.appendChild(b);
    });
    box.appendChild(wrap);
    return box;
  }

  function typeEditor(p) {
    var box = el('div', 'ed-field');
    box.appendChild(el('span', 'ed-label', 'Type — tick one to show it on the website (tick again to hide)'));
    var row = el('div', 'ed-types');
    SP.TYPES.forEach(function (t) {
      var lab = el('label', 'ed-check ed-type');
      var cb = el('input'); cb.type = 'checkbox'; cb.name = 'type-' + t.key; cb.checked = p.type === t.key; cb.disabled = busy;
      cb.onchange = function () { p.type = cb.checked ? t.key : ''; changed(); renderSheet(); };
      lab.appendChild(cb); lab.appendChild(el('span', null, ' ' + t.label));
      row.appendChild(lab);
    });
    box.appendChild(row);
    return box;
  }

  function renderSheet() {
    if (!sheet || !sheet.classList.contains('ed-open')) return;
    var y = sheet.querySelector('.ed-sheet-body') ? sheet.querySelector('.ed-sheet-body').scrollTop : 0;
    sheet.innerHTML = '';
    var top = el('div', 'ed-sheet-top');
    top.appendChild(el('h3', 'ed-sheet-title', 'Publications & links'));
    top.appendChild(btn('ed-btn ed-primary', 'Done', closeSheet));
    sheet.appendChild(top);
    var body = el('div', 'ed-sheet-body'); sheet.appendChild(body);
    body.appendChild(el('p', 'ed-help', 'Changes show on the page right away. Press Save in the editor box to publish. A profile link left empty shows as "to be updated".'));

    // website settings
    if (meta) {
      var ms = el('section', 'ed-card');
      ms.appendChild(el('h4', 'ed-card-title', 'Website settings'));
      ms.appendChild(field('Browser tab title', meta.title, function (v) { meta.title = v; applyMeta(); renderPanel(); }, { name: 'meta-title' }));
      ms.appendChild(field('Short description (Google / link previews)', meta.desc, function (v) { meta.desc = v; renderPanel(); }, { name: 'meta-desc', hint: 'One or two sentences about you.' }));
      body.appendChild(ms);
    }

    // links
    var ls_ = el('section', 'ed-card');
    ls_.appendChild(el('h4', 'ed-card-title', 'Profile links'));
    var L = draft.links;
    ls_.appendChild(field('Email', L.email, function (v) { L.email = v.trim(); }, { type: 'email', placeholder: 'name@example.com' }));
    [['scholar', 'Google Scholar'], ['cv', 'CV (link to PDF)'], ['orcid', 'ORCID'], ['github', 'GitHub'], ['linkedin', 'LinkedIn']].forEach(function (k) {
      ls_.appendChild(field(k[1], linkVal(L[k[0]]), linkSet(L, k[0]), { type: 'url', placeholder: 'https://…  (empty = to be updated)', name: 'link-' + k[0] }));
    });
    body.appendChild(ls_);

    // publications
    var head = el('div', 'ed-pub-head');
    head.appendChild(el('h4', 'ed-card-title', 'Publications (' + draft.publications.length + ')'));
    var add = btn('ed-btn ed-primary', '+ Add publication', function () {
      draft.publications.unshift({ id: 'pub' + Date.now(), title: '', authors: [{ name: C.me, url: '' }], venue: '', year: String(new Date().getFullYear()), status: 'Under review', presented: false, tags: [], award: '', location: '', type: '', image: '', project: TBA, paper: TBA, code: TBA, showProject: false, showPaper: false, showCode: false });
      changed(); renderSheet();
      var t = sheet.querySelector('.ed-card[data-id] input'); if (t) t.focus();
    });
    add.id = 'ed-add-pub'; add.disabled = busy;
    head.appendChild(add); body.appendChild(head);

    draft.publications.forEach(function (p, i) {
      var card = el('section', 'ed-card'); card.setAttribute('data-id', p.id);
      var row = el('div', 'ed-pub-row');
      var thumb = el('img', 'ed-thumb'); thumb.alt = '';
      thumb.src = (pubPics[p.id] && pubPics[p.id].url) || SP.safeUrl(p.image) || C.defaultPubImage;
      var pics = el('div', 'ed-pics');
      var file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
      file.onchange = function () {
        var f = file.files && file.files[0]; file.value = '';
        readImage(f).then(function (r) { pubPics[p.id] = r; changed(); renderSheet(); }).catch(function (e) { setStatus(e.message); });
      };
      var upb = btn('ed-mini', 'Upload picture', function () { file.click(); }); upb.disabled = busy;
      var rmb = btn('ed-mini ed-danger', 'Remove picture', function () { delete pubPics[p.id]; p.image = ''; changed(); renderSheet(); });
      rmb.disabled = busy || !(pubPics[p.id] || p.image);
      pics.appendChild(upb); pics.appendChild(rmb); pics.appendChild(file);
      var tw = el('div', 'ed-thumb-wrap'); tw.appendChild(thumb); tw.appendChild(pics);
      row.appendChild(tw);

      var f = el('div', 'ed-fields');
      f.appendChild(field('Paper title', p.title, function (v) { p.title = v; }, { placeholder: 'To be updated' }));
      f.appendChild(authorsEditor(p));
      f.appendChild(typeEditor(p));
      f.appendChild(field('Venue / journal', p.venue, function (v) { p.venue = v; }, { placeholder: 'e.g. IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)' }));
      var two = el('div', 'ed-two');
      two.appendChild(field('Year', p.year, function (v) { p.year = v.trim(); }, { inputmode: 'numeric', placeholder: '2027' }));
      two.appendChild(field('Status', p.status, function (v) { p.status = v; if (v !== 'Accepted') p.presented = false; setTimeout(renderSheet, 0); }, { options: STATUSES }));
      f.appendChild(two);
      f.appendChild(field('Location (city / institute, country)', p.location || '', function (v) { p.location = v.trim(); }, { placeholder: 'e.g. NIT Calicut, India  ·  Seattle, USA', hint: 'Where the conference is held. Leave empty to hide.' }));
      var pr = el('label', 'ed-check');
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!p.presented; cb.disabled = busy || p.status !== 'Accepted';
      cb.onchange = function () { p.presented = cb.checked; changed(); };
      pr.appendChild(cb); pr.appendChild(el('span', null, ' Presented at the venue (shows "Accepted · Presented")'));
      f.appendChild(pr);
      f.appendChild(tagsEditor(p));
      f.appendChild(field('Other award (optional)', p.award, function (v) { p.award = v; }, { placeholder: 'e.g. Outstanding Paper Honorable Mention', hint: 'Any other award name; it shows as a gold badge. Leave empty if none.' }));
      f.appendChild(el('p', 'ed-help', 'A link appears on the website only when it is filled in AND "Show on website" is ticked.'));
      [['project', 'showProject', 'Project page link'], ['paper', 'showPaper', 'Paper link (official, for reviewers)'], ['code', 'showCode', 'Code link']].forEach(function (k) {
        f.appendChild(field(k[2], linkVal(p[k[0]]), linkSet(p, k[0]), { type: 'url', placeholder: 'https://…  (empty = not shown)', name: 'pub-' + k[0] }));
        var sl = el('label', 'ed-check ed-show');
        var sc = el('input'); sc.type = 'checkbox'; sc.checked = p[k[1]] === true; sc.disabled = busy; sc.name = 'show-' + k[0];
        sc.onchange = function () { p[k[1]] = sc.checked; changed(); };
        sl.appendChild(sc); sl.appendChild(el('span', null, ' Show ' + k[0] + ' link on website'));
        f.appendChild(sl);
      });
      row.appendChild(f);
      card.appendChild(row);

      var acts = el('div', 'ed-row ed-acts');
      var upq = btn('ed-btn', '↑ Up', function () { var a = draft.publications; a.splice(i - 1, 0, a.splice(i, 1)[0]); changed(); renderSheet(); });
      upq.disabled = busy || i === 0; upq.setAttribute('aria-label', 'Move up');
      var dn = btn('ed-btn', '↓ Down', function () { var a = draft.publications; a.splice(i + 1, 0, a.splice(i, 1)[0]); changed(); renderSheet(); });
      dn.disabled = busy || i === draft.publications.length - 1; dn.setAttribute('aria-label', 'Move down');
      var del = btn('ed-btn ed-danger-btn', 'Delete', function () {
        if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Sure? Delete'; return; }
        draft.publications.splice(i, 1); delete pubPics[p.id]; changed(); renderSheet();
      });
      del.disabled = busy;
      acts.appendChild(upq); acts.appendChild(dn); acts.appendChild(del);
      card.appendChild(acts);
      body.appendChild(card);
    });
    body.scrollTop = y;
  }


  // ---------------- whole-page editing (text, links, pictures, items) ----------------
  var LEAF_SEL = 'h1,h2,h3,h4,p,li,td,th,nav,div';
  var BLOCK_SEL = 'div,p,ul,ol,li,table,tr,td,th,h1,h2,h3,h4,h5,img,picture,figure,article,form,nav,section,header,footer';
  var pageOn = false, pageSnap = '', rawSnap = null, pageTimer = 0;
  function roots() { return [].slice.call(document.querySelectorAll('[data-edit]')); }
  function leavesOf(root) {
    var c = [root].concat([].slice.call(root.querySelectorAll(LEAF_SEL))).filter(function (e) {
      return e.matches(LEAF_SEL) && !e.closest('[data-noedit]') && !e.querySelector(BLOCK_SEL) &&
        (e.textContent.trim() || /^(H[1-4]|P|LI|TD|TH)$/.test(e.tagName));
    });
    return c.filter(function (e) { return !c.some(function (o) { return o !== e && o.contains(e); }); });
  }
  function fixUrl(u) {
    u = String(u || '').trim(); if (!u) return '';
    if (/^\s*javascript:/i.test(u)) return '';
    if (/^(https?:|mailto:|tel:|#|\/|assets\/)/i.test(u)) return u;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u)) return 'mailto:' + u;
    return 'https://' + u;
  }
  function cleanNode(root, map) {
    [].slice.call(root.querySelectorAll('script,style,iframe,object,embed,[data-ed-ui]')).forEach(function (x) { x.remove(); });
    [root].concat([].slice.call(root.querySelectorAll('*'))).forEach(function (e) {
      ['contenteditable', 'spellcheck', 'data-ed-leaf'].forEach(function (a) { e.removeAttribute(a); });
      [].slice.call(e.attributes).forEach(function (a) { if (/^on/i.test(a.name)) e.removeAttribute(a.name); });
      if (e.hasAttribute('href') && /^\s*javascript:/i.test(e.getAttribute('href'))) e.removeAttribute('href');
      if (e.classList && e.classList.length) {
        ['reveal', 'in', 'active', 'tip-on', 'waves-effect', 'waves-light'].forEach(function (c) { e.classList.remove(c); });
        [].slice.call(e.classList).forEach(function (c) { if (/^ed-/.test(c)) e.classList.remove(c); });
      }
      if (e.hasAttribute('class') && !e.getAttribute('class').trim()) e.removeAttribute('class');
      if (e.classList && e.classList.contains('project-gallery-return')) e.removeAttribute('style');
      if (e.hasAttribute('style') && !e.getAttribute('style').trim()) e.removeAttribute('style');
      if (e.tagName === 'IMG' && e.getAttribute('data-slot')) {
        var u = SP.safeUrl(map[e.getAttribute('data-slot')]), d = e.getAttribute('data-def') || e.getAttribute('src');
        e.setAttribute('data-def', d); e.setAttribute('src', u || d);
        if (u) e.removeAttribute('srcset');
      }
    });
    return root;
  }
  function serializeRoots(map) {
    var o = {};
    roots().forEach(function (r) { o[r.getAttribute('data-edit')] = cleanNode(r.cloneNode(true), map).innerHTML; });
    return JSON.stringify(o);
  }
  function snapPage() {
    pageSnap = serializeRoots(SP.map); pageDirty = false;
    rawSnap = {}; roots().forEach(function (r) { rawSnap[r.getAttribute('data-edit')] = r.innerHTML; });
  }
  function checkPage() { pageDirty = serializeRoots(SP.map) !== pageSnap; renderPanel(); }
  function pageChanged() { clearTimeout(pageTimer); pageTimer = setTimeout(checkPage, 250); schedule(); }
  function afterDomSwap() {
    [].slice.call(document.querySelectorAll('[data-edit] .reveal')).forEach(function (e) { e.classList.add('in'); });
    rebuildBars(); SP.applyMap(SP.map, slotPending); if (SP.galleryReturn) SP.galleryReturn();
    watchBoxes(); if (pageOn) markLeaves(true);
  }
  function restorePage() {
    if (!rawSnap) return;
    roots().forEach(function (r) { var k = r.getAttribute('data-edit'); if (k in rawSnap) r.innerHTML = rawSnap[k]; });
    pageDirty = false; curItem = null; afterDomSwap();
  }
  // If the page in this browser is older than the saved page on GitHub (the website is cached for a
  // few minutes after a save), load the newest text first so a new save never undoes an earlier one.
  function syncFromRepo() {
    if (!token || pageDirty) return;
    ghRaw('index.html').then(function (src) {
      if (pageDirty) return;
      var doc = new DOMParser().parseFromString(src, 'text/html'), changedAny = false;
      roots().forEach(function (r) {
        var k = r.getAttribute('data-edit'), b = doc.querySelector('[data-edit="' + k + '"]');
        if (!b) return;
        var fresh = cleanNode(document.importNode(b, true), SP.map).innerHTML;
        var mine = cleanNode(r.cloneNode(true), SP.map).innerHTML;
        if (fresh !== mine) { r.innerHTML = b.innerHTML; changedAny = true; }
      });
      if (!metaDirty()) {
        var t = doc.querySelector('title'), d = doc.querySelector('meta[name="description"]');
        var fm = { title: t ? t.textContent : meta.title, desc: d ? d.getAttribute('content') : meta.desc };
        if (JSON.stringify(fm) !== metaSnap) { meta = fm; metaSnap = JSON.stringify(fm); applyMeta(); }
      }
      if (changedAny) { afterDomSwap(); snapPage(); setStatus('Loaded the latest saved version of the page.'); }
    }).catch(function () {});
  }
  function buildIndex(nextMap, nextData) {
    return ghRaw('index.html').then(function (src) {
      var doc = new DOMParser().parseFromString(src, 'text/html');
      roots().forEach(function (r) {
        var b = doc.querySelector('[data-edit="' + r.getAttribute('data-edit') + '"]');
        if (b) b.innerHTML = cleanNode(r.cloneNode(true), nextMap).innerHTML;
      });
      var nd = SP.normalize(nextData);
      var pl = doc.getElementById('pub-list'); if (pl) pl.innerHTML = SP.pubsHTML(nd.publications);
      SP.applyLinks(nd.links, doc);
      if (metaDirty()) {
        var t = doc.querySelector('title'); if (t) t.textContent = meta.title;
        [['meta[name="description"]', meta.desc], ['meta[property="og:description"]', meta.desc]].forEach(function (m) {
          var e = doc.querySelector(m[0]); if (e) e.setAttribute('content', m[1]);
        });
      }
      return { src: src, doc: doc, html: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML + '\n' };
    });
  }
  function applyMeta() { if (meta) document.title = meta.title; }

  // -- turning editing on / off --
  function markLeaves(on) {
    roots().forEach(function (r) {
      leavesOf(r).forEach(function (l) {
        if (on) { l.setAttribute('contenteditable', 'true'); l.setAttribute('spellcheck', 'true'); l.setAttribute('data-ed-leaf', ''); }
        else { l.removeAttribute('contenteditable'); l.removeAttribute('spellcheck'); l.removeAttribute('data-ed-leaf'); }
      });
      [].slice.call(r.querySelectorAll('.arrow-live, i.fas, i.fab, i.ai')).forEach(function (x) { if (on) x.setAttribute('contenteditable', 'false'); else x.removeAttribute('contenteditable'); });
    });
  }
  function setPageMode(on) {
    if (on === pageOn) return;
    pageOn = on;
    document.documentElement.classList.toggle('ed-page', on);
    markLeaves(on);
    if (!on) { curItem = null; ibar.style.display = 'none'; hideTb(); }
    else setStatus('Click any text to change it. Select words for Bold / Italic / Link. Use the item buttons to add, copy, move or delete.');
    renderPanel(); schedule();
  }
  // links inside the page must not navigate while editing
  window.addEventListener('click', function (e) {
    if (!pageOn) return;
    var t = e.target;
    if (t.closest('.ed-panel,.ed-sheet,.ed-bar,[data-ed-ui]')) return;
    var a = t.closest('a,[data-scroll]');
    if (a && a.closest('[data-edit]') && !a.closest('[data-noedit]')) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!pageOn || e.key !== 'Enter' || !e.target.closest || !e.target.closest('[data-ed-leaf]')) return;
    e.preventDefault();
    if (!document.execCommand('insertLineBreak')) document.execCommand('insertHTML', false, '<br>');
  });
  // Typing inside a link keeps the text inside that link in every browser (Safari would otherwise
  // leave the link after the first letter, e.g. when renaming "Tata Consultancy Services").
  function caretAt(node, off) { var r = document.createRange(); r.setStart(node, off); r.collapse(true); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
  function linkOf(n, leaf) { n = n && (n.nodeType === 1 ? n : n.parentElement); var a = n && n.closest && n.closest('a'); return a && leaf.contains(a) ? a : null; }
  document.addEventListener('beforeinput', function (e) {
    if (!pageOn || e.inputType !== 'insertText' || !e.data) return;
    var leaf = e.target.closest && e.target.closest('[data-ed-leaf]'); if (!leaf) return;
    var s = window.getSelection(); if (!s || !s.rangeCount) return;
    var r = s.getRangeAt(0), a = linkOf(r.startContainer, leaf), tn;
    if (!r.collapsed) {
      var only = leaf.querySelectorAll('a');
      var whole = only.length === 1 && r.toString().trim() === leaf.textContent.trim() && only[0].textContent.trim() === leaf.textContent.trim();
      if (whole) a = only[0];
      else if (!a || a !== linkOf(r.endContainer, leaf)) return;
      e.preventDefault();
      if (whole) { a.textContent = e.data; tn = a.firstChild; caretAt(tn, tn.length); }
      else { r.deleteContents(); tn = document.createTextNode(e.data); r.insertNode(tn); caretAt(tn, tn.length); }
      pageChanged(); return;
    }
    if (a && r.startContainer.nodeType === 3) {
      e.preventDefault();
      tn = r.startContainer; var off = r.startOffset; tn.insertData(off, e.data); caretAt(tn, off + e.data.length);
      pageChanged();
    }
  });
  document.addEventListener('paste', function (e) {
    if (!pageOn || !e.target.closest || !e.target.closest('[data-ed-leaf]')) return;
    e.preventDefault();
    var t = (e.clipboardData || window.clipboardData).getData('text/plain') || '';
    document.execCommand('insertText', false, t);
  });
  document.addEventListener('drop', function (e) { if (pageOn && e.target.closest && e.target.closest('[data-ed-leaf]')) e.preventDefault(); });
  document.addEventListener('input', function (e) { if (pageOn && e.target.closest && e.target.closest('[data-edit]')) pageChanged(); });

  // -- item buttons: up / down / copy / delete --
  var ibar = el('div', 'ed-ibar'); ibar.setAttribute('data-ed-ui', ''); ibar.style.display = 'none';
  var curItem = null;
  function sibs(it) { return [].slice.call(it.parentNode.children).filter(function (x) { return x.hasAttribute('data-repeat'); }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  var iUp = btn('ed-ib', '↑', function () { var l = sibs(curItem), i = l.indexOf(curItem); if (i > 0) { curItem.parentNode.insertBefore(curItem, l[i - 1]); pageChanged(); } });
  var iDn = btn('ed-ib', '↓', function () { var l = sibs(curItem), i = l.indexOf(curItem); if (i < l.length - 1) { curItem.parentNode.insertBefore(l[i + 1], curItem); pageChanged(); } });
  var iCp = btn('ed-ib', '⧉ Copy', function () {
    var c = curItem.cloneNode(true), sfx = uid();
    [c].concat([].slice.call(c.querySelectorAll('[id]'))).forEach(function (e) {
      if (!e.id) return;
      var old = e.id, nu = old.replace(/-x[a-z0-9]+$/, '') + '-x' + sfx;
      e.id = nu;
      [c].concat([].slice.call(c.querySelectorAll('*'))).forEach(function (x) {
        ['aria-labelledby', 'aria-describedby', 'for'].forEach(function (a) { if (x.getAttribute(a) === old) x.setAttribute(a, nu); });
        if (x.getAttribute('href') === '#' + old) x.setAttribute('href', '#' + nu);
      });
    });
    [].slice.call(c.querySelectorAll('img[data-slot]')).forEach(function (img) {
      var old = img.getAttribute('data-slot');
      var shown = SP.safeUrl(SP.map[old]) || img.getAttribute('data-def');
      img.setAttribute('data-slot', old.replace(/-x[a-z0-9]+$/, '') + '-x' + sfx);
      img.setAttribute('data-def', shown); img.setAttribute('src', shown); img.removeAttribute('srcset');
    });
    curItem.parentNode.insertBefore(c, curItem.nextSibling);
    if (c.classList.contains('reveal')) c.classList.add('in');
    rebuildBars(); if (pageOn) markLeaves(true); if (SP.galleryReturn) SP.galleryReturn();
    setItem(c); pageChanged();
    var f = c.querySelector('[data-ed-leaf]'); if (f) f.focus();
  });
  var iDel = btn('ed-ib ed-ib-del', '✕ Delete', function () {
    if (sibs(curItem).length < 2) return;
    if (!iDel.dataset.sure) { iDel.dataset.sure = '1'; iDel.textContent = 'Sure? Delete'; return; }
    var gone = curItem;
    [].slice.call(gone.querySelectorAll('img[data-slot]')).forEach(function (img) { delete slotPending[img.getAttribute('data-slot')]; });
    gone.remove(); setItem(null); rebuildBars(); if (SP.galleryReturn) SP.galleryReturn(); pageChanged(); renderPanel();
  });
  [iUp, iDn, iCp, iDel].forEach(function (b) { b.addEventListener('mousedown', function (e) { e.preventDefault(); }); ibar.appendChild(b); });
  iUp.setAttribute('aria-label', 'Move item up'); iDn.setAttribute('aria-label', 'Move item down');
  iCp.setAttribute('aria-label', 'Copy this item (add a new one below)'); iDel.setAttribute('aria-label', 'Delete this item');
  document.body.appendChild(ibar);
  function setItem(it) {
    if (it !== curItem) { iDel.dataset.sure = ''; iDel.textContent = '✕ Delete'; }
    curItem = it; placeItemBar();
  }
  function placeItemBar() {
    if (!pageOn || !curItem || !document.body.contains(curItem)) { ibar.style.display = 'none'; return; }
    var l = sibs(curItem), i = l.indexOf(curItem);
    iUp.disabled = busy || i <= 0; iDn.disabled = busy || i >= l.length - 1; iDel.disabled = busy || l.length < 2; iCp.disabled = busy;
    var r = curItem.getBoundingClientRect();
    var box = curItem.closest('.news-scrollable, .project-gallery, .interests-gallery');
    if (box) { var b = box.getBoundingClientRect(); if (r.bottom < b.top + 8 || r.top > b.bottom - 8 || r.right < b.left + 8 || r.left > b.right - 8) { ibar.style.display = 'none'; return; } }
    ibar.style.display = '';
    var top = r.top + window.pageYOffset - ibar.offsetHeight - 2;
    if (r.top - ibar.offsetHeight < 64) top = r.top + window.pageYOffset + 2;
    ibar.style.top = Math.max(0, top) + 'px';
    ibar.style.left = Math.max(4, Math.min(r.right + window.pageXOffset - ibar.offsetWidth, document.documentElement.clientWidth + window.pageXOffset - ibar.offsetWidth - 4)) + 'px';
  }
  function pickItem(e) {
    if (!pageOn || !e.target.closest || e.target.closest('[data-ed-ui]')) return;
    var it = e.target.closest('[data-edit] [data-repeat]');
    if (it) setItem(it);
  }
  document.addEventListener('mouseover', pickItem);
  document.addEventListener('focusin', pickItem);
  document.addEventListener('touchstart', pickItem, { passive: true });

  // -- text toolbar: Bold / Italic / Link (and edit / open / remove a link) --
  var tb = el('div', 'ed-tb'); tb.setAttribute('data-ed-ui', ''); tb.style.display = 'none'; tb.setAttribute('role', 'toolbar'); tb.setAttribute('aria-label', 'Text tools');
  var tbB = btn('ed-tbb', 'B', function () { document.execCommand('bold'); pageChanged(); }); tbB.style.fontWeight = '800'; tbB.setAttribute('aria-label', 'Bold');
  var tbI = btn('ed-tbb', 'I', function () { document.execCommand('italic'); pageChanged(); }); tbI.style.fontStyle = 'italic'; tbI.setAttribute('aria-label', 'Italic');
  var tbL = btn('ed-tbb', '🔗 Link', function () { savedRange = curRange(); curA = null; showLinkInput(''); });
  var tbUrl = el('input', 'ed-tb-url'); tbUrl.type = 'url'; tbUrl.placeholder = 'https://…'; tbUrl.setAttribute('aria-label', 'Link address');
  var tbOk = btn('ed-tbb ed-tbb-ok', 'Apply', applyLink);
  var tbOpen = btn('ed-tbb', 'Open ↗', function () { if (curA) window.open(curA.href, '_blank', 'noopener'); });
  var tbUn = btn('ed-tbb', 'Remove link', function () {
    if (!curA) return; var p = curA.parentNode; while (curA.firstChild) p.insertBefore(curA.firstChild, curA); curA.remove(); curA = null; hideTb(); pageChanged();
  });
  [tbB, tbI, tbL, tbUrl, tbOk, tbOpen, tbUn].forEach(function (x) { tb.appendChild(x); if (x !== tbUrl) x.addEventListener('mousedown', function (e) { e.preventDefault(); }); });
  tbUrl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyLink(); } if (e.key === 'Escape') hideTb(); });
  document.body.appendChild(tb);
  var savedRange = null, curA = null, tbMode = '', tbAnchor = null;
  function curRange() { var s = window.getSelection(); return s && s.rangeCount ? s.getRangeAt(0).cloneRange() : null; }
  function show(xs) { [tbB, tbI, tbL, tbUrl, tbOk, tbOpen, tbUn].forEach(function (x) { x.style.display = xs.indexOf(x) >= 0 ? '' : 'none'; }); }
  function hideTb() { tb.style.display = 'none'; tbMode = ''; tbAnchor = null; }
  function showLinkInput(v) { tbMode = 'url'; show(curA ? [tbUrl, tbOk, tbOpen, tbUn] : [tbUrl, tbOk]); tbUrl.value = v; tb.style.display = ''; placeTb(); tbUrl.focus(); }
  function applyLink() {
    var u = fixUrl(tbUrl.value);
    if (curA) { if (u) curA.setAttribute('href', u); }
    else if (u && savedRange && !savedRange.collapsed) {
      var s = window.getSelection(); s.removeAllRanges(); s.addRange(savedRange);
      document.execCommand('createLink', false, u);
      var leaf = (savedRange.commonAncestorContainer.nodeType === 1 ? savedRange.commonAncestorContainer : savedRange.commonAncestorContainer.parentElement).closest('[data-ed-leaf]');
      if (leaf) [].slice.call(leaf.querySelectorAll('a')).forEach(function (a) { if (a.getAttribute('href') === u && /^https?:/i.test(u)) { a.target = '_blank'; a.rel = 'external nofollow noopener'; } });
    }
    if (curA && /^https?:/i.test(u)) { curA.target = '_blank'; curA.rel = 'external nofollow noopener'; }
    hideTb(); pageChanged();
  }
  document.addEventListener('selectionchange', function () {
    if (!pageOn || tbMode === 'url' && tb.contains(document.activeElement)) return;
    var s = window.getSelection();
    if (!s || !s.rangeCount) { hideTb(); return; }
    var n = s.anchorNode; n = n && (n.nodeType === 1 ? n : n.parentElement);
    var leaf = n && n.closest && n.closest('[data-ed-leaf]');
    if (!leaf) { if (!tb.contains(document.activeElement)) hideTb(); return; }
    var a = n.closest('a');
    if (a && leaf.contains(a)) { curA = a; tbMode = 'link'; tbAnchor = a; show([tbUrl, tbOk, tbOpen, tbUn]); tbUrl.value = a.getAttribute('href') || ''; tb.style.display = ''; placeTb(); return; }
    curA = null;
    if (!s.isCollapsed) { tbMode = 'fmt'; tbAnchor = null; show([tbB, tbI, tbL]); tb.style.display = ''; placeTb(); return; }
    hideTb();
  });
  function placeTb() {
    if (tb.style.display === 'none') return;
    var r = null;
    if (tbAnchor) r = tbAnchor.getBoundingClientRect();
    else { var rg = (tbMode === 'url' && savedRange) ? savedRange : curRange(); if (rg) r = rg.getBoundingClientRect(); }
    if (!r || (!r.width && !r.height)) return;
    var top = r.top + window.pageYOffset - tb.offsetHeight - 8;
    if (r.top - tb.offsetHeight < 70) top = r.bottom + window.pageYOffset + 8;
    tb.style.top = top + 'px';
    tb.style.left = Math.max(4, Math.min(r.left + window.pageXOffset, document.documentElement.clientWidth + window.pageXOffset - tb.offsetWidth - 4)) + 'px';
  }

  // ---------------- start ----------------
  function start() {
    var md = document.querySelector('meta[name="description"]');
    meta = { title: document.title, desc: md ? md.getAttribute('content') : '' }; metaSnap = JSON.stringify(meta);
    snapPage();
    renderPanel(); refreshBars();
    if (token) ensureBranch().then(syncFromRepo).catch(function (e) { setStatus('Token problem: ' + e.message); });
  }
  if (SP.ready) SP.ready.then(start, start); else start();
})();
