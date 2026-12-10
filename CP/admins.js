/* Admins & Roles + Activity Log pages.
 * Data model (docs/FIRESTORE_STRUCTURE.md §4, extended):
 *   admins/{uid} = { enabled, name, email, role: 'owner'|'supervisor'|'super', accountNumber,
 *                    apps: ['SonPay', ...] | ['*'], appPerms: { SonPay: ['view_users', ...], SonAI: ['view', ...] },
 *                    createdAt, createdBy, updatedAt, updatedBy }
 *   admin_logs/{id} = { uid, accountNumber, name, role, app, action, detail, page, ts }
 * Account 0 = super admin; 1-8 / 01-08 = platform / company owner (see roles.js). */
import { ACCOUNT_APP, APP_ACCOUNT, ALL_APP_IDS, GENERIC_PERMS } from './roles.js';

const cp = window.__cp;
const { db, esc, jsq, toast, fmt, canApp, logAct, raw } = cp;
const { getDoc, getDocs, setDoc, deleteDoc, query, where, orderBy, limit } = cp.fb;
const $ = id => document.getElementById(id);
const S = () => cp.S;
let BRANDS = [];
const brandOf = id => BRANDS.find(b => b.slug === id) || { slug: id, name: id, c1: '#3b82f6', c2: '#22c55e' };
const permsFor = app => app === cp.APP_ID ? cp.ALL_PERMS : GENERIC_PERMS;
const dot = b => `<span class="dot" style="background:linear-gradient(135deg,${esc(b.c1)},${esc(b.c2)})"></span>`;
const isOwnerRole = () => S().role === 'owner';
const myApp = () => ACCOUNT_APP[S().acc];

fetch('../data/brands.json').then(r => r.json()).then(j => { BRANDS = j.brands; }).catch(() => {});

/* which apps the current admin may hand out */
function grantableApps() { return S().isSA ? ALL_APP_IDS : S().apps.filter(a => a !== '*'); }

function roleLabel(a) {
  if (a.role === 'super' || a.accountNumber === '0' || (a.apps || []).includes('*')) return 'Super Admin';
  const own = ACCOUNT_APP[a.accountNumber];
  return own ? `Owner · ${own}` : 'Supervisor';
}

/* ── generic modal ── */
function modal(id, title, bodyHtml, footerHtml) {
  let el = $(id);
  if (!el) { el = document.createElement('div'); el.className = 'modal-overlay'; el.id = id; document.body.appendChild(el); el.addEventListener('click', e => { if (e.target === el) el.classList.remove('open'); }); }
  el.innerHTML = `<div class="modal"><div class="modal-hdr"><h2>${esc(title)}</h2><button class="x" type="button" data-close>×</button></div>
    <div class="modal-body">${bodyHtml}</div><div class="modal-footer">${footerHtml || ''}</div></div>`;
  el.querySelector('[data-close]').onclick = () => el.classList.remove('open');
  el.classList.add('open');
  return el;
}
const closeM = id => $(id)?.classList.remove('open');

/* ═════════ ADMINS PAGE ═════════ */
let ADMINS = [];
async function loadAdmins() {
  const root = $('page-admins');
  root.innerHTML = `<div class="page-hdr"><div><h1>Admins &amp; Roles</h1><p>Every admin is tied to platforms; each platform has its own permissions. Account 0 sees everything.</p></div>
    <div><button class="btn btn-primary btn-sm" id="admAdd">+ Add admin</button></div></div>
    <div class="card"><div class="card-body scroll-x" id="admList"><div class="loading"><div class="spinner"></div>Loading…</div></div></div>`;
  $('admAdd').onclick = () => openEditor(null);
  try {
    const col = raw.collection(db, 'admins');
    const snap = S().isSA ? await getDocs(col) : await getDocs(query(col, where('apps', 'array-contains', myApp())));
    ADMINS = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderAdmins();
  } catch (e) {
    $('admList').innerHTML = `<div class="note">Could not read admins: ${esc(e.message)}<br>Deploy <code>firestore.rules</code> from the repository (it allows admins to read and manage <code>admins/</code> by role).</div>`;
  }
}
function renderAdmins() {
  const rows = ADMINS.sort((a, b) => String(a.accountNumber ?? 'z').localeCompare(String(b.accountNumber ?? 'z'))).map(a => {
    const apps = (a.apps || ['*']).includes('*') ? '<span class="chip live">All platforms</span>' :
      (a.apps || []).map(x => `<span class="chip" style="margin:1px">${esc(x)}</span>`).join('');
    const self = a.id === S().uid;
    return `<tr><td><strong>${esc(a.name || '—')}</strong><br><span style="color:var(--text3);font-size:11px">${esc(a.email || a.id)}</span></td>
      <td class="mono">${esc(a.accountNumber || '—')}</td><td>${esc(roleLabel(a))}</td><td>${apps}</td>
      <td>${a.enabled === false ? '<span class="badge badge-danger">Disabled</span>' : '<span class="badge badge-success">Active</span>'}</td>
      <td style="white-space:nowrap"><button class="btn btn-ghost btn-xs" data-log="${esc(a.id)}">Log</button>
      ${self ? '' : `<button class="btn btn-ghost btn-xs" data-edit="${esc(a.id)}">Edit</button>`}</td></tr>`;
  }).join('');
  $('admList').innerHTML = `<table class="tbl"><thead><tr><th>Admin</th><th>Account #</th><th>Role</th><th>Platforms</th><th>Status</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6"><div class="empty"><p>No admins</p></div></td></tr>'}</tbody></table>`;
  $('admList').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openEditor(ADMINS.find(x => x.id === b.dataset.edit)));
  $('admList').querySelectorAll('[data-log]').forEach(b => b.onclick = () => openAdminLog(ADMINS.find(x => x.id === b.dataset.log)));
}

