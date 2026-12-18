/* Group overview + one management page per Son LLC platform / company.
 *   son_entities/{slug}        public profile: status, version, download links, services, published flag (public read)
 *   son_entities/{slug}/items  private work items (tasks, milestones, issues, notes)
 *   setting/{slug}             app behaviour (docs/FIRESTORE_STRUCTURE.md §3): updateGate, homeNotice, registration, maintenance
 *   admin_logs                 audit trail (read here, written by logAct) */
import { APP_ACCOUNT } from './roles.js';

const cp = window.__cp;
const { db, esc, toast, fmt, canApp, logAct, raw } = cp;
const { getDoc, getDocs, setDoc, deleteDoc, query, where, orderBy, limit, getCountFromServer } = cp.fb;
const $ = id => document.getElementById(id);
const S = () => cp.S;
const STATUS = { coming_soon: 'Coming soon', in_development: 'In development', beta: 'Beta', live: 'Live', paused: 'Paused' };
const SVC_STATUS = { planned: 'Planned', in_development: 'In development', beta: 'Beta', live: 'Live' };
const ITEM_STATUS = { open: 'Open', in_progress: 'In progress', blocked: 'Blocked', done: 'Done' };
const OPEN_ITEMS = ['open', 'in_progress', 'blocked'];
let BRANDS = [];
const E = { slug: null, tab: 'profile', doc: null, settings: null };
const urlOk = u => !u || /^(https?:\/\/|\/)\S*$/.test(u);
const playOk = u => !u || /^(https:\/\/play\.google\.com\/\S*|market:\/\/\S*)$/.test(u);
const verOk = v => !v || /^\d+(\.\d+){0,3}$/.test(v);
const sel = (id, map, cur) => `<select id="${id}">${Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
const chip = st => `<span class="chip ${esc(st)}">${esc(STATUS[st] || st)}</span>`;
const brand = slug => BRANDS.find(b => b.slug === slug);
/* SonPay uses its detailed permission list; every other app uses GENERIC_PERMS */
const need = { edit_profile: 'edit_settings', edit_settings: 'edit_settings', manage_services: 'edit_settings', manage_items: 'edit_settings' };
const can = (slug, perm) => canApp(slug, slug === cp.APP_ID ? need[perm] : perm);
const denied = e => /permission|insufficient/i.test(e.message || '') ? `<div class="note">Firestore denied this request. Deploy <code>firestore.rules</code> from the repository (it grants admins access to <code>son_entities</code>, <code>setting</code>, <code>admins</code> and <code>admin_logs</code>).</div>` : `<div class="note">${esc(e.message)}</div>`;

const ready = fetch('../data/brands.json').then(r => r.json()).then(j => { BRANDS = j.brands; }).catch(() => { BRANDS = []; });

/* ═════════ GROUP OVERVIEW ═════════ */
async function loadGroup() {
  await ready;
  const root = $('page-group');
  root.innerHTML = `<div class="page-hdr"><div><h1>Son LLC</h1><p>All platforms and companies at a glance</p></div><button class="btn btn-ghost btn-sm" id="grpRefresh">↻ Refresh</button></div>
    <div class="kpi-grid" id="grpKpi"></div><div id="grpErr"></div>
    <div class="cat-label" style="margin:6px 0 10px;font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:1px">Digital platforms</div><div class="ent-grid" id="grpPlat"></div>
    <div class="cat-label" style="margin:22px 0 10px;font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:1px">Companies</div><div class="ent-grid" id="grpSub"></div>`;
  $('grpRefresh').onclick = loadGroup;
  const docs = {}, open = {};
  try {
    const snap = await getDocs(raw.collection(db, 'son_entities'));
    snap.docs.forEach(d => { docs[d.id] = d.data(); });
  } catch (e) { $('grpErr').innerHTML = denied(e); }
  await Promise.all(BRANDS.filter(b => canApp(b.slug)).map(async b => {
    try { open[b.slug] = (await getCountFromServer(query(raw.collection(db, 'son_entities', b.slug, 'items'), where('status', 'in', OPEN_ITEMS)))).data().count; } catch (_) { open[b.slug] = null; }
  }));
  let members = null; try { members = (await getCountFromServer(cp.fb.collection(db, 'users'))).data().count; } catch (_) {}
  const st = b => docs[b.slug]?.status || b.status;
  const count = k => BRANDS.filter(b => st(b) === k).length;
  const sum = Object.values(open).reduce((a, n) => a + (n || 0), 0);
  $('grpKpi').innerHTML = [['blue', '🏢', 'Platforms & companies', BRANDS.length], ['green', '✓', 'Live', count('live')], ['purple', '🛠️', 'In development / beta', count('in_development') + count('beta')],
    ['orange', '⏳', 'Coming soon', count('coming_soon')], ['red', '📌', 'Open work items', sum], ['cyan', '👥', 'SonPay users', members ?? '—']]
    .map(([c, i, l, v]) => `<div class="kpi-card kpi-${c}"><span class="kpi-icon">${i}</span><div class="kpi-lbl">${esc(l)}</div><div class="kpi-val">${esc(v)}</div></div>`).join('');
  const card = b => `<div class="ent-card" tabindex="0" role="button" data-slug="${esc(b.slug)}">
    <div style="display:flex;justify-content:space-between;align-items:center"><div class="ent-mark" style="background:linear-gradient(135deg,${esc(b.c1)},${esc(b.c2)})">${esc(b.mono)}</div>${chip(st(b))}</div>
    <h3>${esc(b.name)}</h3><p>${esc(b.tagline)}</p>
    <div class="ent-meta"><span>v${esc(docs[b.slug]?.version || '—')}</span><span>${open[b.slug] == null ? '' : esc(open[b.slug]) + ' open items'}</span><span>${docs[b.slug]?.published ? '🌐 on site' : 'not published'}</span></div></div>`;
  $('grpPlat').innerHTML = BRANDS.filter(b => b.kind === 'platform').map(card).join('');
  $('grpSub').innerHTML = BRANDS.filter(b => b.kind === 'subsidiary').map(card).join('');
  root.querySelectorAll('.ent-card').forEach(c => { const go = () => window.showPage('entity:' + c.dataset.slug); c.onclick = go; c.onkeydown = e => { if (e.key === 'Enter') go(); }; });
}

/* ═════════ ENTITY PAGE ═════════ */
async function loadEntity(name) {
  await ready;
  const slug = name.split(':')[1]; const b = brand(slug);
  const root = $('page-entity');
  if (!b || !canApp(slug)) { root.innerHTML = '<div class="note">You do not have access to this platform.</div>'; return; }
  if (E.slug !== slug) { E.slug = slug; E.tab = 'profile'; }
  root.innerHTML = '<div class="loading"><div class="spinner"></div>Loading…</div>';
  try {
    const [d, s] = await Promise.all([getDoc(raw.doc(db, 'son_entities', slug)), getDoc(raw.doc(db, 'setting', slug))]);
    E.doc = d.exists() ? d.data() : null; E.settings = s.exists() ? s.data() : null;
  } catch (e) { root.innerHTML = denied(e); return; }
  const st = E.doc?.status || b.status;
  const tabs = [['profile', 'Profile & status'], ['services', 'Services'], ['settings', 'App settings'], ['items', 'Work items'], ['activity', 'Activity']];
  root.innerHTML = `<div class="page-hdr"><div style="display:flex;gap:12px;align-items:center"><div class="ent-mark" style="width:42px;height:42px;background:linear-gradient(135deg,${esc(b.c1)},${esc(b.c2)})">${esc(b.mono)}</div>
    <div><h1>${esc(b.name)} ${chip(st)}</h1><p>${esc(b.tagline)} · owner account ${esc(APP_ACCOUNT[slug] || '')}</p></div></div>
    <div style="display:flex;gap:8px"><a class="btn btn-ghost btn-sm" href="${esc(b.page)}" target="_blank" rel="noopener">View public page ↗</a></div></div>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab ${E.tab === k ? 'active' : ''}" role="tab" data-tab="${k}">${esc(l)}</button>`).join('')}</div>
    <div id="entBody"></div>`;
  root.querySelectorAll('.tab').forEach(t => t.onclick = () => { E.tab = t.dataset.tab; root.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t)); drawTab(); });
  drawTab();
}
function drawTab() { ({ profile: tabProfile, services: tabServices, settings: tabSettings, items: tabItems, activity: tabActivity })[E.tab](); }
const ro = (slug, perm) => can(slug, perm) ? '' : 'disabled';
function stamp() { return { updatedAt: Date.now(), updatedBy: S().acc }; }

/* ── profile ── */
function tabProfile() {
  const slug = E.slug, b = brand(slug), d = E.doc || {}, perm = 'edit_profile';
  $('entBody').innerHTML = `<div class="card"><div class="card-body"><div id="pfAlert" class="alert"></div>
    <div class="note">These fields feed the public website (Download Center and the platform page). Nothing appears publicly until <strong>Publish to the website</strong> is ticked.</div>
    <div class="form-grid">
    <div class="fg"><label>Status</label>${sel('pfStatus', STATUS, d.status || b.status)}</div>
    <div class="fg"><label>Current version</label><input id="pfVer" value="${esc(d.version || '')}" placeholder="e.g. 2026.12.01"></div>
    <div class="fg full"><label>Tagline</label><input id="pfTag" value="${esc(d.tagline || b.tagline)}" maxlength="120"></div>
    <div class="fg"><label>Android APK URL</label><input id="pfAnd" value="${esc(d.androidUrl ?? b.androidUrl ?? '')}" placeholder="https://… or /Download/App.apk"></div>
    <div class="fg"><label>Google Play Store URL</label><input id="pfPlay" value="${esc(d.playUrl ?? b.playUrl ?? '')}" placeholder="https://play.google.com/store/apps/details?id=…"></div>
    <div class="fg"><label>iOS download URL</label><input id="pfIos" value="${esc(d.iosUrl ?? b.iosUrl ?? '')}" placeholder="https://…"></div>
    <div class="fg"><label>Show on the website</label><div style="display:flex;gap:18px;flex-wrap:wrap;padding-top:6px">
      <label class="check"><input type="checkbox" id="pfShowApk" ${d.showApk !== false ? 'checked' : ''}> APK download</label>
      <label class="check"><input type="checkbox" id="pfShowPlay" ${d.showPlay !== false ? 'checked' : ''}> Google Play button</label></div></div>
    <div class="fg full"><label class="check"><input type="checkbox" id="pfPub" ${d.published ? 'checked' : ''}> Publish to the website (status and download links become public)</label></div></div>
    <div style="margin-top:14px"><button class="btn btn-primary" id="pfSave" ${ro(slug, perm)}>Save profile</button></div></div></div>`;
  $('pfSave').onclick = async () => {
    const al = $('pfAlert'); const f = m => { al.className = 'alert alert-danger show'; al.textContent = m; };
    const v = $('pfVer').value.trim(), a = $('pfAnd').value.trim(), i = $('pfIos').value.trim(), pl = $('pfPlay').value.trim();
    if (!verOk(v)) return f('Version must look like 1.0.5 or 2026.12.01.');
    if (!urlOk(a) || !urlOk(i)) return f('Download links must start with https://, http:// or /.');
    if (!playOk(pl)) return f('Google Play link must start with https://play.google.com/ (or market://).');
    const data = { name: b.name, status: $('pfStatus').value, version: v, tagline: $('pfTag').value.trim(), androidUrl: a, playUrl: pl, showApk: $('pfShowApk').checked, showPlay: $('pfShowPlay').checked, iosUrl: i, published: $('pfPub').checked, ...stamp() };
    try {
      await setDoc(raw.doc(db, 'son_entities', slug), data, { merge: true });
      E.doc = { ...(E.doc || {}), ...data };
      await logAct('profile_save', `${data.status} · v${v || '—'} · ${data.published ? 'published' : 'unpublished'}`, slug);
      toast(`${b.name} profile saved`, 'success'); loadEntity('entity:' + slug);
    } catch (e) { f(e.message); }
  };
}

/* ── services ── */
function currentServices() {
  const b = brand(E.slug);
  if (Array.isArray(E.doc?.services)) return E.doc.services.map(x => ({ ...x }));
  return b.services.map(s => ({ title: s.title, status: 'planned' }));
}
function tabServices() {
  const slug = E.slug; const list = currentServices(); const dis = ro(slug, 'manage_services');
  const draw = () => {
    $('entBody').innerHTML = `<div class="card"><div class="card-body"><div id="svAlert" class="alert"></div>
    <div class="scroll-x"><table class="tbl"><thead><tr><th>Service</th><th>Status</th><th></th></tr></thead><tbody>${list.map((s, i) => `<tr><td>${esc(s.title)}${s.custom ? ' <span class="chip">custom</span>' : ''}</td>
      <td><select data-i="${i}" ${dis}>${Object.entries(SVC_STATUS).map(([k, v]) => `<option value="${k}" ${k === s.status ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td>${s.custom && !dis ? `<button class="btn btn-ghost btn-xs" data-del="${i}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <div style="display:flex;gap:8px;margin-top:14px"><input id="svNew" placeholder="Add a service…" style="flex:1;background:var(--surf2);border:1px solid var(--border);border-radius:10px;color:var(--text);padding:9px 12px" ${dis}>
    <button class="btn btn-ghost" id="svAdd" ${dis}>Add</button><button class="btn btn-primary" id="svSave" ${dis}>Save services</button></div></div></div>`;
    $('entBody').querySelectorAll('select[data-i]').forEach(x => x.onchange = () => { list[+x.dataset.i].status = x.value; });
    $('entBody').querySelectorAll('[data-del]').forEach(x => x.onclick = () => { list.splice(+x.dataset.del, 1); draw(); });
    $('svAdd').onclick = () => { const t = $('svNew').value.trim(); if (t) { list.push({ title: t.slice(0, 80), status: 'planned', custom: true }); draw(); } };
    $('svSave').onclick = async () => {
      try {
        await setDoc(raw.doc(db, 'son_entities', slug), { name: brand(slug).name, services: list, ...stamp() }, { merge: true });
        E.doc = { ...(E.doc || {}), services: list }; await logAct('services_save', `${list.length} services`, slug); toast('Services saved', 'success');
      } catch (e) { const a = $('svAlert'); a.className = 'alert alert-danger show'; a.textContent = e.message; }
    };
  };
  draw();
}

/* ── setting/{AppId} ── */
function tabSettings() {
  const slug = E.slug, s = E.settings || {}, g = s.updateGate || {}, dis = ro(slug, 'edit_settings');
  const sw = (id, v) => `<select id="${id}"><option value="1" ${v ? 'selected' : ''}>On</option><option value="0" ${v ? '' : 'selected'}>Off</option></select>`;
  $('entBody').innerHTML = `<div class="card"><div class="card-body"><div id="stAlert" class="alert"></div>
    <div class="note">Written to <code>setting/${esc(slug)}</code>. The mobile app reads it on start and reacts immediately; empty text fields hide their message. Defaults when a field is missing: update gate off, registration on, maintenance off.</div>
    <h4 style="margin:4px 0 10px">Update gate</h4><div class="form-grid">
    <div class="fg"><label>Enabled</label>${sw('stGate', g.enabled === true)}</div><div class="fg"><label>Latest version</label><input id="stVer" value="${esc(g.latestVersion || '')}" placeholder="2026.12.01"></div>
    <div class="fg"><label>Android APK URL</label><input id="stAnd" value="${esc(g.androidUrl || '')}" placeholder="https://… .apk"></div>
    <div class="fg"><label>Google Play URL</label><input id="stPlay" value="${esc(g.playUrl || '')}" placeholder="https://play.google.com/store/apps/details?id=…"></div>
    <div class="fg"><label>Offer APK update in the app</label>${sw('stShowApk', g.showApk !== false)}</div>
    <div class="fg"><label>Offer Google Play update in the app</label>${sw('stShowPlay', g.showPlay !== false)}</div>
    <div class="fg"><label>iOS URL</label><input id="stIos" value="${esc(g.iosUrl || '')}"></div>
    <div class="fg full"><label>Message (empty = hidden)</label><input id="stGMsg" value="${esc(g.message || '')}"></div></div>
    <h4 style="margin:18px 0 10px">Home notice</h4><div class="fg"><label>Text shown at the top of the home screen (empty = hidden)</label><input id="stNotice" value="${esc(s.homeNotice?.text || '')}"></div>
    <h4 style="margin:18px 0 10px">Registration</h4><div class="form-grid"><div class="fg"><label>New sign-ups allowed</label>${sw('stReg', s.registration?.enabled !== false)}</div>
    <div class="fg"><label>Closed message</label><input id="stRegMsg" value="${esc(s.registration?.closedMessage || '')}"></div></div>
    <h4 style="margin:18px 0 10px">Maintenance mode</h4><div class="form-grid"><div class="fg"><label>Maintenance</label>${sw('stMnt', s.maintenance?.enabled === true)}</div>
    <div class="fg"><label>Message</label><input id="stMntMsg" value="${esc(s.maintenance?.message || '')}"></div></div>
    <div style="margin-top:14px"><button class="btn btn-primary" id="stSave" ${dis}>Save settings</button></div></div></div>
    ${slug === cp.APP_ID ? `<div class="card" style="margin-top:14px"><div class="card-body"><div id="fxAlert" class="alert"></div>
    <h4 style="margin:0 0 10px">Exchange-rate API</h4>
    <div class="note">Key for <code>v6.exchangerate-api.com</code>, stored in <code>setting/${esc(slug)}/secrets/exchange</code>. The app uses it for every currency conversion; without it conversions are refused.</div>
    <div class="fg"><label>API key</label><div style="display:flex;gap:8px"><input type="password" id="fxKey" autocomplete="off" spellcheck="false" style="flex:1" placeholder="Paste the API key" ${dis}>
    <button type="button" class="btn btn-ghost btn-sm" id="fxShow">Show</button></div></div>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-primary" id="fxSave" ${dis}>Save key</button>
    <button class="btn btn-ghost" id="fxTest" ${dis}>Test key</button></div></div></div>` : ''}`;
  if (slug === cp.APP_ID) bindExchangeKey(slug);
  $('stSave').onclick = async () => {
    const al = $('stAlert'); const f = m => { al.className = 'alert alert-danger show'; al.textContent = m; };
    const ver = $('stVer').value.trim(), a = $('stAnd').value.trim(), i = $('stIos').value.trim(), pl = $('stPlay').value.trim();
    const showApk = $('stShowApk').value === '1', showPlay = $('stShowPlay').value === '1';
    if (!verOk(ver)) return f('Version must look like 1.0.5 or 2026.12.01.');
    if (!urlOk(a) || !urlOk(i)) return f('Links must start with https://, http:// or /.');
    if (!playOk(pl)) return f('Google Play link must start with https://play.google.com/ (or market://).');
    if ($('stGate').value === '1' && !ver) return f('Set the latest version before enabling the update gate.');
    if ($('stGate').value === '1' && !((showApk && a) || (showPlay && pl) || i)) return f('Enable at least one update source that has a link (APK or Google Play), otherwise the update gate would have nothing to offer.');
    const data = { app: slug, updateGate: { enabled: $('stGate').value === '1', latestVersion: ver, androidUrl: a, playUrl: pl, showApk, showPlay, iosUrl: i, message: $('stGMsg').value.trim() },
      homeNotice: { text: $('stNotice').value.trim() }, registration: { enabled: $('stReg').value === '1', closedMessage: $('stRegMsg').value.trim() },
      maintenance: { enabled: $('stMnt').value === '1', message: $('stMntMsg').value.trim() } };
    if (data.maintenance.enabled && !confirm(`Turn ON maintenance mode for ${slug}? Users will be blocked (admins bypass it).`)) return;
    try {
      await setDoc(raw.doc(db, 'setting', slug), data, { merge: true }); E.settings = { ...(E.settings || {}), ...data };
      await logAct('settings_save', `gate:${data.updateGate.enabled ? 'on' : 'off'} v${ver || '—'} · apk:${showApk ? 'on' : 'off'} · play:${showPlay ? 'on' : 'off'} · reg:${data.registration.enabled ? 'on' : 'off'} · maint:${data.maintenance.enabled ? 'on' : 'off'}`, slug);
      toast(`${slug} settings saved`, 'success');
    } catch (e) { f(e.message); }
  };
}

/* ── exchange-rate API key (setting/{slug}/secrets/exchange) ── */
function bindExchangeKey(slug) {
  const ref = raw.doc(db, 'setting', slug, 'secrets', 'exchange');
  const say = (type, m) => { const a = $('fxAlert'); if (a) { a.className = `alert alert-${type} show`; a.textContent = m; } };
  getDoc(ref).then(d => { const i = $('fxKey'); if (i && !i.value && d.exists()) i.value = d.data().apiKey || ''; })
    .catch(e => say('danger', 'Could not read the current key: ' + e.message));
  $('fxShow').onclick = () => { const i = $('fxKey'); i.type = i.type === 'password' ? 'text' : 'password'; $('fxShow').textContent = i.type === 'password' ? 'Show' : 'Hide'; };
  const key = () => {
    const k = $('fxKey').value.trim();
    if (k && !/^[A-Za-z0-9_-]{10,100}$/.test(k)) { say('danger', 'Enter the key only, not the full URL.'); return null; }
    return k;
  };
  $('fxSave').onclick = async () => {
    const k = key(); if (k === null) return;
    if (!k && !confirm('Remove the key? Currency conversion will stop working in the app.')) return;
    try {
      await setDoc(ref, { apiKey: k, ...stamp() }, { merge: true });
      await logAct('exchange_key_save', k ? 'key updated' : 'key removed', slug);
      say('success', k ? 'Key saved. The app picks it up within 10 minutes.' : 'Key removed.');
    } catch (e) { say('danger', e.message); }
  };
  $('fxTest').onclick = async () => {
    const k = key(); if (!k) return say('danger', 'Enter a key first.');
    say('info', 'Testing…');
    try {
      const r = await (await fetch(`https://v6.exchangerate-api.com/v6/${encodeURIComponent(k)}/latest/USD`)).json();
      if (r.result === 'success') say('success', `Key works. 1 USD = ${r.conversion_rates?.AED ?? '—'} AED.`);
      else say('danger', 'The service rejected the key: ' + (r['error-type'] || 'unknown error'));
    } catch (_) { say('danger', 'Could not reach the exchange-rate service.'); }
  };
}

/* ── work items ── */
async function tabItems() {
  const slug = E.slug, dis = ro(slug, 'manage_items'); const body = $('entBody');
  body.innerHTML = '<div class="loading"><div class="spinner"></div>Loading…</div>';
  let items = [];
  try { items = (await getDocs(query(raw.collection(db, 'son_entities', slug, 'items'), orderBy('createdAt', 'desc'), limit(200)))).docs.map(d => ({ id: d.id, ...d.data() })); }
  catch (e) { body.innerHTML = denied(e); return; }
  let flt = 'active';
  const draw = () => {
    const shown = items.filter(i => flt === 'all' || (flt === 'active' ? OPEN_ITEMS.includes(i.status) : i.status === flt));
    body.innerHTML = `<div class="card"><div class="card-hdr"><h3>Work items (${shown.length})</h3><div style="display:flex;gap:8px">
      <select id="itF" style="background:var(--surf2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:5px 8px"><option value="active">Open</option><option value="all">All</option><option value="done">Done</option></select>
      <button class="btn btn-primary btn-xs" id="itNew" ${dis}>+ New item</button></div></div><div class="card-body scroll-x">
      <table class="tbl"><thead><tr><th>Title</th><th>Type</th><th>Status</th><th>Priority</th><th>Owner</th><th>Due</th><th></th></tr></thead><tbody>${shown.map(i => `<tr><td><strong>${esc(i.title)}</strong>${i.notes ? `<br><span style="color:var(--text3)">${esc(String(i.notes).slice(0, 120))}</span>` : ''}</td>
      <td>${esc(i.type)}</td><td>${esc(ITEM_STATUS[i.status] || i.status)}</td><td>${esc(i.priority)}</td><td>${esc(i.owner || '—')}</td><td>${esc(i.due || '—')}</td>
      <td><button class="btn btn-ghost btn-xs" data-e="${esc(i.id)}" ${dis}>Edit</button></td></tr>`).join('') || '<tr><td colspan="7"><div class="empty"><p>Nothing here</p></div></td></tr>'}</tbody></table></div></div>`;
    $('itF').value = flt; $('itF').onchange = () => { flt = $('itF').value; draw(); };
    $('itNew').onclick = () => edit(null); body.querySelectorAll('[data-e]').forEach(x => x.onclick = () => edit(items.find(i => i.id === x.dataset.e)));
  };
  const edit = it => {
    let m = $('itModal');
    if (!m) { m = document.createElement('div'); m.className = 'modal-overlay'; m.id = 'itModal'; document.body.appendChild(m); m.onclick = e => { if (e.target === m) m.classList.remove('open'); }; }
    m.innerHTML = `<div class="modal narrow"><div class="modal-hdr"><h2>${it ? 'Edit' : 'New'} item</h2><button class="x" id="itX">×</button></div><div class="modal-body"><div id="itAlert" class="alert"></div>
      <div class="fg"><label>Title</label><input id="itTitle" value="${esc(it?.title || '')}" maxlength="140"></div>
      <div class="form-grid"><div class="fg"><label>Type</label>${sel('itType', { task: 'Task', milestone: 'Milestone', issue: 'Issue', note: 'Note' }, it?.type || 'task')}</div>
      <div class="fg"><label>Status</label>${sel('itStatus', ITEM_STATUS, it?.status || 'open')}</div>
      <div class="fg"><label>Priority</label>${sel('itPrio', { low: 'Low', normal: 'Normal', high: 'High' }, it?.priority || 'normal')}</div>
      <div class="fg"><label>Due</label><input type="date" id="itDue" value="${esc(it?.due || '')}"></div></div>
      <div class="fg"><label>Owner</label><input id="itOwner" value="${esc(it?.owner || '')}"></div>
      <div class="fg"><label>Notes</label><textarea id="itNotes" rows="4">${esc(it?.notes || '')}</textarea></div></div>
      <div class="modal-footer">${it ? '<button class="btn btn-danger" id="itDel">Delete</button>' : ''}<button class="btn btn-ghost" id="itCancel">Cancel</button><button class="btn btn-primary" id="itSave">Save</button></div></div>`;
    m.classList.add('open'); const close = () => m.classList.remove('open'); $('itX').onclick = close; $('itCancel').onclick = close;
    $('itSave').onclick = async () => {
      const title = $('itTitle').value.trim(); if (!title) { const a = $('itAlert'); a.className = 'alert alert-danger show'; a.textContent = 'Title is required.'; return; }
      const data = { title, type: $('itType').value, status: $('itStatus').value, priority: $('itPrio').value, due: $('itDue').value, owner: $('itOwner').value.trim(), notes: $('itNotes').value.trim(), updatedAt: Date.now(), updatedBy: S().acc };
      try {
        const ref = it ? raw.doc(db, 'son_entities', slug, 'items', it.id) : raw.doc(raw.collection(db, 'son_entities', slug, 'items'));
        if (!it) { data.createdAt = Date.now(); data.createdBy = S().acc; }
        await setDoc(ref, data, { merge: true }); await logAct(it ? 'item_update' : 'item_create', `${data.type}: ${title} (${data.status})`, slug);
        toast('Item saved', 'success'); close(); tabItems();
      } catch (e) { const a = $('itAlert'); a.className = 'alert alert-danger show'; a.textContent = e.message; }
    };
    if (it) $('itDel').onclick = async () => { if (!confirm('Delete this item?')) return; try { await deleteDoc(raw.doc(db, 'son_entities', slug, 'items', it.id)); await logAct('item_delete', it.title, slug); toast('Item deleted', 'success'); close(); tabItems(); } catch (e) { toast(e.message, 'danger'); } };
  };
  draw();
}

/* ── activity ── */
async function tabActivity() {
  const body = $('entBody'); body.innerHTML = '<div class="loading"><div class="spinner"></div>Loading…</div>';
  try {
    const list = (await getDocs(query(raw.collection(db, 'admin_logs'), where('app', '==', E.slug), limit(200)))).docs.map(d => d.data()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    body.innerHTML = `<div class="card"><div class="card-body scroll-x"><table class="tbl"><thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Details</th></tr></thead><tbody>${list.map(l =>
      `<tr><td style="white-space:nowrap">${esc(fmt({ seconds: Math.floor((l.ts || 0) / 1000) }))}</td><td>${esc(l.name || '—')} <span style="color:var(--text3)">#${esc(l.accountNumber || '—')}</span></td><td>${esc(l.action)}</td><td style="word-break:break-word">${esc(l.detail || '')}</td></tr>`).join('')
      || '<tr><td colspan="4"><div class="empty"><p>No activity yet</p></div></td></tr>'}</tbody></table></div></div>`;
  } catch (e) { body.innerHTML = denied(e); }
}

window.__cpPages = Object.assign(window.__cpPages || {}, { group: loadGroup, entity: loadEntity });
