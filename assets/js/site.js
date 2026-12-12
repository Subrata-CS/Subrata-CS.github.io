/*
 * site.js – fills the page from two small data files:
 *   assets/data/site.json    links (Scholar, CV, ORCID, ...) and the publication list
 *   assets/data/images.json  pictures uploaded for the image slots (<img data-slot="...">)
 * Edit them without code: open https://subrata-cs.github.io/#admin  (see README.md)
 *
 * A link whose value is "to be added" (or empty) is not shown as a link.
 */
(function () {
  'use strict';

  var CONFIG = {
    repo: 'Subrata-CS/Subrata-CS.github.io',
    dataPath: 'assets/data/site.json',
    mapPath: 'assets/data/images.json',
    uploadDir: 'assets/uploads/',
    maxSide: 2400,
    me: 'Subrata Pramanik',
    defaultPubImage: 'assets/img/pub_placeholder.png'
  };
  var TBA = 'to be added';

  // Used until site.json loads (and if it cannot load). Keep in step with site.json.
  var DEFAULT = {
    links: {
      email: 'pmm2024003@iiita.ac.in',
      scholar: TBA,
      cv: TBA,
      orcid: 'https://orcid.org/0009-0001-5676-4312',
      github: 'https://github.com/Subrata-CS',
      linkedin: 'https://www.linkedin.com/in/subrata-cs'
    },
    publications: [
      { id: 'cvip2026', title: 'MVDocR: Multi-Hop Visual Document Retrieval via Hypothetical Expansion', authors: 'Subrata Pramanik, et al.', venue: 'International Conference on Computer Vision and Image Processing (CVIP)', year: '2026', status: 'Accepted', presented: true, image: 'assets/img/pub_cvip.jpg', project: TBA, paper: TBA, code: TBA },
      { id: 'cvpr2027', title: 'To be updated', authors: 'Subrata Pramanik, et al.', venue: 'IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)', year: '2027', status: 'Under review', image: 'assets/img/pub_cvpr.jpg', project: TBA, paper: TBA, code: TBA },
      { id: 'rait2027', title: 'To be updated', authors: 'Subrata Pramanik, et al.', venue: 'International Conference on Recent Advances in Information Technology (RAIT)', year: '2027', status: 'Under review', image: 'assets/img/pub_rait.jpg', project: TBA, paper: TBA, code: TBA },
      { id: 'tpami', title: 'To be updated', authors: 'Subrata Pramanik, et al.', venue: 'IEEE Transactions on Pattern Analysis and Machine Intelligence (TPAMI)', year: '', status: 'Under review', image: 'assets/img/pub_tpami.jpg', project: TBA, paper: TBA, code: TBA },
      { id: 'tvcg', title: 'To be updated', authors: 'Subrata Pramanik, et al.', venue: 'IEEE Transactions on Visualization and Computer Graphics (TVCG)', year: '', status: 'Under review', image: 'assets/img/pub_tvcg.jpg', project: TBA, paper: TBA, code: TBA }
    ]
  };

  var LINK_LABELS = { email: 'Email', scholar: 'Google Scholar', cv: 'CV', orcid: 'ORCID', github: 'GitHub', linkedin: 'LinkedIn' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // Only real web links, e-mail links or files inside the site count as links.
  function safeUrl(v) {
    v = String(v == null ? '' : v).trim();
    if (/^https?:\/\//i.test(v) || /^mailto:/i.test(v) || /^assets\/[\w\-./]+$/.test(v)) return v;
    return '';
  }
  function isEmail(v) { return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(String(v || '').trim()); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // Only two statuses exist: "Accepted" and "Under review" (anything else is mapped to one of them).
  var STATUS = { ACC: 'Accepted', REV: 'Under review' };
  function normStatus(v) { return /accept|appear|publish|present/i.test(String(v || '')) ? STATUS.ACC : STATUS.REV; }

  function normalize(d) {
    d = (d && typeof d === 'object') ? d : {};
    var out = { links: Object.assign({}, DEFAULT.links, d.links || {}), publications: Array.isArray(d.publications) ? d.publications : clone(DEFAULT.publications) };
    out.publications = out.publications.filter(function (p) { return p && typeof p === 'object'; }).map(function (p, i) {
      return {
        id: String(p.id || ('pub' + i)), title: String(p.title || ''), authors: String(p.authors || ''),
        venue: String(p.venue || ''), year: String(p.year == null ? '' : p.year), status: normStatus(p.status), presented: p.presented === true || p.presented === 'true',
        image: String(p.image || ''), project: String(p.project || TBA), paper: String(p.paper || TBA), code: String(p.code || TBA)
      };
    });
    return out;
  }

  // ---------- publications ----------
  function authorsHTML(a) {
    var me = esc(CONFIG.me);
    return esc(a).split(me).join('<strong>' + me + '</strong>');
  }
  function pubHTML(p, previewSrc) {
    var img = previewSrc || safeUrl(p.image) || CONFIG.defaultPubImage;
    var links = [['Project Page', p.project], ['Paper', p.paper], ['Code', p.code]]
      .filter(function (l) { return safeUrl(l[1]); })
      .map(function (l) { return '<a href="' + esc(safeUrl(l[1])) + '" rel="external nofollow noopener" target="_blank">' + l[0] + '</a>'; })
      .join(' / ');
    var venue = p.venue ? '<em>' + esc(p.venue) + '</em>' : '';
    if (p.year) venue += (venue ? ', ' : '') + esc(p.year);
    var acc = normStatus(p.status) === STATUS.ACC;
    var badge = '<span class="pub-status ' + (acc ? 'is-accepted' : 'is-review') + '">' +
      '<i class="fas ' + (acc ? 'fa-check-circle' : 'fa-hourglass-half') + '" aria-hidden="true"></i> ' +
      (acc ? 'Accepted' : 'Under review') + (acc && p.presented ? ' · Presented' : '') + '</span>';
    var alt = (p.title && p.title !== 'To be updated') ? p.title : (p.venue || 'Publication');
    return '\n        <table class="pub-row ' + (acc ? 'pub-accepted' : 'pub-review') + '" data-pub-id="' + esc(p.id) + '" style="padding-top: 10px;width:100%;border:0px;border-spacing:0px;border-collapse:separate;margin-right:auto;margin-left:auto;"><tbody>' +
      '\n          <tr>' +
      '\n            <td style="padding-right: 20px; width:25%;vertical-align:middle">' +
      '\n              <img src="' + esc(img) + '" alt="' + esc(alt) + '" width="160" height="160" loading="lazy" decoding="async">' +
      '\n            </td>' +
      '\n            <td width="75%" valign="middle">' +
      '\n              <p1>' +
      '\n              <strong>' + esc(p.title || 'To be updated') + '</strong>' +
      (p.authors ? '\n              <br> ' + authorsHTML(p.authors) : '') +
      (venue ? '\n              <br>' + venue : '') +
      '\n              <br>' + badge +
      (links ? '\n              <br> ' + links : '') +
      '\n              </p1>' +
      '\n            </td>' +
      '\n          </tr>' +
      '\n        </tbody></table>';
  }
  function pubsHTML(list, previews) {
    previews = previews || {};
    return list.map(function (p) { return pubHTML(p, previews[p.id]); }).join('') + '\n        ';
  }

  // ---------- links ----------
  function applyLinks(links) {
    [].slice.call(document.querySelectorAll('[data-link]')).forEach(function (a) {
      var key = a.getAttribute('data-link'), v = String(links[key] == null ? '' : links[key]).trim();
      var label = LINK_LABELS[key] || key;
      var href = key === 'email' ? (isEmail(v) ? 'mailto:' + v : '') : safeUrl(v);
      if (href) {
        a.setAttribute('href', href);
        a.classList.remove('todo');
        a.removeAttribute('aria-disabled');
        a.title = key === 'email' ? v : label;
        a.setAttribute('aria-label', a.title);
        if (key !== 'email') { a.target = '_blank'; a.rel = 'external nofollow noopener'; }
      } else {
        a.setAttribute('href', '#');
        a.classList.add('todo');
        a.setAttribute('aria-disabled', 'true');
        a.title = label + ' (' + TBA + ')';
        a.setAttribute('aria-label', a.title);
        a.removeAttribute('target');
      }
    });
    var line = document.getElementById('scholar-line');
    if (line) {
      var s = safeUrl(links.scholar);
      line.innerHTML = s
        ? 'For the full list, please visit my <a href="' + esc(s) + '" rel="external nofollow noopener" target="_blank">Google Scholar</a>.'
        : 'For the full list, please visit my Google Scholar.'; // link: "to be added" in site.json
    }
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.todo');
    if (a) e.preventDefault();
  });

  // ---------- image slots ----------
  var imgs = [].slice.call(document.querySelectorAll('img[data-slot]'));
  imgs.forEach(function (img) { img.dataset.def = img.getAttribute('src'); });
  function showSlot(slot, src) {
    imgs.forEach(function (img) { if (img.dataset.slot === slot) { img.removeAttribute('srcset'); img.src = src; } });
  }

  // ---------- "Back to start" only when the project row scrolls ----------
  function galleryReturn() {
    [].slice.call(document.querySelectorAll('.project-gallery')).forEach(function (g) {
      var r = g.querySelector('.project-gallery-return');
      if (!r) return;
      r.style.display = '';
      var tiles = g.querySelectorAll('.project-tile');
      var last = tiles[tiles.length - 1];
      var needed = last && (last.offsetLeft + last.offsetWidth > g.clientWidth + 2);
      r.style.display = needed ? '' : 'none';
    });
  }
  window.addEventListener('resize', galleryReturn);
  window.addEventListener('load', galleryReturn);
  galleryReturn();


  // ---------- Home link + up / down buttons ----------
  function smooth() { try { return !matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return true; } }
  function goTo(where) {
    var y = where === 'bottom' ? document.documentElement.scrollHeight : 0;
    window.scrollTo({ top: y, behavior: smooth() ? 'smooth' : 'auto' });
    if (where === 'top' && location.hash && location.hash !== '#admin') history.replaceState(null, '', location.pathname + location.search);
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-scroll]');
    if (!t) return;
    e.preventDefault();
    goTo(t.getAttribute('data-scroll'));
    var nav = document.getElementById('navbarNav');
    if (nav && nav.classList.contains('show') && window.jQuery) window.jQuery(nav).collapse('hide');
  });
  // On phones, close the menu after a menu link is tapped
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('#navbarNav .nav-link');
    var nav = document.getElementById('navbarNav');
    if (a && nav && nav.classList.contains('show') && window.jQuery) window.jQuery(nav).collapse('hide');
  });
  var upBtn = document.getElementById('to-top'), downBtn = document.getElementById('to-bottom');
  function arrows() {
    var y = window.pageYOffset, max = document.documentElement.scrollHeight - window.innerHeight;
    if (upBtn) upBtn.hidden = y < 200;
    if (downBtn) downBtn.hidden = y > max - 200;
  }
  window.addEventListener('scroll', arrows, { passive: true });
  window.addEventListener('resize', arrows);
  window.addEventListener('load', arrows);
  arrows();


  // ---------- active menu item + gentle reveal ----------
  (function () {
    var links = [].slice.call(document.querySelectorAll('#navbarNav .nav-link[href^="#"]')).filter(function (a) { return a.getAttribute('href').length > 1 && a.getAttribute('href') !== '#top'; });
    var targets = links.map(function (a) { return document.querySelector(a.getAttribute('href')); });
    function spy() {
      var y = window.pageYOffset + 100, cur = -1;
      targets.forEach(function (t, i) { if (t && t.getBoundingClientRect().top + window.pageYOffset <= y) cur = i; });
      if (window.innerHeight + window.pageYOffset >= document.documentElement.scrollHeight - 4) cur = targets.length - 1;
      links.forEach(function (a, i) { a.classList.toggle('active', i === cur && window.pageYOffset > 40); });
    }
    window.addEventListener('scroll', spy, { passive: true }); window.addEventListener('resize', spy); spy();

    var reduce = false; try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (!('IntersectionObserver' in window) || reduce) return;
    var items = [].slice.call(document.querySelectorAll('#research_interests, .news, #pub-list > table, .exp-entry, .education-entry, #projects, #misc'));
    items.forEach(function (el) { el.classList.add('reveal'); });
    document.documentElement.classList.add('reveal-ready');
    // Reveal anything that is in view OR already scrolled past (a fast fling can skip the "in view" moment,
    // especially in Safari), so no section can ever stay hidden.
    function show(el) { el.classList.add('in'); io.unobserve(el); }
    function sweep() {
      var limit = window.innerHeight * 0.96;
      [].slice.call(document.querySelectorAll('.reveal:not(.in)')).forEach(function (el) { if (el.getBoundingClientRect().top < limit) show(el); });
    }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting || e.boundingClientRect.top < 0) show(e.target); });
    }, { rootMargin: '0px 0px -4% 0px', threshold: 0 });
    var sweepRaf = 0;
    window.addEventListener('scroll', function () { if (!sweepRaf) sweepRaf = requestAnimationFrame(function () { sweepRaf = 0; sweep(); }); }, { passive: true });
    window.addEventListener('resize', sweep);
    window.addEventListener('load', sweep);
    // safety net: after 4 s nothing above the fold bottom stays hidden
    setTimeout(sweep, 4000);
    items.forEach(function (el) { io.observe(el); });
    // publications are re-rendered from site.json: watch the new rows too
    var box = document.getElementById('pub-list');
    if (box) new MutationObserver(function () {
      [].slice.call(box.querySelectorAll(':scope > table:not(.reveal)')).forEach(function (t) { t.classList.add('reveal'); io.observe(t); });
      sweep();
    }).observe(box, { childList: true });
    setTimeout(sweep, 50);
  })();

  // ---------- public API (used by editor.js) ----------
  var SP = window.SP = {
    CONFIG: CONFIG, TBA: TBA, DEFAULT: DEFAULT, LINK_LABELS: LINK_LABELS,
    data: normalize(DEFAULT), map: {},
    esc: esc, safeUrl: safeUrl, isEmail: isEmail, clone: clone, normalize: normalize,
    imgs: imgs, showSlot: showSlot,
    renderPubs: function (list, previews) {
      var box = document.getElementById('pub-list');
      if (box) box.innerHTML = pubsHTML(list || SP.data.publications, previews);
    },
    applyLinks: applyLinks,
    applyMap: function (map, skip) {
      imgs.forEach(function (img) {
        var s = img.dataset.slot;
        if (skip && skip[s]) return;
        img.removeAttribute('srcset');
        img.src = safeUrl(map[s]) || img.dataset.def;
      });
    },
    ready: null,
    pubsHTML: pubsHTML
  };

  function getJSON(p) {
    return fetch(p + '?v=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }
  applyLinks(SP.data.links);
  SP.ready = Promise.all([getJSON(CONFIG.dataPath), getJSON(CONFIG.mapPath)]).then(function (res) {
    if (res[0]) { SP.data = normalize(res[0]); SP.renderPubs(); applyLinks(SP.data.links); }
    SP.map = (res[1] && typeof res[1] === 'object') ? res[1] : {};
    SP.applyMap(SP.map);
    galleryReturn();
  });

  // ---------- owner edit mode ----------
  var admin = false;
  try {
    if (location.hash === '#admin') sessionStorage.setItem('sp_admin', '1');
    admin = sessionStorage.getItem('sp_admin') === '1';
  } catch (e) { admin = location.hash === '#admin'; }
  if (admin) {
    var link = document.createElement('link'); link.rel = 'stylesheet'; link.href = 'assets/css/editor.css';
    document.head.appendChild(link);
    var s = document.createElement('script'); s.src = 'assets/js/editor.js'; s.defer = true;
    document.body.appendChild(s);
  }
})();