/* ── add / edit ── */
function openEditor(a) {
  const isNew = !a;
  const apps = grantableApps();
  const roleOpts = S().isSA
    ? `<option value="supervisor">Supervisor (one or more platforms)</option><option value="owner">Platform owner (reserved account number)</option>`
    : `<option value="supervisor">Supervisor</option>`;
  const curRole = a ? (ACCOUNT_APP[a.accountNumber] ? 'owner' : 'supervisor') : 'supervisor';
  const el = modal('admModal', isNew ? 'Add admin' : 'Edit admin', `
    <div id="admAlert" class="alert"></div>
    ${isNew ? `<div class="fg"><label>Find the person</label>
      <div style="display:flex;gap:8px"><input type="text" id="admFind" placeholder="Email, or SonPay account number"><button class="btn btn-ghost btn-sm" type="button" id="admFindBtn">Find</button></div>
      <div class="hint">The person must already have signed up (a record in users/ or apps/SonPay/members). Or paste the Firebase UID below.</div></div>
      <div class="fg"><label>Firebase UID</label><input type="text" id="admUid" class="mono" placeholder="uid"></div>` : `<input type="hidden" id="admUid" value="${esc(a.id)}">`}
    <div class="form-grid"><div class="fg"><label>Name</label><input type="text" id="admName" value="${esc(a?.name || '')}"></div>
    <div class="fg"><label>Email</label><input type="email" id="admEmail" value="${esc(a?.email || '')}"></div></div>
    <div class="form-grid"><div class="fg"><label>Role</label><select id="admRole">${roleOpts}</select></div>
    <div class="fg"><label>Status</label><select id="admEnabled"><option value="1">Active</option><option value="0">Disabled</option></select></div></div>
    <div id="admOwnerRow" class="fg" style="display:none"><label>Platform / company</label><select id="admOwnerApp">${apps.map(x => `<option value="${esc(x)}">${esc(x)} — account ${esc(APP_ACCOUNT[x])}</option>`).join('')}</select>
      <div class="hint">The owner gets account number <strong id="admAccShow"></strong> and full permissions on that platform. Only one owner per number.</div></div>
    <div id="admSupRow"><label style="font-size:11px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Platforms &amp; permissions</label>
      <div id="admApps" style="margin-top:8px"></div></div>`,
    `<button class="btn btn-ghost" type="button" data-close2>Cancel</button>
     ${!isNew && S().isSA ? '<button class="btn btn-danger" type="button" id="admDel">Delete</button>' : ''}
     <button class="btn btn-primary" type="button" id="admSave">Save</button>`);
  el.querySelector('[data-close2]').onclick = () => closeM('admModal');
  $('admRole').value = curRole; $('admEnabled').value = a?.enabled === false ? '0' : '1';
  const chosen = new Set((a?.apps || []).filter(x => x !== '*'));
  if (!isNew && curRole === 'owner') $('admOwnerApp').value = ACCOUNT_APP[a.accountNumber];
  const draw = () => {
    const owner = $('admRole').value === 'owner';
    $('admOwnerRow').style.display = owner ? '' : 'none'; $('admSupRow').style.display = owner ? 'none' : '';
    $('admAccShow').textContent = APP_ACCOUNT[$('admOwnerApp').value] || '';
    $('admApps').innerHTML = apps.map(app => {
      const on = chosen.has(app); const b = brandOf(app); const cur = new Set(a?.appPerms?.[app] || (on ? [] : []));
      return `<div class="perm-app"><h4><label class="check"><input type="checkbox" data-app="${esc(app)}" ${on ? 'checked' : ''}> ${dot(b)} ${esc(app)}</label></h4>
        <div class="perm-grid" ${on ? '' : 'style="display:none"'} data-grid="${esc(app)}">${permsFor(app).map(p =>
        `<label class="check"><input type="checkbox" data-perm="${esc(app)}|${esc(p.id)}" ${cur.has(p.id) ? 'checked' : ''}> ${esc(p.label)}</label>`).join('')}</div></div>`;
    }).join('');
    $('admApps').querySelectorAll('[data-app]').forEach(c => c.onchange = () => {
      c.checked ? chosen.add(c.dataset.app) : chosen.delete(c.dataset.app);
      $('admApps').querySelector(`[data-grid="${CSS.escape(c.dataset.app)}"]`).style.display = c.checked ? '' : 'none';
    });
  };
  $('admRole').onchange = draw; $('admOwnerApp').onchange = draw; draw();
  if (isNew) $('admFindBtn').onclick = findPerson;
  $('admSave').onclick = () => save(a);
  if ($('admDel')) $('admDel').onclick = () => remove(a);
}

