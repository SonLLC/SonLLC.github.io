/* Son LLC shared behaviour: theme, mobile menu, reveal-on-scroll, live status from the Control Panel,
   and graceful handling of download links. The static HTML is complete without this script. */
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');

  /* ── theme (light / dark) — same two themes as the SonPay app ── */
  function currentTheme() {
    var t = root.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function paintToggle(btn) {
    var dark = currentTheme() === 'dark';
    /* inline SVG: works even if the icon font CDN is blocked */
    btn.innerHTML = dark
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    btn.setAttribute('title', dark ? 'Light theme' : 'Dark theme');
  }
  function addThemeToggle() {
    var host = document.querySelector('.site-header .bar') || document.querySelector('header .nav-links') || document.querySelector('header');
    if (!host || host.querySelector('.theme-btn')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-btn';
    paintToggle(b);
    b.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('son-theme', next); } catch (e) { /* storage blocked */ }
      var m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute('content', next === 'dark' ? '#101125' : '#3F51B5');
      paintToggle(b);
    });
    var menu = host.querySelector('.menu-btn');
    if (menu) host.insertBefore(b, menu); else host.appendChild(b);
  }
  addThemeToggle();

  /* ── mobile menu ── */
  var btn = document.querySelector('.menu-btn');
  var nav = document.querySelector('.nav');
  if (btn && nav) {
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
    var closeNav = function () { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('open')) { closeNav(); btn.focus(); }
    });
    nav.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('a')) closeNav(); });
    document.addEventListener('click', function (e) {
      if (nav.classList.contains('open') && !nav.contains(e.target) && !btn.contains(e.target)) closeNav();
    });
  }

  /* ── reveal on scroll ── */
  var els = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('visible'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -40px 0px' });
    els.forEach(function (el) { io.observe(el); });
    /* safety net: never leave content hidden if the observer does not fire */
    setTimeout(function () { els.forEach(function (el) { el.classList.add('visible'); }); }, 2500);
  } else { els.forEach(function (el) { el.classList.add('visible'); }); }

  /* ── expandable feature cards (brand pages) ── */
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.expand-btn');
    if (!b) return;
    var open = b.classList.toggle('open');
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (b.nextElementSibling) b.nextElementSibling.classList.toggle('open', open);
  });

  /* ── live status published from the Control Panel (son_entities, published == true only) ── */
  var LABELS = { live: 'Available', beta: 'Beta', in_development: 'In development', coming_soon: 'Coming soon', paused: 'Paused' };
  function field(f, k) { var v = f && f[k]; if (!v) return ''; return v.stringValue != null ? v.stringValue : (v.booleanValue != null ? v.booleanValue : ''); }
  function safeHref(u) { return /^(https?:\/\/|\/)[^\s]*$/i.test(u) ? u : ''; }
  function apply(slug, d) {
    document.querySelectorAll('[data-brand="' + slug + '"] [data-live="status"], [data-live-status="' + slug + '"]').forEach(function (el) {
      if (!LABELS[d.status]) return;
      el.setAttribute('data-status', d.status);
      el.textContent = LABELS[d.status];
    });
    /* Android: Google Play and/or APK. Each one can be hidden from the Control Panel (showPlay / showApk).
       Nothing is shown for a source that is hidden or has no link; if both are unavailable the "Soon" label stays. */
    var apk = d.showApk === false ? '' : safeHref(d.androidUrl || '');
    var play = d.showPlay === false ? '' : (/^https:\/\/play\.google\.com\//i.test(d.playUrl || '') ? d.playUrl : '');
    var android = [];
    if (play) android.push({ kind: 'play', href: play, short: 'Google Play', long: 'Get it on Google Play', icon: 'google-play' });
    if (apk) android.push({ kind: 'apk', href: apk, short: 'Android APK', long: 'Download APK', icon: 'android' });
    function mkLink(el, slug, store, x) {
      var link = document.createElement('a');
      link.className = el.className.replace('b-soon', 'b-go').replace('btn-ios', 'btn-android');
      link.href = x.href; link.setAttribute('rel', 'noopener');
      link.setAttribute('data-live-store', slug + ':' + store);
      link.innerHTML = el.classList.contains('b') ? x.short : '<i class="fa-brands fa-' + x.icon + '" aria-hidden="true"></i> ' + x.long;
      if (x.kind === 'apk' && /\.apk(\?|$)/i.test(x.href)) link.setAttribute('download', '');
      return link;
    }
    document.querySelectorAll('[data-live-store="' + slug + ':android"]').forEach(function (el) {
      if (!android.length) return;
      var links = android.map(function (x) { return mkLink(el, slug, 'android', x); });
      el.replaceWith(links[0]);
      for (var k = links.length - 1; k >= 1; k--) links[0].insertAdjacentElement('afterend', links[k]);
    });
    var ios = safeHref(d.iosUrl || '');
    document.querySelectorAll('[data-live-store="' + slug + ':ios"]').forEach(function (el) {
      if (!ios) return;
      el.replaceWith(mkLink(el, slug, 'ios', { kind: 'ios', href: ios, short: 'iOS', long: 'Download for iOS', icon: 'apple' }));
    });
  }

  /* A download link that points to a local file which does not exist (yet) becomes a "coming soon" label
     instead of a dead link / 404 page. External links are never probed (CORS). */
  function checkLocalDownloads() {
    document.querySelectorAll('a[download][href^="/"]').forEach(function (a) {
      fetch(a.getAttribute('href'), { method: 'HEAD', cache: 'no-store' }).then(function (r) {
        if (r.ok) return;
        var key = a.getAttribute('data-live-store');
        if (key && document.querySelectorAll('a[data-live-store="' + key + '"]').length > 1) { a.remove(); return; }
        var s = document.createElement('span');
        var isBtn = a.classList.contains('b');
        s.className = isBtn ? 'b b-soon' : 'btn-ios';
        s.setAttribute('data-live-store', a.getAttribute('data-live-store') || '');
        s.setAttribute('role', 'note');
        s.textContent = isBtn ? 'Android · Soon' : 'Android — available soon';
        a.replaceWith(s);
      }).catch(function () { /* offline: keep the link */ });
    });
  }

  function loadLive() {
    return import('/firebase-config.js').then(function (m) {
      var c = m.firebaseConfig;
      if (!c || !c.projectId || !c.apiKey) return null;
      var url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(c.projectId) +
        '/databases/(default)/documents:runQuery?key=' + encodeURIComponent(c.apiKey);
      var body = { structuredQuery: { from: [{ collectionId: 'son_entities' }], limit: 100,
        where: { fieldFilter: { field: { fieldPath: 'published' }, op: 'EQUAL', value: { booleanValue: true } } } } };
      return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.ok ? r.json() : null; });
    }).then(function (rows) {
      if (!Array.isArray(rows)) return;
      rows.forEach(function (row) {
        var doc = row && row.document; if (!doc) return;
        var f = doc.fields || {};
        apply(doc.name.split('/').pop(), { status: field(f, 'status'), androidUrl: field(f, 'androidUrl'), playUrl: field(f, 'playUrl'), showApk: field(f, 'showApk'), showPlay: field(f, 'showPlay'), iosUrl: field(f, 'iosUrl') });
      });
    });
  }

  var needsLive = document.querySelector('[data-brand],[data-live-store],[data-live-status]');
  (needsLive ? loadLive().catch(function () { /* offline or rules not deployed: keep static content */ }) : Promise.resolve())
    .then(checkLocalDownloads);
})();
