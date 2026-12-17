/*
 * editor.js – owner edit mode, loaded by site.js only after visiting /#admin
 *
 *  - Pictures: Upload / Delete on every picture marked data-slot (profile, logos, projects ...)
 *  - "Publications & links": add, edit, reorder or delete publications
 *    (title, authors, venue, year, status, picture, project page, paper, code)
 *    and set the Email, Google Scholar, CV, ORCID, GitHub and LinkedIn links.
 *  - Save: commits the pictures to assets/uploads/ and the data to
 *    assets/data/site.json + assets/data/images.json in the GitHub repo.
 *    The token is kept only in this browser (localStorage).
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
  function changeCount() { return Object.keys(slotPending).length + (dataDirty() ? 1 : 0); }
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
    SP.applyMap(SP.map); renderPreview(); refreshBars(); closeSheet(); setStatus('Changes discarded.');
  }
  function exitAdmin() {
    if (changeCount()) { setStatus('You have unsaved changes. Save or Discard first.'); return; }
    ss('sp_admin', null); ss('sp_admin_min', null);
    document.documentElement.classList.remove('ed-admin');
    panel.remove(); bars.forEach(function (b) { b.el.remove(); }); closeSheet();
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
      ls(TOKEN_KEY, t); setStatus('Connected to ' + C.repo + ' (' + branch + ').');
    }).catch(function (e) { token = null; ls(TOKEN_KEY, null); setStatus('Could not connect: ' + e.message); });
  }
  function utf8b64(s) { return btoa(unescape(encodeURIComponent(s))); }
  function owned(p) { return typeof p === 'string' && p.indexOf(C.uploadDir) === 0; }

  function saveAll() {
    if (busy || !changeCount() || !token) return;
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
    chain = chain.then(function () {
      var w = [];
      if (JSON.stringify(nextMap) !== JSON.stringify(SP.map)) w.push(putFile(C.mapPath, utf8b64(JSON.stringify(nextMap, null, 2) + '\n'), 'Update images.json'));
      return Promise.all(w).then(function () {
        if (JSON.stringify(nextData) !== JSON.stringify(SP.data)) return putFile(C.dataPath, utf8b64(JSON.stringify(nextData, null, 2) + '\n'), 'Update site.json');
      });
    }).then(function () {
      // remove uploaded pictures nothing uses any more
      var after = new Set();
      Object.keys(nextMap).forEach(function (k) { if (owned(nextMap[k])) after.add(nextMap[k]); });
      nextData.publications.forEach(function (p) { if (owned(p.image)) after.add(p.image); });
      var unused = []; before.forEach(function (p) { if (!after.has(p)) unused.push(p); });
      return unused.reduce(function (c, p) { return c.then(function () { return delFile(p, 'Remove unused picture'); }); }, Promise.resolve());
    });
    chain.then(function () {
      SP.map = nextMap; SP.data = SP.normalize(nextData);
      slotPending = {}; pubPics = {}; draft = null;
      SP.applyMap(SP.map); renderPreview();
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
  SP.imgs.forEach(function (img) {
    var slot = img.dataset.slot;
    var bar = el('div', 'ed-bar');
    var file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    var up = btn('ed-mini', 'Upload', function () { file.click(); });
    var del = btn('ed-mini ed-danger', 'Delete', function () {
      if (slotPending[slot] && slotPending[slot].kind === 'put' && !SP.map[slot]) delete slotPending[slot];
      else slotPending[slot] = { kind: 'del' };
      SP.showSlot(slot, img.dataset.def); statusMsg = ''; renderPanel(); refreshBars();
    });
    var tag = el('span', 'ed-tag', 'unsaved');
    file.onchange = function () {
      var f = file.files && file.files[0]; file.value = '';
      readImage(f).then(function (r) {
        slotPending[slot] = { kind: 'put', b64: r.b64, ext: r.ext };
        SP.showSlot(slot, r.url); statusMsg = ''; renderPanel(); refreshBars();
      }).catch(function (e) { setStatus(e.message); });
    };
    bar.appendChild(up); bar.appendChild(del); bar.appendChild(tag); bar.appendChild(file);
    document.body.appendChild(bar);
    bars.push({ el: bar, img: img, slot: slot, up: up, del: del, tag: tag });
  });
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
      b.el.style.maxWidth = Math.max(r.width - 8, 60) + 'px';
    });
  }
  var raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; place(); }); }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('load', schedule);
  [].slice.call(document.querySelectorAll('.project-gallery, .interests-gallery')).forEach(function (g) { g.addEventListener('scroll', schedule, { passive: true }); });
  SP.imgs.forEach(function (i) { i.addEventListener('load', schedule); });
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

  function renderSheet() {
    if (!sheet || !sheet.classList.contains('ed-open')) return;
    var y = sheet.querySelector('.ed-sheet-body') ? sheet.querySelector('.ed-sheet-body').scrollTop : 0;
    sheet.innerHTML = '';
    var top = el('div', 'ed-sheet-top');
    top.appendChild(el('h3', 'ed-sheet-title', 'Publications & links'));
    top.appendChild(btn('ed-btn ed-primary', 'Done', closeSheet));
    sheet.appendChild(top);
    var body = el('div', 'ed-sheet-body'); sheet.appendChild(body);
    body.appendChild(el('p', 'ed-help', 'Changes show on the page right away. Press Save in the editor box to publish. Leave a link empty for "' + TBA + '" (it is then not shown as a link).'));

    // links
    var ls_ = el('section', 'ed-card');
    ls_.appendChild(el('h4', 'ed-card-title', 'Profile links'));
    var L = draft.links;
    ls_.appendChild(field('Email', L.email, function (v) { L.email = v.trim(); }, { type: 'email', placeholder: 'name@example.com' }));
    [['scholar', 'Google Scholar'], ['cv', 'CV (link to PDF)'], ['orcid', 'ORCID'], ['github', 'GitHub'], ['linkedin', 'LinkedIn']].forEach(function (k) {
      ls_.appendChild(field(k[1], linkVal(L[k[0]]), linkSet(L, k[0]), { type: 'url', placeholder: TBA + ' — https://…', name: 'link-' + k[0] }));
    });
    body.appendChild(ls_);

    // publications
    var head = el('div', 'ed-pub-head');
    head.appendChild(el('h4', 'ed-card-title', 'Publications (' + draft.publications.length + ')'));
    var add = btn('ed-btn ed-primary', '+ Add publication', function () {
      draft.publications.unshift({ id: 'pub' + Date.now(), title: '', authors: [{ name: C.me, url: '' }], venue: '', year: String(new Date().getFullYear()), status: 'Under review', presented: false, tags: [], award: '', image: '', project: TBA, paper: TBA, code: TBA });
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
      f.appendChild(field('Venue / journal', p.venue, function (v) { p.venue = v; }, { placeholder: 'e.g. IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)' }));
      var two = el('div', 'ed-two');
      two.appendChild(field('Year', p.year, function (v) { p.year = v.trim(); }, { inputmode: 'numeric', placeholder: '2027' }));
      two.appendChild(field('Status', p.status, function (v) { p.status = v; if (v !== 'Accepted') p.presented = false; setTimeout(renderSheet, 0); }, { options: STATUSES }));
      f.appendChild(two);
      var pr = el('label', 'ed-check');
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!p.presented; cb.disabled = busy || p.status !== 'Accepted';
      cb.onchange = function () { p.presented = cb.checked; changed(); };
      pr.appendChild(cb); pr.appendChild(el('span', null, ' Presented at the venue (shows "Accepted · Presented")'));
      f.appendChild(pr);
      f.appendChild(tagsEditor(p));
      f.appendChild(field('Other award (optional)', p.award, function (v) { p.award = v; }, { placeholder: 'e.g. Outstanding Paper Honorable Mention', hint: 'Any other award name; it shows as a gold badge. Leave empty if none.' }));
      f.appendChild(field('Project page link', linkVal(p.project), linkSet(p, 'project'), { type: 'url', placeholder: TBA }));
      f.appendChild(field('Paper link', linkVal(p.paper), linkSet(p, 'paper'), { type: 'url', placeholder: TBA }));
      f.appendChild(field('Code link', linkVal(p.code), linkSet(p, 'code'), { type: 'url', placeholder: TBA }));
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

  // ---------------- start ----------------
  function start() {
    renderPanel(); refreshBars();
    if (token) ensureBranch().catch(function (e) { setStatus('Token problem: ' + e.message); });
  }
  if (SP.ready) SP.ready.then(start, start); else start();
})();