async function findPerson() {
  const q = $('admFind').value.trim(); if (!q) return;
  const al = $('admAlert'); al.className = 'alert';
  try {
    let hit = null;
    const tries = q.includes('@')
      ? [[raw.collection(db, 'users'), 'email'], [raw.collection(db, 'apps', cp.APP_ID, 'members'), 'email']]
      : [[raw.collection(db, 'apps', cp.APP_ID, 'members'), 'accountNumber']];
    for (const [col, f] of tries) {
      const r = await getDocs(query(col, where(f, '==', q), limit(1)));
      if (!r.empty) { hit = { uid: r.docs[0].id, ...r.docs[0].data() }; break; }
    }
    if (!hit) { al.className = 'alert alert-danger show'; al.textContent = 'No match found. Check the value or paste the UID.'; return; }
    $('admUid').value = hit.uid; $('admName').value = hit.name || ''; $('admEmail').value = hit.email || '';
    al.className = 'alert alert-success show'; al.textContent = `Found ${hit.name || hit.email || hit.uid}.`;
  } catch (e) { al.className = 'alert alert-danger show'; al.textContent = 'Lookup failed: ' + e.message; }
}

async function save(prev) {
  const al = $('admAlert'); const fail = m => { al.className = 'alert alert-danger show'; al.textContent = m; };
  const uid = $('admUid').value.trim();
  if (!uid) return fail('Find the person or paste a UID.');
  if (uid === S().uid) return fail('You cannot change your own admin record.');
  const role = $('admRole').value, enabled = $('admEnabled').value === '1';
  let apps = [], appPerms = {}, accountNumber = '';
  if (role === 'owner') {
    if (!S().isSA) return fail('Only account 0 can assign owners.');
    const app = $('admOwnerApp').value; apps = [app]; accountNumber = APP_ACCOUNT[app]; appPerms[app] = ['*'];
    const dup = await getDocs(query(raw.collection(db, 'admins'), where('accountNumber', '==', accountNumber), limit(2)));
    if (dup.docs.some(d => d.id !== uid)) return fail(`Account ${accountNumber} (${app}) already belongs to another admin.`);
  } else {
    document.querySelectorAll('#admApps [data-app]').forEach(c => { if (c.checked) apps.push(c.dataset.app); });
    if (!apps.length) return fail('Choose at least one platform.');
    apps.forEach(app => { appPerms[app] = [...document.querySelectorAll(`#admApps [data-perm^="${CSS.escape(app)}|"]`)].filter(c => c.checked).map(c => c.dataset.perm.split('|')[1]); });
  }
  if (!S().isSA && apps.some(x => !S().apps.includes(x))) return fail('You can only grant your own platform.');
  const name = $('admName').value.trim(), email = $('admEmail').value.trim();
  const data = { enabled, name, email, role, accountNumber, apps, appPerms, updatedAt: Date.now(), updatedBy: S().acc };
  if (!prev) { data.createdAt = Date.now(); data.createdBy = S().acc; }
  $('admSave').disabled = true;
  try {
    await setDoc(raw.doc(db, 'admins', uid), data, { merge: true });
    await logAct(prev ? 'admin_update' : 'admin_create', `${name || uid} · ${role} · ${apps.join(', ')} · ${enabled ? 'active' : 'disabled'}`, apps[0]);
    toast('Admin saved', 'success'); closeM('admModal'); loadAdmins();
  } catch (e) { fail('Save failed: ' + e.message); $('admSave').disabled = false; }
}
async function remove(a) {
  if (!confirm(`Remove admin "${a.name || a.id}"? They lose all panel access.`)) return;
  try {
    await deleteDoc(raw.doc(db, 'admins', a.id));
    await logAct('admin_delete', `${a.name || a.id} (${(a.apps || []).join(', ')})`, (a.apps || [])[0]);
    toast('Admin removed', 'success'); closeM('admModal'); loadAdmins();
  } catch (e) { toast('Error: ' + e.message, 'danger'); }
}

/* ═════════ LOGS ═════════ */
function logRows(list) {
  return list.map(l => `<tr><td style="white-space:nowrap">${esc(fmt({ seconds: Math.floor((l.ts || 0) / 1000) }))}</td>
    <td><strong>${esc(l.name || '—')}</strong><br><span style="color:var(--text3);font-size:11px">#${esc(l.accountNumber || '—')} · ${esc(l.role || '')}</span></td>
    <td>${esc(l.app || '—')}</td><td>${esc(l.action)}</td><td style="max-width:360px;word-break:break-word">${esc(l.detail || '')}</td></tr>`).join('')
    || '<tr><td colspan="5"><div class="empty"><p>No activity yet</p></div></td></tr>';
}
const logTable = rows => `<table class="tbl"><thead><tr><th>When</th><th>Admin</th><th>Platform</th><th>Action</th><th>Details</th></tr></thead><tbody>${rows}</tbody></table>`;

async function fetchLogs(constraints) {
  const snap = await getDocs(query(raw.collection(db, 'admin_logs'), ...constraints));
  return snap.docs.map(d => d.data()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
}
async function loadLogs() {
  const root = $('page-logs');
  const apps = grantableApps();
  root.innerHTML = `<div class="page-hdr"><div><h1>Activity Log</h1><p>Everything admins do in the panel, newest first.</p></div></div>
    <div class="card"><div class="card-hdr"><h3>Latest activity</h3><div style="display:flex;gap:8px">
    <select id="lgApp" style="background:var(--surf2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:5px 8px">
    <option value="">All platforms</option>${apps.map(a => `<option>${esc(a)}</option>`).join('')}</select>
    <input id="lgQ" placeholder="Search…" style="background:var(--surf2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:5px 10px"></div></div>
    <div class="card-body scroll-x" id="lgBody"><div class="loading"><div class="spinner"></div>Loading…</div></div></div>`;
  let all = [];
  const draw = () => {
    const a = $('lgApp').value, q = $('lgQ').value.toLowerCase();
    $('lgBody').innerHTML = logTable(logRows(all.filter(l => (!a || l.app === a) && (!q || JSON.stringify(l).toLowerCase().includes(q))).slice(0, 300)));
  };
  try {
    all = S().isSA ? await fetchLogs([orderBy('ts', 'desc'), limit(400)]) : await fetchLogs([where('app', '==', myApp()), limit(400)]);
    draw(); $('lgApp').onchange = draw; $('lgQ').oninput = draw;
  } catch (e) { $('lgBody').innerHTML = `<div class="note">Could not read the log: ${esc(e.message)}</div>`; }
}
async function openAdminLog(a) {
  const el = modal('admLogModal', `Log · ${a.name || a.id}`, '<div class="loading"><div class="spinner"></div>Loading…</div>', '<button class="btn btn-ghost" type="button" data-close2>Close</button>');
  el.querySelector('[data-close2]').onclick = () => closeM('admLogModal');
  try {
    const list = await fetchLogs(S().isSA ? [where('uid', '==', a.id), limit(200)] : [where('uid', '==', a.id), where('app', '==', myApp()), limit(200)]);
    el.querySelector('.modal-body').innerHTML = `<div class="scroll-x">${logTable(logRows(list))}</div>`;
  } catch (e) { el.querySelector('.modal-body').innerHTML = `<div class="note">${esc(e.message)}</div>`; }
}

window.__cpPages = Object.assign(window.__cpPages || {}, { admins: loadAdmins, logs: loadLogs });
