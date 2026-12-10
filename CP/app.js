import { firebaseConfig } from "../firebase-config.js";
import { ACCOUNT_APP } from "./roles.js";
import { initializeApp }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { initializeAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut,
         indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, inMemoryPersistence }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  initializeFirestore, collection as _collection, collectionGroup, doc as _doc, getDoc, getDocs, getCountFromServer as _count,
  addDoc, updateDoc, deleteDoc, query as _query, where, orderBy, limit, writeBatch, setDoc, serverTimestamp, onSnapshot, increment
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";


const app  = initializeApp(firebaseConfig);
/* Pick a persistence that actually works (blocked storage in previews/sandboxes makes sign-in hang) */
let storageOk=false;
try{localStorage.setItem('__t','1');localStorage.removeItem('__t');storageOk=true}catch(_){}
const auth = initializeAuth(app,{
  persistence: storageOk
    ? [indexedDBLocalPersistence,browserLocalPersistence,browserSessionPersistence,inMemoryPersistence]
    : [inMemoryPersistence],
});
/* Long-polling auto-detect avoids Firestore hanging behind proxies / restricted networks */
const db   = initializeFirestore(app,{experimentalAutoDetectLongPolling:true});

/* ── Path layer: SonPay data lives under apps/SonPay/... (see docs/FIRESTORE_STRUCTURE.md, 2026.12.01).
   The panel code below still says collection(db,'users') etc.; these wrappers translate those legacy
   names to the new paths in ONE place. Edit PATHS if a collection is located elsewhere. */
const APP_ID='SonPay';
const RESERVED_ACC=['0',...Object.keys(ACCOUNT_APP)];  /* admin account numbers cannot be given to members */
const PATHS={
  users:['apps',APP_ID,'members'],
  support_chats:['apps',APP_ID,'support_chats'],
  loans:['apps',APP_ID,'loans'],
  splitRequests:['apps',APP_ID,'splitRequests'],
  payment_requests:['apps',APP_ID,'paymentRequests'],
  sonpay_account_requests:['apps',APP_ID,'sonpay_account_requests'],
  account_number_requests:['apps',APP_ID,'account_number_requests'],
  SPCards:['apps',APP_ID,'SPCards'],
  topup_requests:['apps',APP_ID,'topup_requests'],
  kyc_requests:['apps',APP_ID,'kyc_requests'],
  admin_notifications:['apps',APP_ID,'admin_notifications'],
  invoices:['apps',APP_ID,'invoices'],
  gift_cards:['apps',APP_ID,'gift_cards'],
  telecom_services:['apps',APP_ID,'telecom_services'],
  campaigns:['apps',APP_ID,'campaigns'],
  payrolls:['apps',APP_ID,'payrolls'],
  payroll_settings:['apps',APP_ID,'payroll_settings'],
  payroll_employees:['apps',APP_ID,'payroll_employees'],
  nba:['apps',APP_ID,'nba'],
  account_lookup:['apps',APP_ID,'account_lookup'],   /* account number -> login e-mail (used by the app's account-number sign-in) */
};
const mapSeg=segs=>PATHS[segs[0]]?[...PATHS[segs[0]],...segs.slice(1)]:segs;
const collection=(base,...segs)=>_collection(base,...(base===db?mapSeg(segs):segs));
const doc=(base,...segs)=>_doc(base,...(base===db?mapSeg(segs):segs));
/* shared transactions collection: SonPay only sees its own (app == 'SonPay') */
const isTxRoot=r=>r&&r.type==='collection'&&r.path==='transactions';
const query=(ref,...c)=>_query(ref,...(isTxRoot(ref)?[where('app','==',APP_ID)]:[]),...c);
const getCountFromServer=q=>_count(isTxRoot(q)?query(q):q);
const withTimeout=(p,ms,code)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej({code,message:code}),ms))]);

const SONPAY_SYS_ACC   = '1';

const ALL_PERMS = [
  {id:'view_users',               label:'View Users'},
  {id:'edit_users',               label:'Edit User Data'},
  {id:'add_balance',              label:'Add Balance'},
  {id:'deduct_balance',           label:'Deduct Balance'},
  {id:'change_account_number',    label:'Change Account Number'},
  {id:'verify_users',             label:'Verify Users (IsV)'},
  {id:'freeze_users',             label:'Freeze / Unfreeze Accounts'},
  {id:'view_transactions',        label:'View Transactions'},
  {id:'view_topup',               label:'View Top-Up Requests'},
  {id:'approve_topup',            label:'Approve / Reject Top-Up'},
  {id:'view_loans',               label:'View Loan Requests'},
  {id:'approve_loans',            label:'Approve / Reject Loans'},
  {id:'view_kyc',                 label:'View KYC Requests'},
  {id:'approve_kyc',              label:'Approve / Reject KYC'},
  {id:'view_account_requests',    label:'View Account # Requests'},
  {id:'approve_account_requests', label:'Approve Account # Changes'},
  {id:'view_eservices',           label:'View E-Services'},
  {id:'view_support',             label:'View Support Tickets'},
  {id:'reply_support',            label:'Reply to Tickets'},
  {id:'close_support',            label:'Close Tickets'},
  {id:'send_notifications',       label:'Send Notifications'},
  {id:'edit_settings',            label:'Edit SonPay app settings, public status & work items'},
];

let S = {
  uid:null,acc:null,isSA:false,role:'supervisor',apps:[],appPerms:{},perms:[],me:null,
  users:[],tx:[],
  topupTab:'pending',loansTab:'pending',kycTab:'pending',supportTab:'open',eTab:'bill',
  selUid:null,selUser:null,uActiveTab:'info',editSupId:null,ticketId:null,
};

/* ── helpers ── */
const $  = id  => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);
const v  = id  => $(id)?.value??'';

/* ── XSS-safe helpers ── */
/* esc: HTML-escape any value for use in element text or quoted attribute values */
function esc(x){
  return String(x??'').replace(/[&<>"'`]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','`':'&#96;'}[c]));
}
/* jsq: value for a '…' JS string literal inside a "…" inline HTML attribute, e.g. onclick="fn('${jsq(id)}')" */
function jsq(x){
  return esc(String(x??'').replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\r/g,'\\r').replace(/\n/g,'\\n').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029'));
}
/* safeUrl: only http(s) URLs pass; anything else becomes '#'. Result still needs esc() when put in an attribute. */
function safeUrl(u){
  const s=String(u??'').trim();
  return /^https?:\/\//i.test(s)?s:'#';
}

function fmt(ts){
  if(!ts) return '—';
  let d;
  if(ts&&typeof ts==='object'&&ts.seconds) d=new Date(ts.seconds*1000);
  else if(typeof ts==='number') d=new Date(ts);
  else return '—';
  return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'})+
    ' '+d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
}
function sid(id=''){return id.length>12?id.slice(0,12)+'…':id}
function badge(s){
  const m={
    success:'badge-success',approved:'badge-success',completed:'badge-success',verified:'badge-success',paid:'badge-success',closed:'badge-muted',
    pending:'badge-warning',processing:'badge-warning',open:'badge-info',replied:'badge-info',
    rejected:'badge-danger',failed:'badge-danger',canceled:'badge-danger',frozen:'badge-danger',
  };
  return `<span class="badge ${Object.prototype.hasOwnProperty.call(m,s)?m[s]:'badge-muted'}">${esc(s||'—')}</span>`;
}
function toast(msg,type='info'){
  if(type==='success'&&S.uid&&!/copied/i.test(msg)) logAct('success',msg);
  const t=document.createElement('div');
  t.className=`toast toast-${type}`;
  t.innerHTML=`<span>${esc(msg)}</span><button onclick="this.parentElement.remove()">×</button>`;
  $('toasts').prepend(t);
  setTimeout(()=>t.remove(),5000);
}
function openModal(id){$(id).classList.add('open')}
function closeModal(id){$(id).classList.remove('open')}
window.closeModal=closeModal;

function setAlert(id,type,msg){const e=$(id);e.className=`alert alert-${type} show`;e.innerHTML=esc(msg)}
function clearAlert(id){const e=$(id);e.className='alert';e.textContent=''}

function loadingRow(c){return `<tr><td colspan="${c}"><div class="loading"><div class="spinner"></div>Loading…</div></td></tr>`}
function emptyRow(c,ic,m){return `<tr><td colspan="${c}"><div class="empty"><div>${ic}</div><p>${esc(m)}</p></div></td></tr>`}
function dr(label,val){return `<div class="detail-row"><span class="dr-lbl">${esc(label)}</span><span class="dr-val">${val||'—'}</span></div>`}
function dgr(label,val){return `<div class="detail-row"><div class="dr-lbl">${esc(label)}</div><div class="dr-val">${val||'—'}</div></div>`}


/* account status (docs §7): accountStatus = active | suspended | banned; legacy flags still read */
function acctStatus(u){
  const st=u&&u.accountStatus;
  if(st==='suspended'||st==='banned') return st;
  if(u&&u.banned) return 'banned';
  if(u&&(u.suspended||isRestricted(u))) return 'suspended';
  return 'active';
}
const isRestricted=u=>acctStatus(u)!=='active';
function hasPerm(p){return S.isSA||S.perms.includes(p)}
/* canApp('SonAI') = may open that platform; canApp('SonAI','edit_settings') = has that permission there */
function canApp(app,perm){
  if(S.isSA) return true;
  if(!S.apps.includes(app)) return false;
  if(!perm) return true;
  const p=S.appPerms[app]||[];
  return p.includes('*')||p.includes(perm);
}
/* audit log: every admin action is written to admin_logs (who, which platform, what, when) */
async function logAct(action,detail,app){
  try{
    await addDoc(_collection(db,'admin_logs'),{uid:S.uid,accountNumber:S.acc,name:S.me?.name||'',role:S.role,
      app:app||APP_ID,action:String(action).slice(0,120),detail:String(detail||'').slice(0,500),page:S.page||'',ts:Date.now()});
  }catch(e){console.warn('audit log failed',e.message)}
}
function nowTs(){return Date.now()}

$$('.modal-overlay').forEach(o=>o.addEventListener('click',e=>{if(e.target===o)window.closeModal(o.id)}));

/* ════════════ AUTH ════════════ */
let _entering=false, _launched=false;

/* Verify the signed-in Firebase user is an admin (admins/{uid}), derive role + per-app permissions, open the panel.
   Roles: account 0 / apps ['*'] = super admin; account 1-8 / 01-08 = owner of one platform or company;
   anything else = supervisor limited to admins/{uid}.apps with admins/{uid}.appPerms[app]. */
async function enterPanel(user){
  const uid=user.uid;
  const aSnap=await withTimeout(getDoc(_doc(db,'admins',uid)),15000,'firestore-timeout');
  if(!aSnap.exists()){await signOut(auth);throw new Error('Access denied. This account is not an admin.')}
  const a=aSnap.data();
  if(a.enabled===false){await signOut(auth);throw new Error('This admin account is disabled.')}
  let me=null;
  try{const m=await withTimeout(getDoc(doc(db,'users',uid)),15000,'firestore-timeout'); if(m.exists()) me=m.data()}catch(_){}
  const acc=String(a.accountNumber??me?.accountNumber??'');
  const declared=Array.isArray(a.apps)?a.apps:['*'];           /* missing apps = all (docs/FIRESTORE_STRUCTURE.md §4) */
  const isSA=acc==='0'||declared.includes('*');
  const ownerApp=ACCOUNT_APP[acc]||null;
  const role=isSA?'super':ownerApp?'owner':'supervisor';
  const apps=isSA?['*']:ownerApp?[ownerApp]:declared;
  const appPerms={};
  apps.filter(x=>x!=='*').forEach(x=>{
    if(role==='owner') appPerms[x]=x===APP_ID?ALL_PERMS.map(p=>p.id):['*'];
    else appPerms[x]=(a.appPerms&&a.appPerms[x])||[];
  });
  const perms=isSA||(role==='owner'&&ownerApp===APP_ID)?ALL_PERMS.map(p=>p.id):(appPerms[APP_ID]||[]);
  S={...S,uid,acc,isSA,role,apps,appPerms,perms,me:{...(me||{}),...a,name:a.name||me?.name||user.email||'Admin'}};
  if(!_launched){_launched=true;launchApp()}
}

function loginErrMsg(e){
  const c=e?.code||'';
  if(c==='auth/invalid-credential'||c==='auth/wrong-password'||c==='auth/user-not-found'||c==='auth/invalid-email') return 'Invalid email or password.';
  if(c==='auth/too-many-requests') return 'Too many attempts. Try again later.';
  if(c==='auth/network-request-failed') return 'Network error. Check your connection.';
  if(c==='timeout') return 'Sign-in timed out. Check your connection, or open the page in a normal browser tab.';
  if(c==='firestore-timeout') return 'Signed in, but the database did not respond. Check your connection / Firestore rules.';
  if(c==='permission-denied'||/insufficient permissions/i.test(e?.message||'')) return 'Signed in, but Firestore denied access (check security rules).';
  return (c?c+' — ':'')+(e?.message||'Unknown error');
}

async function doLogin(){
  const email=v('loginEmail').trim(),pass=v('loginPass');
  clearAlert('loginErr');
  if(!email||!pass){setAlert('loginErr','danger','Enter email and password.');return}
  const btn=$('loginBtn'); btn.disabled=true; btn.textContent='Signing in…';
  _entering=true;
  try{
    const cred=await withTimeout(signInWithEmailAndPassword(auth,email,pass),20000,'timeout');
    await enterPanel(cred.user);
  }catch(e){
    console.error('Login error',e);
    setAlert('loginErr','danger',loginErrMsg(e));
  }finally{
    _entering=false;
    btn.disabled=false;btn.textContent='Sign In';
  }
}
window.doLogin=doLogin;
$('loginPass').addEventListener('keydown',e=>{if(e.key==='Enter')doLogin()});

async function doLogout(){
  await signOut(auth);
  location.reload();
}
window.doLogout=doLogout;

/* Keep UI in sync: restore a persisted session, or show login when signed out */
onAuthStateChanged(auth,async u=>{
  if(!u){
    _launched=false;
    $('loginScreen').style.display='flex';$('app').style.display='none';
    return;
  }
  if(_entering||_launched) return; /* manual login in progress handles it */
  try{ await enterPanel(u); }
  catch(e){ console.error(e); setAlert('loginErr','danger',loginErrMsg(e)); }
});

/* ════════════ LAUNCH ════════════ */
function launchApp(){
  $('loginScreen').style.display='none'; $('app').style.display='flex';
  $('topName').textContent=S.me?.name||'Admin';
  $('topAcc').textContent='Account #'+S.acc;
  $('topAvatar').textContent=(S.me?.name||'A')[0].toUpperCase();
  const owner=ACCOUNT_APP[S.acc];
  $('topRole').textContent=S.isSA?'Super Admin':S.role==='owner'?'Owner · '+owner:'Supervisor';
  $('topRole').className='role-pill '+(S.isSA?'role-super':'role-sup');
  $$('[data-super]').forEach(el=>{if(!S.isSA)el.style.display='none'});
  $$('[data-app]').forEach(el=>{if(!canApp(el.dataset.app))el.style.display='none'});
  $$('[data-admins]').forEach(el=>{if(!(S.isSA||S.role==='owner'))el.style.display='none'});
  $$('[data-perm]').forEach(el=>{if(!hasPerm(el.dataset.perm))el.style.display='none'});
  showPage(S.isSA||S.role==='super'?'group':(S.apps.includes(APP_ID)?'dashboard':'entity:'+S.apps[0])); loadBadges();
  logAct('login','Signed in');
  clearInterval(window.__badgeTimer); if(canApp(APP_ID)) window.__badgeTimer=setInterval(loadBadges, 30000);
}

/* ════════════ NAV ════════════ */
function showPage(name){
  /* Stop support polling when leaving support page */
  if(S.page==='support'&&name!=='support') stopSupportPolling();
  /* Start support polling when entering support page */
  if(name==='support') setTimeout(startSupportPolling,500);
  S.page=name;
  const pageKey=name.split(':')[0]; /* 'entity:SonAI' -> page-entity */
  $$('.page').forEach(p=>p.classList.remove('active'));
  $$('.nav-item').forEach(n=>n.classList.remove('active'));
  $(`page-${pageKey}`)?.classList.add('active');
  document.querySelector(`[data-page="${name}"]`)?.classList.add('active');
  ({
    dashboard:loadDashboard,users:loadUsers,transactions:loadTransactions,
    topup:loadTopup,loans:loadLoans,kyc:loadKyc,accrequests:loadAccReqs,
    eservices:loadEServices,support:loadSupport,
    splitpayments:loadSplitPayments,paymentrequests:loadPaymentRequests,
    hubreqs:loadHubReqs,transfer:loadTransferPage,
  })[name]?.();
  (window.__cpPages||{})[pageKey]?.(name);
  document.body.classList.remove('nav-open');
}
window.showPage=showPage;
window.__cp={db,auth,APP_ID,logAct,canApp,ALL_PERMS,raw:{collection:_collection,doc:_doc},esc,jsq,safeUrl,get S(){return S},fmt,toast,openModal,closeModal,setAlert,clearAlert,hasPerm,fb:{collection,doc,getDoc,getDocs,setDoc,addDoc,updateDoc,deleteDoc,query,where,orderBy,limit,getCountFromServer,serverTimestamp,writeBatch}};

/* ════════════ BADGES ════════════ */
async function loadBadges(){
  if(!canApp(APP_ID)) return;
  for(const [col,f,val,id] of [
    ['topup_requests','status','pending','badgeTopup'],
    ['loans','status','pending','badgeLoans'],
    ['kyc_requests','status','pending','badgeKyc'],
    ['support_chats','status','open','badgeSupport'],
    ['account_number_requests','status','pending','badgeAccReq'],
    ['sonpay_account_requests','status','pending','badgeHubReqs'],
  ]){
    try{const q=await getDocs(query(collection(db,col),where(f,'==',val)));
      const el=$(id);if(el){el.textContent=q.size;el.style.display=q.size>0?'':'none'}}
    catch(_){}
  }
}

/* ════════════ DASHBOARD ════════════ */
async function loadDashboard(){
  ['dUsers','dVerified','dTopup','dSupport','dKyc','dLoans','dSplits','dBusiness','dFrozen','dHubReqs','dBalanceHero','dTxHero'].forEach(id=>{const el=$(id);if(el)el.textContent='…'});
  try{
    const [users,topup,supp,kyc,loans,splits]=await Promise.all([
      getDocs(collection(db,'users')),
      getDocs(query(collection(db,'topup_requests'),where('status','==','pending'))),
      getDocs(query(collection(db,'support_chats'),where('status','==','open'))),
      getDocs(query(collection(db,'kyc_requests'),where('status','==','pending'))),
      getDocs(query(collection(db,'loans'),where('status','==','pending'))),
      getDocs(query(collection(db,'splitRequests'),orderBy('createdAt','desc'),limit(50))),
    ]);
    $('dUsers').textContent=users.size;
    $('dTopup').textContent=topup.size;
    $('dSupport').textContent=supp.size;
    $('dKyc').textContent=kyc.size;
    $('dLoans').textContent=loans.size;
    $('dSplits').textContent=splits.size;
    let total=0,verified=0,business=0,frozen=0;
    users.docs.forEach(d=>{
      const u=d.data();
      total+=(u.balance||0);
      if(u.IsV) verified++;
      if(u.type) business++;
      if(isRestricted(u)) frozen++;
    });
    $('dBalanceHero').innerHTML=`${esc(total.toLocaleString('en',{minimumFractionDigits:2,maximumFractionDigits:2}))}<span>USD</span>`;
    $('dVerified').textContent=verified;
    const vSub=$('dVerifiedSub'); if(vSub) vSub.textContent=`${users.size} users total`;
    $('dBusiness').textContent=business;
    $('dFrozen').textContent=frozen;
    try{
      const hubQ=await getDocs(query(collection(db,'sonpay_account_requests'),where('status','==','pending')));
      $('dHubReqs').textContent=hubQ.size;
    }catch(_){$('dHubReqs').textContent='—'}
    try{
      const txCount=await getCountFromServer(collection(db,'transactions'));
      const cnt=txCount.data().count;
      $('dTxHero').textContent=cnt.toLocaleString();
    }catch(_){$('dTxHero').textContent='—'}
    // Activity feed
    try{
      const txSnap=await getDocs(query(collection(db,'transactions'),orderBy('timestamp','desc'),limit(12)));
      const feed=$('dashActivityFeed');
      if(!txSnap.size) feed.innerHTML='<div class="empty"><div>💸</div><p>No transactions yet</p></div>';
      else{
      const typeIcon=(t)=>({transfer:'💸',topup:'⬆️',admin_credit:'✅',admin_debit:'🔴',admin_transfer:'💎','Split Payment':'✂️','QR Payment':'📱','NFC Payment':'📶',bill:'🧾',gift_card:'🎁',loan:'🏦',donation:'💝'}[t]||'💳');
      const typeColor=(t)=>({admin_credit:'credit',admin_debit:'debit',transfer:'transfer',admin_transfer:'admin'}[t]||'transfer');
      feed.innerHTML=txSnap.docs.map(d=>{const tx=d.data();const t=tx.serviceType||tx.type||'tx';
        return`<div class="activity-item">
          <div class="activity-icon ${typeColor(t)}">${typeIcon(t)}</div>
          <div class="activity-info">
            <strong>${esc(tx.serviceName||t)}</strong>
            <span>${esc(tx.fromAccount||'—')} → ${esc(tx.toAccount||'—')}</span>
          </div>
          <div>
            <div class="activity-amount" style="color:${t==='admin_debit'?'var(--red)':'var(--green)'}">${esc(tx.amount??'—')} ${esc(tx.currency||'')}</div>
            <div style="font-size:10px;color:var(--text3);text-align:right;margin-top:2px">${fmt(tx.timestamp)}</div>
          </div>
        </div>`}).join('');
      }
    }catch(_){}
    // Transfer history widget
    try{
      const trSnap=await getDocs(query(collection(db,'transactions'),where('type','==','admin_transfer'),orderBy('timestamp','desc'),limit(5)));
      const trHist=$('dashTransferHistory');
      if(trSnap.empty){trHist.innerHTML='<div class="empty" style="padding:20px"><div>💸</div><p>No transfers yet</p></div>';return}
      trHist.innerHTML=trSnap.docs.map(d=>{const tx=d.data();return`
        <div class="transfer-history-item">
          <div class="th-icon">💎</div>
          <div class="th-info">
            <strong>${esc(tx.fromAccount||'—')} → ${esc(tx.toAccount||'—')}</strong>
            <span>${esc(tx.description||tx.serviceName||'Admin Transfer')} · ${fmt(tx.timestamp)}</span>
          </div>
          <div class="th-amount">${esc(tx.amount)} ${esc(tx.currency||'')}</div>
        </div>`}).join('');
    }catch(_){const el=$('dashTransferHistory');if(el)el.innerHTML=''}
  }catch(e){toast('Dashboard error: '+e.message,'danger')}
}
window.loadDashboard=loadDashboard;

/* Quick transfer on dashboard */
let _qfFromUser=null,_qfToUser=null;
async function quickLookupFrom(){
  const acc=v('quickFromAcc').trim(); if(acc.length<2) return;
  try{
    const q=await getDocs(query(collection(db,'users'),where('accountNumber','==',acc)));
    const prev=$('quickFromPreview');
    if(q.empty){prev.style.display='none';_qfFromUser=null;return}
    const u=q.docs[0].data(); _qfFromUser={id:q.docs[0].id,...u};
    $('quickFromPreview').style.display='block';
    $('quickFromPreview').innerHTML=`<div class="acc-name">${esc(u.name||u.displayName||'—')}</div><div class="acc-bal">Balance: ${(u.balance||0).toFixed(2)} ${esc(u.currency||'')}</div><div class="acc-meta">#${esc(u.accountNumber)} · ${esc(u.email||'—')}</div>`;
  }catch(_){}
}
async function quickLookupTo(){
  const acc=v('quickToAcc').trim(); if(acc.length<2) return;
  try{
    const q=await getDocs(query(collection(db,'users'),where('accountNumber','==',acc)));
    const prev=$('quickToPreview');
    if(q.empty){prev.style.display='none';_qfToUser=null;return}
    const u=q.docs[0].data(); _qfToUser={id:q.docs[0].id,...u};
    $('quickToPreview').style.display='block';
    $('quickToPreview').innerHTML=`<div class="acc-name">${esc(u.name||u.displayName||'—')}</div><div class="acc-bal">Balance: ${(u.balance||0).toFixed(2)} ${esc(u.currency||'')}</div><div class="acc-meta">#${esc(u.accountNumber)} · ${esc(u.email||'—')}</div>`;
  }catch(_){}
}
async function doQuickTransfer(){
  clearAlert('quickTransferAlert');
  if(!_qfFromUser){setAlert('quickTransferAlert','danger','Search for the source account first.');return}
  if(!_qfToUser){setAlert('quickTransferAlert','danger','Search for the destination account first.');return}
  const amount=parseFloat(v('quickAmount'));
  if(!amount||amount<=0){setAlert('quickTransferAlert','danger','Enter a valid amount.');return}
  if(_qfFromUser.id===_qfToUser.id){setAlert('quickTransferAlert','danger','Cannot transfer to the same account.');return}
  if(amount>(_qfFromUser.balance||0)){setAlert('quickTransferAlert','danger','Insufficient balance.');return}
  await executeTransfer(_qfFromUser,_qfToUser,amount,v('quickDesc').trim()||'Quick Admin Transfer','quickTransferAlert');
  if(!$('quickTransferAlert').classList.contains('alert-danger')){
    $('quickFromAcc').value=''; $('quickToAcc').value=''; $('quickAmount').value=''; $('quickDesc').value='';
    $('quickFromPreview').style.display='none'; $('quickToPreview').style.display='none';
    _qfFromUser=null; _qfToUser=null;
    loadDashboard();
  }
}
window.quickLookupFrom=quickLookupFrom;window.quickLookupTo=quickLookupTo;window.doQuickTransfer=doQuickTransfer;

/* ════════════ USERS ════════════ */
async function loadUsers(){
  $('usersBody').innerHTML=loadingRow(11);
  try{
    const snap=await getDocs(collection(db,'users'));
    S.users=snap.docs.map(d=>({id:d.id,...d.data()}));
    $('userCountLabel').textContent=`${S.users.length} users total`;
    renderUsers(S.users);
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadUsers=loadUsers;

function renderUsers(list){
  const tbody=$('usersBody');
  if(!list.length){tbody.innerHTML=emptyRow(11,'👥','No users found');return}
  tbody.innerHTML=list.map(u=>{
    const acc=String(u.accountNumber??'—');
    const isSA=RESERVED_ACC.includes(acc);
    const isFrozen=isRestricted(u);
    /* Business = any user that has a non-empty "type" field */
    const typeLabel=u.type?u.type:'Personal';
    return`<tr ${isFrozen?'style="opacity:.6"':''}>
      <td><strong class="mono">${esc(acc)}</strong>${isSA?` <span class="badge badge-super">SA</span>`:''}</td>
      <td><strong>${esc(u.name||u.displayName||'—')}</strong></td>
      <td style="font-size:11px">${esc(u.email||'—')}</td>
      <td style="font-size:11px">${esc(u.phone||u.phoneNumber||'—')}</td>
      <td class="mono"><strong>${(u.balance??0).toFixed(2)}</strong></td>
      <td>${esc(u.currency||'—')}</td>
      <td>${u.IsV?'<span class="badge badge-success">✓</span>':'<span class="badge badge-muted">No</span>'}</td>
      <td>${u.type?`<span class="badge badge-info">${esc(typeLabel)}</span>`:'<span class="badge badge-muted">Personal</span>'}</td>
      <td>${isFrozen?'<span class="badge badge-danger">'+(acctStatus(u)==='banned'?'⛔ Banned':'⏸ Suspended')+'</span>':'<span class="badge badge-success">Active</span>'}</td>
      <td style="font-size:11px">${fmt(u.createdAt||u.registeredAt)}</td>
      <td><button class="btn btn-xs btn-ghost" onclick="viewUser('${jsq(u.id)}')">View</button></td>
    </tr>`;
  }).join('');
}

function filterUsers(){
  const q=v('userSearch').toLowerCase(); const f=v('userFilter');
  renderUsers(S.users.filter(u=>{
    const txt=((u.name||'')+(u.accountNumber||'')+(u.email||'')+(u.phone||'')).toLowerCase();
    if(q&&!txt.includes(q)) return false;
    if(f==='verified'   && !u.IsV) return false;
    if(f==='unverified' && u.IsV)  return false;
    if(f==='frozen'     && !isRestricted(u)) return false;
    if(f==='personal'   && u.type) return false;
    if(f==='business'   && !u.type) return false;
    if(['ORG','Bank','TS','Platform'].includes(f) && (u.type||'').toLowerCase()!==f.toLowerCase()) return false;
    return true;
  }));
}
window.filterUsers=filterUsers;

/* ════════════ VIEW USER ════════════ */
async function viewUser(uid){
  try{
    const snap=await getDoc(doc(db,'users',uid));
    if(!snap.exists()){toast('User not found','danger');return}
    S.selUid=uid;
    S.selUser={id:uid,...snap.data()};
    const idx=S.users.findIndex(x=>x.id===uid);
    if(idx!==-1) S.users[idx]=S.selUser;

    const u=S.selUser;
    $('uModalTitle').textContent=`${u.name||u.displayName||'—'} · #${u.accountNumber||'—'}`;

    const isFrozen=isRestricted(u);
    $('uFreezeWarning').style.display=isFrozen?'flex':'none';
    $('uFreezeBtn').textContent=isFrozen?'🔓 Reactivate':'⏸ Suspend / Ban';
    $('uFreezeBtn').className='btn btn-sm '+(isFrozen?'btn-success':'btn-danger');

    const skip=new Set(['id','password','fcmToken','fcmTokens']);
    const known=[
      ['Account #',esc(u.accountNumber)],['Name',esc(u.name||u.displayName)],['Email',esc(u.email)],
      ['Phone',esc(u.phone||u.phoneNumber)],['Balance',`<strong>${(u.balance??0).toFixed(2)} ${esc(u.currency||'')}</strong>`],
      ['Currency',esc(u.currency)],['Account Type',esc(u.type||'Personal')],
      ['Verified (IsV)',u.IsV?'<span class="badge badge-success">✓ Yes</span>':'<span class="badge badge-muted">No</span>'],
      ['Account Status',isFrozen?'<span class="badge badge-danger">'+(acctStatus(u)==='banned'?'⛔ Banned':'⏸ Suspended')+'</span>':'<span class="badge badge-success">Active</span>'],
      ['Sign-in Method',esc(u.signInMethod||'email')],
      ['Google Account',u.googleLinked?'<span class="badge badge-success">Linked</span> '+esc(u.googleEmail||''):'<span class="badge badge-muted">Not linked</span>'],
      ['Registered',fmt(u.createdAt||u.registeredAt)],['Last Updated',fmt(u.updatedAt)],
      ['Verified At',fmt(u.verifiedAt)],['Verified By',u.verifiedBy?`#${esc(u.verifiedBy)}`:'—'],
      ['Status Message',esc(u.accountStatusMessage||'—')],['Status Changed',fmt(u.statusChangedAt)],['Changed By',u.statusChangedBy?`#${esc(u.statusChangedBy)}`:'—'],
      ['Freeze Reason',esc(u.freezeReason||'—')],
      ['Acc Changed',fmt(u.accountChangedAt)],['Previous Acc #',esc(u.previousAccountNumber||'—')],
      ['Gender',esc(u.gender||'—')],['Date of Birth',esc(u.dob||u.dateOfBirth||'—')],
      ['Country',esc(u.country||'—')],['City',esc(u.city||'—')],
      ['Address',esc(u.address||'—')],['National ID',esc(u.nationalId||u.idNumber||'—')],
      ['Firebase UID',`<span class="mono" style="font-size:10px">${esc(uid)}</span>`],
    ];
    const knownKeys=new Set(['accountNumber','name','displayName','email','phone','phoneNumber',
      'balance','currency','type','IsV','createdAt','registeredAt','updatedAt','verifiedAt',
      'verifiedBy','accountChangedAt','previousAccountNumber','gender','dob','dateOfBirth',
      'country','city','address','nationalId','idNumber','frozen','isFrozen','frozenAt','frozenBy','accountStatus','accountStatusMessage','statusChangedAt','statusChangedBy','banned','suspended',
      'freezeReason','signInMethod','googleLinked','googleEmail','legacyBackfilled','app']);
    let grid=known.map(([l,v])=>dgr(l,v||'—')).join('');
    const extra=[];
    for(const [k,val] of Object.entries(u)){
      if(!knownKeys.has(k)&&!skip.has(k)&&k!=='id'){
        let display;
        if(val&&typeof val==='object'&&val.seconds) display=esc(fmt(val));
        else if(typeof val==='boolean') display=val?'Yes':'No';
        else if(typeof val==='object') display=`<span class="mono" style="font-size:10px">${esc(JSON.stringify(val))}</span>`;
        else display=esc(String(val??'—'));
        extra.push(dgr(k,display));
      }
    }
    if(extra.length) grid+=extra.join('');
    $('uInfoGrid').innerHTML=grid;
    $('uExtraInfo').innerHTML='';
    switchUTab('info', document.querySelector('.uTabBtn'));
    $('uAddBalBtn').style.display   =hasPerm('add_balance')?'':'none';
    $('uDeductBtn').style.display   =hasPerm('deduct_balance')?'':'none';
    $('uVerifyBtn').style.display   =(hasPerm('verify_users')&&!u.IsV)?'':'none';
    $('uEditBtn').style.display     =hasPerm('edit_users')?'':'none';
    $('uChangeAccBtn').style.display=hasPerm('change_account_number')?'':'none';
    $('uFreezeBtn').style.display   =hasPerm('freeze_users')?'':'none';
    $('uNotifBtn').style.display    ='';
    $('uDeleteBtn').style.display   =(S.isSA&&!RESERVED_ACC.includes(String(u.accountNumber||'')))?'':'none';
    openModal('userModal');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.viewUser=viewUser;

async function switchUTab(tab, btn){
  S.uActiveTab=tab;
  $$('.uTabBtn').forEach(b=>b.classList.remove('active'));
  if(!btn) btn=document.querySelector(`.uTabBtn[onclick*="'${tab}'"]`);
  btn?.classList.add('active');
  ['info','txs','kyc','loans','topup','beneficiaries','splits'].forEach(t=>$(`uTab-${t}`).style.display=t===tab?'':'none');
  if(tab==='txs')           await loadUserTx();
  if(tab==='kyc')           await loadUserKyc();
  if(tab==='loans')         await loadUserLoans();
  if(tab==='topup')         await loadUserTopup();
  if(tab==='beneficiaries') await loadUserBeneficiaries();
  if(tab==='splits')        await loadUserSplits();
}
window.switchUTab=switchUTab;

async function loadUserTx(){
  $('uTxBody').innerHTML=loadingRow(6);
  try{
    const uid=S.selUid; const u=S.selUser;
    const qs=await getDocs(query(collection(db,'users',uid,'transactions'),orderBy('timestamp','desc'),limit(100)));
    const docs=[...qs.docs];
    docs.sort((a,b)=>(b.data().timestamp||0)-(a.data().timestamp||0));
    const tbody=$('uTxBody');
    if(!docs.length){tbody.innerHTML=emptyRow(6,'💸','No transactions');return}
    tbody.innerHTML=docs.slice(0,100).map(d=>{
      const tx=d.data();
      const acc=String(S.selUser?.accountNumber||'');
      const isOut=tx.fromAccount===acc||tx.from===S.selUid;
      const counterpart=isOut?(tx.toName||tx.recipientName||tx.toAccount||tx.to?.slice?.(0,8)||'—'):(tx.fromName||tx.senderName||tx.fromAccount||tx.from?.slice?.(0,8)||'—');
      const amtColor=isOut?'var(--red)':'var(--green)';
      const sign=isOut?'−':'+';
      return`<tr>
        <td class="mono" style="font-size:10px"><button class="btn-link" onclick="viewTx('${jsq(d.id)}')" style="font-family:var(--mono)">${esc(sid(d.id))}</button></td>
        <td>${esc(tx.serviceType||tx.type||'—')}</td>
        <td class="mono" style="color:${amtColor};font-weight:700">${sign}${esc(tx.amount??'—')} ${esc(tx.currency||'')}</td>
        <td>${esc(counterpart)}</td>
        <td>${badge(tx.status)}</td>
        <td>${fmt(tx.timestamp)}</td>
      </tr>`;
    }).join('');
  }catch(e){$('uTxBody').innerHTML=emptyRow(6,'⚠️','Error: '+e.message)}
}

async function loadUserKyc(){
  $('uKycBody').innerHTML='<div class="loading"><div class="spinner"></div>Loading…</div>';
  try{
    const q=await getDocs(query(collection(db,'kyc_requests'),where('userId','==',S.selUid)));
    if(q.empty){$('uKycBody').innerHTML='<div class="empty"><div>🪪</div><p>No KYC submissions</p></div>';return}
    $('uKycBody').innerHTML=q.docs.map(d=>{const k=d.data();
      const imgs=[k.frontImageUrl,k.backImageUrl,k.selfieUrl,k.documentUrl].filter(Boolean);
      return`
      <div style="background:var(--surf2);border:1px solid var(--border);border-radius:var(--r);padding:14px;margin-bottom:10px">
        ${dr('Status',badge(k.status))}
        ${dr('ID Type',esc(k.idType||k.documentType||'—'))}
        ${dr('ID Number',esc(k.idNumber||'—'))}
        ${dr('Full Name',esc(k.name||k.fullName||'—'))}
        ${k.dateOfBirth?dr('Date of Birth',esc(k.dateOfBirth)):''}
        ${k.nationality?dr('Nationality',esc(k.nationality)):''}
        ${k.address?dr('Address',esc(k.address)):''}
        ${dr('Submitted',fmt(k.timestamp||k.submittedAt))}
        ${k.reviewedAt?dr('Reviewed At',fmt(k.reviewedAt)):''}
        ${k.reviewedBy?dr('Reviewed By',esc('#'+k.reviewedBy)):''}
        ${k.rejectionReason?dr('Rejection Reason',`<span style="color:var(--red)">${esc(k.rejectionReason)}</span>`):''}
        ${imgs.length?`<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">${imgs.map(url=>`<a href="${esc(safeUrl(url))}" target="_blank" rel="noopener noreferrer"><img src="${esc(safeUrl(url))}" style="height:90px;border-radius:6px;border:1px solid var(--border);cursor:zoom-in" onerror="this.style.display='none'"></a>`).join('')}</div>`:''}
      </div>`}).join('');
  }catch(e){$('uKycBody').innerHTML=`<p style="color:var(--red);font-size:12px">Error: ${esc(e.message)}</p>`}
}

async function loadUserLoans(){
  $('uLoansBody').innerHTML=loadingRow(5);
  try{
    const q=await getDocs(query(collection(db,'loans'),where('userId','==',S.selUid)));
    if(q.empty){$('uLoansBody').innerHTML=emptyRow(5,'🏦','No loan requests');return}
    $('uLoansBody').innerHTML=q.docs.map(d=>{const r=d.data();return`<tr>
      <td class="mono"><strong>${esc(r.amount||r.loanAmount||'—')}</strong> ${esc(r.currency||'')}</td>
      <td>${esc(r.loanType||r.type||'—')}</td>
      <td style="max-width:160px">${r.supporting_file?`<span style='font-size:11px;color:var(--cyan)'>📎 ${esc(r.supporting_file)}</span>`:'<span style="color:var(--text3)">—</span>'}</td>
      <td>${fmt(r.timestamp||r.createdAt)}</td>
      <td>${badge(r.status)}</td></tr>`}).join('');
  }catch(e){$('uLoansBody').innerHTML=emptyRow(5,'⚠️','Error: '+e.message)}
}

async function loadUserTopup(){
  $('uTopupBody').innerHTML=loadingRow(5);
  try{
    const q=await getDocs(query(collection(db,'topup_requests'),where('userId','==',S.selUid)));
    if(q.empty){$('uTopupBody').innerHTML=emptyRow(5,'⬆️','No top-up requests');return}
    $('uTopupBody').innerHTML=q.docs.map(d=>{const r=d.data();return`<tr>
      <td class="mono"><strong>${esc(r.amount)}</strong> ${esc(r.currency||'')}</td>
      <td>${esc(r.method||r.paymentMethod||'—')}</td>
      <td class="mono" style="font-size:10px">${esc(r.transactionId||r.txId||'—')}</td>
      <td>${fmt(r.timestamp||r.createdAt)}</td>
      <td>${badge(r.status)}</td></tr>`}).join('');
  }catch(e){$('uTopupBody').innerHTML=emptyRow(5,'⚠️','Error: '+e.message)}
}

async function loadUserBeneficiaries(){
  $('uBeneficiariesBody').innerHTML='<div class="loading"><div class="spinner"></div>Loading…</div>';
  try{
    const q=await getDocs(collection(db,'users',S.selUid,'beneficiaries'));
    if(q.empty){$('uBeneficiariesBody').innerHTML='<div class="empty"><div>👤</div><p>No saved beneficiaries</p></div>';return}
    $('uBeneficiariesBody').innerHTML=q.docs.map(d=>{const b=d.data();return`
      <div style="background:var(--surf2);border:1px solid var(--border);border-radius:var(--r);padding:12px 14px;margin-bottom:8px;display:flex;gap:12px;align-items:center">
        <div style="flex:1">
          <strong>${esc(b.name||'—')}</strong>
          <div style="font-size:11px;color:var(--text3);margin-top:2px">Account #${esc(b.accountNumber||'—')} · ${esc(b.currency||'—')}</div>
        </div>
        ${b.IsV?'<span class="badge badge-success">✓</span>':''}
        <span class="badge badge-muted">${esc(b.addedAt?fmt(b.addedAt):'—')}</span>
      </div>`}).join('');
  }catch(e){$('uBeneficiariesBody').innerHTML=`<div class="empty"><div>⚠️</div><p>${esc(e.message)}</p></div>`}
}

async function loadUserSplits(){
  $('uSplitsBody').innerHTML=loadingRow(7);
  try{
    const uid=S.selUid;
    const [qInit,qPart]=await Promise.all([
      getDocs(query(collection(db,'splitRequests'),where('initiator','==',uid))),
      getDocs(query(collection(db,'splitRequests'),where('participants','array-contains',uid))),
    ]);
    const seen=new Set(); const docs=[];
    [...qInit.docs,...qPart.docs].forEach(d=>{if(!seen.has(d.id)){seen.add(d.id);docs.push(d)}});
    if(!docs.length){$('uSplitsBody').innerHTML=emptyRow(7,'✂️','No split payments');return}
    docs.sort((a,b)=>(b.data().createdAt||0)-(a.data().createdAt||0));
    $('uSplitsBody').innerHTML=docs.map(d=>{
      const s=d.data();
      const role=s.initiator===uid?'Initiator':'Participant';
      const paid=(s.paidBy||[]).length; const total=(s.participants||[]).length+1;
      return`<tr>
        <td><span class="badge ${role==='Initiator'?'badge-blue':'badge-muted'}">${role}</span></td>
        <td class="mono">${esc(s.recipientName||s.recipientAccount||'—')}</td>
        <td class="mono"><strong>${esc(s.totalAmount||'—')}</strong> ${esc(s.currency||'')}</td>
        <td class="mono">${esc(s.perPersonAmount||'—')} ${esc(s.currency||'')}</td>
        <td>${paid}/${esc(total)}</td>
        <td>${badge(s.status)}</td>
        <td>${fmt(s.createdAt)}</td>
      </tr>`;
    }).join('');
  }catch(e){$('uSplitsBody').innerHTML=emptyRow(7,'⚠️','Error: '+e.message)}
}

/* ════════════ ADD / DEDUCT BALANCE ════════════ */
function openAddBalance(){
  if(!S.selUser) return;
  const u=S.selUser;
  $('balOp').value='add'; $('balTitle').textContent='Add Balance';
  $('balAmount').value=''; $('balDesc').value='';
  $('balUserName').textContent=u.name||u.displayName||'—';
  $('balUserAcc').textContent='#'+(u.accountNumber||'—');
  $('balUserBal').textContent=(u.balance??0).toFixed(2)+' '+(u.currency||'');
  $('balDeductNote').style.display='none';
  $('balConfirmBtn').className='btn btn-primary';
  clearAlert('balAlert');
  openModal('balModal'); closeModal('userModal');
}
function openDeductBalance(){
  if(!S.selUser) return;
  const u=S.selUser;
  $('balOp').value='deduct'; $('balTitle').textContent='Deduct Balance';
  $('balAmount').value=''; $('balDesc').value='';
  $('balUserName').textContent=u.name||u.displayName||'—';
  $('balUserAcc').textContent='#'+(u.accountNumber||'—');
  $('balUserBal').textContent=(u.balance??0).toFixed(2)+' '+(u.currency||'');
  $('balDeductNote').style.display='block';
  $('balConfirmBtn').className='btn btn-warning';
  clearAlert('balAlert');
  openModal('balModal'); closeModal('userModal');
}
window.openAddBalance=openAddBalance;
window.openDeductBalance=openDeductBalance;

async function confirmBalance(){
  const amount=parseFloat(v('balAmount'));
  const desc=v('balDesc').trim();
  const op=v('balOp');
  clearAlert('balAlert');
  if(!amount||amount<=0){setAlert('balAlert','danger','Enter a valid amount.');return}
  const u=S.selUser;
  if(!u){setAlert('balAlert','danger','No user selected.');return}
  if(op==='deduct'&&amount>(u.balance||0)){setAlert('balAlert','danger',`Exceeds balance (${(u.balance||0).toFixed(2)}).`);return}
  const btn=$('balConfirmBtn'); btn.disabled=true; btn.textContent='Processing…';
  try{
    const batch=writeBatch(db);
    const newBal=parseFloat(((u.balance||0)+(op==='add'?amount:-amount)).toFixed(10));
    const ts=nowTs();

    /* 1 ── Update user balance */
    batch.update(doc(db,'users',S.selUid),{balance:newBal});

    /* 2 ── Write to global transactions collection */
    const txRef=doc(collection(db,'transactions'));
    const txData = op==='add' ? {
      id:txRef.id,app:APP_ID, type:'admin_credit', serviceType:'Credit',
      serviceName: desc||'Balance Credit',
      amount, currency:u.currency||'USD',
      to:S.selUid, toAccount:String(u.accountNumber||''), toName:u.name||u.displayName||'',
      from:null, fromAccount:'SonPay', fromName:'SonPay',
      status:'success',
      description: desc||'Balance Credit',
      timestamp:ts,
      visibleToUser:true,
      _adminBy:S.acc, _adminUid:S.uid,
    } : {
      id:txRef.id,app:APP_ID, type:'admin_debit', serviceType:'Debit',
      serviceName: desc||'Balance Deduction',
      amount, currency:u.currency||'USD',
      from:S.selUid, fromAccount:String(u.accountNumber||''), fromName:u.name||u.displayName||'',
      to:null, toAccount:SONPAY_SYS_ACC, toName:'SonPay',
      status:'success',
      description: desc||'Balance Deduction',
      timestamp:ts,
      visibleToUser:true,
      _adminBy:S.acc, _adminUid:S.uid,
    };
    batch.set(txRef, txData);

    /* 3 ── Write to users/{uid}/transitions subcollection */
    const subTxRef=doc(db,'users',S.selUid,'transactions',txRef.id);
    batch.set(subTxRef,{...txData, id:txRef.id, globalTxId:txRef.id, isIncoming:op==='add', read:false});

    /* 4 ── If deduct: credit SonPay system account */
    if(op==='deduct'){
      try{
        const spQ=await getDocs(query(collection(db,'users'),where('accountNumber','==',SONPAY_SYS_ACC)));
        if(!spQ.empty){
          const spUid=spQ.docs[0].id;
          const spBal=spQ.docs[0].data().balance||0;
          batch.update(doc(db,'users',spUid),{balance:parseFloat((spBal+amount).toFixed(10))});
        }
      }catch(_){}
    }

    await batch.commit();
    S.selUser.balance=newBal;
    const idx=S.users.findIndex(x=>x.id===S.selUid);
    if(idx!==-1) S.users[idx].balance=newBal;
    toast(`${op==='add'?'Added':'Deducted'} ${amount} ${u.currency||'USD'} · New balance: ${newBal.toFixed(2)}`,'success');
    closeModal('balModal');
    renderUsers(S.users);
  }catch(e){setAlert('balAlert','danger','Error: '+e.message)}
  finally{btn.disabled=false;btn.textContent='Confirm'}
}
window.confirmBalance=confirmBalance;

/* ════════════ CORE TRANSFER ENGINE ════════════ */
async function executeTransfer(fromUser, toUser, amount, description, alertId){
  try{
    const ts=nowTs();
    const batch=writeBatch(db);
    const currency=fromUser.currency||'USD';

    /* 1 ── Update balances */
    const newFromBal=parseFloat(((fromUser.balance||0)-amount).toFixed(10));
    const newToBal=parseFloat(((toUser.balance||0)+amount).toFixed(10));
    batch.update(doc(db,'users',fromUser.id),{balance:newFromBal});
    batch.update(doc(db,'users',toUser.id),{balance:newToBal});

    /* 2 ── Global transaction record */
    const txRef=doc(collection(db,'transactions'));
    const txData={
      id:txRef.id,app:APP_ID,
      type:'admin_transfer',
      serviceType:'Transfer',
      serviceName:description||'Admin Transfer',
      amount,
      currency,
      from:fromUser.id,
      fromAccount:String(fromUser.accountNumber||''),
      fromName:fromUser.name||fromUser.displayName||'',
      to:toUser.id,
      toAccount:String(toUser.accountNumber||''),
      toName:toUser.name||toUser.displayName||'',
      status:'success',
      description:description||'Admin Transfer',
      timestamp:ts,
      visibleToUser:true,
      _adminBy:S.acc,
      _adminUid:S.uid,
    };
    batch.set(txRef,txData);

    /* 3 ── FROM user subcollection (debit) */
    const fromSubRef=doc(db,'users',fromUser.id,'transactions',txRef.id);
    batch.set(fromSubRef,{
      ...txData,
      id:txRef.id,
      globalTxId:txRef.id,
      direction:'debit',isIncoming:false,read:false,
      serviceType:'Transfer Out',
      serviceName:`Transfer to #${toUser.accountNumber||'—'}: ${description||''}`,
    });

    /* 4 ── TO user subcollection (credit) */
    const toSubRef=doc(db,'users',toUser.id,'transactions',txRef.id);
    batch.set(toSubRef,{
      ...txData,
      id:txRef.id,
      globalTxId:txRef.id,
      direction:'credit',isIncoming:true,read:false,
      serviceType:'Transfer In',
      serviceName:`Transfer to #${fromUser.accountNumber||'—'}: ${description||''}`,
    });

    /* 5 ── Notifications */
    const nFrom=doc(collection(db,'users',fromUser.id,'notifications'));
    batch.set(nFrom,{id:nFrom.id,title:'💸 Outgoing Transfer',message:`${amount} ${currency} has been debited and transferred to account #${toUser.accountNumber}.`,type:'transfer',timestamp:ts,read:false});
    const nTo=doc(collection(db,'users',toUser.id,'notifications'));
    batch.set(nTo,{id:nTo.id,title:'✅ Incoming Transfer',message:`Received ${amount} ${currency} From Account #${fromUser.accountNumber}.`,type:'transfer',timestamp:ts,read:false});

    await batch.commit();

    // Update local cache
    fromUser.balance=newFromBal; toUser.balance=newToBal;
    const fi=S.users.findIndex(x=>x.id===fromUser.id); if(fi!==-1) S.users[fi].balance=newFromBal;
    const ti=S.users.findIndex(x=>x.id===toUser.id); if(ti!==-1) S.users[ti].balance=newToBal;

    if(alertId) setAlert(alertId,'success',`✅ Transfer successful! Debited ${amount} ${currency} from #${fromUser.accountNumber} and credited to #${toUser.accountNumber}.`);
    toast(`💸 Transfer successful: ${amount} ${currency} from #${fromUser.accountNumber} → #${toUser.accountNumber}`,'success');
    return true;
  }catch(e){
    if(alertId) setAlert(alertId,'danger','Error: '+e.message);
    else toast('Transfer error: '+e.message,'danger');
    return false;
  }
}

/* ════════════ TRANSFER PAGE ════════════ */
let _tfFromUser=null,_tfToUser=null;

async function loadTransferPage(){
  _tfFromUser=null; _tfToUser=null;
  clearAlert('tfAlert');
  loadTransferHistory();
}
window.loadTransferPage=loadTransferPage;

async function lookupTransferAccount(side){
  const acc=side==='from'?v('tfFromAcc').trim():v('tfToAcc').trim();
  const prevId=side==='from'?'tfFromPreview':'tfToPreview';
  const prev=$(prevId); if(!prev) return;
  if(acc.length<1){prev.style.display='none';if(side==='from')_tfFromUser=null;else _tfToUser=null;return}
  try{
    const q=await getDocs(query(collection(db,'users'),where('accountNumber','==',acc)));
    if(q.empty){prev.style.display='none';if(side==='from')_tfFromUser=null;else _tfToUser=null;return}
    const u={id:q.docs[0].id,...q.docs[0].data()};
    if(side==='from'){_tfFromUser=u;
      $('tfFromName').textContent=u.name||u.displayName||'—';
      $('tfFromBal').textContent=`Balance: ${(u.balance||0).toFixed(2)} ${u.currency||''}`;
      $('tfFromMeta').textContent=`#${u.accountNumber} · ${u.email||'—'} · ${u.type||'Personal'}`;
    }else{_tfToUser=u;
      $('tfToName').textContent=u.name||u.displayName||'—';
      $('tfToBal').textContent=`Balance: ${(u.balance||0).toFixed(2)} ${u.currency||''}`;
      $('tfToMeta').textContent=`#${u.accountNumber} · ${u.email||'—'} · ${u.type||'Personal'}`;
    }
    prev.style.display='block';
  }catch(_){prev.style.display='none'}
}
window.lookupTransferAccount=lookupTransferAccount;

async function confirmTransfer(){
  clearAlert('tfAlert');
  if(!_tfFromUser){setAlert('tfAlert','danger','Search for the source account first.');return}
  if(!_tfToUser){setAlert('tfAlert','danger','Search for the destination account first.');return}
  if(_tfFromUser.id===_tfToUser.id){setAlert('tfAlert','danger','Cannot transfer from and to the same account.');return}
  const amount=parseFloat(v('tfAmount'));
  if(!amount||amount<=0){setAlert('tfAlert','danger','Enter a valid amount greater than zero.');return}
  if(amount>(_tfFromUser.balance||0)){setAlert('tfAlert','danger',`Insufficient balance. Current balance: ${(_tfFromUser.balance||0).toFixed(2)}`);return}
  const desc=v('tfDesc').trim()||'Admin Transfer';
  if(!confirm(`Confirm transfer of ${amount} ${_tfFromUser.currency||'USD'}\nFrom: #${_tfFromUser.accountNumber} (${_tfFromUser.name})\nTo: #${_tfToUser.accountNumber} (${_tfToUser.name})\nDescription: ${desc}`)) return;
  const btn=$('tfBtn'); btn.disabled=true; btn.textContent='Processing…';
  const ok=await executeTransfer(_tfFromUser,_tfToUser,amount,desc,'tfAlert');
  if(ok){
    $('tfFromAcc').value=''; $('tfToAcc').value=''; $('tfAmount').value=''; $('tfDesc').value='';
    $('tfFromPreview').style.display='none'; $('tfToPreview').style.display='none';
    _tfFromUser=null; _tfToUser=null;
    loadTransferHistory();
  }
  btn.disabled=false; btn.textContent='💸 Execute Transfer';
}
window.confirmTransfer=confirmTransfer;

async function loadTransferHistory(){
  const histEl=$('tfHistoryBody'); const statsEl=$('tfStatsBody');
  if(histEl) histEl.innerHTML='<div class="loading"><div class="spinner"></div>Loading…</div>';
  if(statsEl) statsEl.innerHTML='<div class="loading"><div class="spinner"></div>Loading…</div>';
  try{
    const snap=await getDocs(query(collection(db,'transactions'),where('type','==','admin_transfer'),orderBy('timestamp','desc'),limit(30)));
    if(histEl){
      if(snap.empty){histEl.innerHTML='<div class="empty" style="padding:30px"><div>💸</div><p>No transfers yet</p></div>';}
      else{
        histEl.innerHTML=snap.docs.map(d=>{const tx=d.data();return`
          <div class="transfer-history-item">
            <div class="th-icon">💎</div>
            <div class="th-info">
              <strong>${esc(tx.fromName||'—')} (#${esc(tx.fromAccount||'—')}) → ${esc(tx.toName||'—')} (#${esc(tx.toAccount||'—')})</strong>
              <span>${esc(tx.description||'Admin Transfer')} · by #${esc(tx._adminBy||'—')} · ${fmt(tx.timestamp)}</span>
            </div>
            <div style="text-align:right">
              <div class="th-amount">${esc(tx.amount)} ${esc(tx.currency||'')}</div>
              <div style="font-size:10px;color:var(--green)">${badge('success')}</div>
            </div>
          </div>`}).join('');
      }
    }
    if(statsEl&&!snap.empty){
      const total=snap.docs.reduce((s,d)=>s+(d.data().amount||0),0);
      statsEl.innerHTML=`
        ${dr('Total Recorded Transfers',snap.size.toLocaleString()+' operations')}
        ${dr('Total Amount Transferred',total.toFixed(2)+' (multi-currency)')}
        ${dr('Latest Transfer',snap.docs[0]?fmt(snap.docs[0].data().timestamp):'—')}`;
    }else if(statsEl){statsEl.innerHTML='<div style="padding:12px;font-size:12px;color:var(--text3)">No data yet</div>'}
  }catch(e){if(histEl) histEl.innerHTML=`<div style="padding:12px;color:var(--red);font-size:12px">Error: ${esc(e.message)}</div>`}
}
window.loadTransferHistory=loadTransferHistory;

/* ════════════ TRANSFER FROM USER MODAL ════════════ */
let _tfModalFromUser=null, _tfModalToUser=null;

function openTransferFromUser(){
  if(!S.selUser) return;
  _tfModalFromUser={...S.selUser,id:S.selUid};
  _tfModalToUser=null;
  $('tfModalFromName').textContent=S.selUser.name||S.selUser.displayName||'—';
  $('tfModalFromAcc').textContent='#'+(S.selUser.accountNumber||'—');
  $('tfModalFromBal').textContent=(S.selUser.balance||0).toFixed(2)+' '+(S.selUser.currency||'');
  $('tfModalToAcc').value=''; $('tfModalAmount').value=''; $('tfModalDesc').value='';
  $('tfModalToPreview').style.display='none';
  clearAlert('transferAlert');
  openModal('transferModal'); closeModal('userModal');
}
window.openTransferFromUser=openTransferFromUser;

async function lookupModalToAccount(){
  const acc=v('tfModalToAcc').trim(); if(acc.length<1){_tfModalToUser=null;$('tfModalToPreview').style.display='none';return}
  try{
    const q=await getDocs(query(collection(db,'users'),where('accountNumber','==',acc)));
    if(q.empty){_tfModalToUser=null;$('tfModalToPreview').style.display='none';return}
    _tfModalToUser={id:q.docs[0].id,...q.docs[0].data()};
    const u=_tfModalToUser;
    $('tfModalToPreview').style.display='block';
    $('tfModalToName').textContent=u.name||u.displayName||'—';
    $('tfModalToBal').textContent=`Balance: ${(u.balance||0).toFixed(2)} ${u.currency||''}`;
    $('tfModalToMeta').textContent=`#${u.accountNumber} · ${u.email||'—'} · ${u.type||'Personal'}`;
  }catch(_){}
}
window.lookupModalToAccount=lookupModalToAccount;

async function confirmModalTransfer(){
  clearAlert('transferAlert');
  if(!_tfModalFromUser){setAlert('transferAlert','danger','Source account not selected.');return}
  if(!_tfModalToUser){setAlert('transferAlert','danger','Search for the destination account.');return}
  if(_tfModalFromUser.id===_tfModalToUser.id){setAlert('transferAlert','danger','Cannot transfer to the same account.');return}
  const amount=parseFloat(v('tfModalAmount'));
  if(!amount||amount<=0){setAlert('transferAlert','danger','Enter a valid amount.');return}
  if(amount>(_tfModalFromUser.balance||0)){setAlert('transferAlert','danger','Insufficient balance.');return}
  const btn=$('tfModalBtn'); btn.disabled=true; btn.textContent='Processing…';
  const desc=v('tfModalDesc').trim()||'Admin Transfer';
  const ok=await executeTransfer(_tfModalFromUser,_tfModalToUser,amount,desc,'transferAlert');
  if(ok){
    S.selUser.balance=_tfModalFromUser.balance;
    setTimeout(()=>closeModal('transferModal'),2000);
  }
  btn.disabled=false; btn.textContent='💸 Execute Transfer';
}
window.confirmModalTransfer=confirmModalTransfer;

/* ════════════ EDIT USER ════════════ */
function openEditUser(){
  const u=S.selUser; if(!u||!S.selUid){toast('No user selected','danger');return}
  $('editUserInfo').textContent=`${u.name||u.displayName||'—'} · Account #${u.accountNumber||'—'}`;
  $('editName').value=u.name||u.displayName||'';
  $('editCurrency').value=u.currency||'USD';
  $('editType').value=u.type||'';
  $('editPhone').value=u.phone||u.phoneNumber||'';
  $('editCountry').value=u.country||'';
  clearAlert('editAlert');
  openModal('editUserModal'); closeModal('userModal');
}
window.openEditUser=openEditUser;

async function saveEditUser(){
  const name=v('editName').trim(),currency=v('editCurrency'),type=v('editType');
  const phone=v('editPhone').trim(), country=v('editCountry').trim();
  clearAlert('editAlert');
  if(!name){setAlert('editAlert','danger','Name is required.');return}
  if(!S.selUid){setAlert('editAlert','danger','No user selected.');return}
  try{
    const upd={name,currency,type:type||null,phone:phone||null,country:country||null,updatedAt:nowTs(),updatedBy:S.acc};
    await updateDoc(doc(db,'users',S.selUid),upd);
    Object.assign(S.selUser,upd);
    const idx=S.users.findIndex(x=>x.id===S.selUid);
    if(idx!==-1) Object.assign(S.users[idx],upd);
    toast('User updated','success');
    closeModal('editUserModal'); renderUsers(S.users);
  }catch(e){setAlert('editAlert','danger','Error: '+e.message)}
}
window.saveEditUser=saveEditUser;

/* ════════════ VERIFY USER ════════════ */
async function verifyUser(){
  if(!S.selUid) return;
  if(!confirm(`Verify account "${S.selUser?.name||S.selUid}"?`)) return;
  try{
    await updateDoc(doc(db,'users',S.selUid),{IsV:true,verifiedAt:nowTs(),verifiedBy:S.acc});
    S.selUser.IsV=true;
    const idx=S.users.findIndex(x=>x.id===S.selUid); if(idx!==-1) S.users[idx].IsV=true;
    toast('Account verified ✓','success');
    closeModal('userModal'); renderUsers(S.users);
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.verifyUser=verifyUser;

/* ════════════ FREEZE / UNFREEZE ════════════ */
function toggleFreezeUser(){
  if(!S.selUser) return;
  const u=S.selUser;
  if(isRestricted(u)){
    if(!confirm(`Reactivate account "${u.name}"?`)) return;
    setAccountStatus('active','');
    return;
  }
  $('freezeUserName').textContent=u.name||u.displayName||'—';
  $('freezeUserAcc').textContent='#'+(u.accountNumber||'—');
  $('freezeReason').value='';
  $('freezeStatus').value='suspended';
  clearAlert('freezeAlert');
  openModal('freezeModal'); closeModal('userModal');
}
window.toggleFreezeUser=toggleFreezeUser;

async function confirmFreezeUser(){
  const status=v('freezeStatus')==='banned'?'banned':'suspended';
  const message=v('freezeReason').trim();
  clearAlert('freezeAlert');
  const btn=$('freezeConfirmBtn'); btn.disabled=true; btn.textContent='Saving…';
  try{
    await setAccountStatus(status,message);
    closeModal('freezeModal');
  }catch(e){setAlert('freezeAlert','danger','Error: '+e.message)}
  finally{btn.disabled=false;btn.textContent='Apply'}
}
window.confirmFreezeUser=confirmFreezeUser;

/* Takes effect immediately: the app watches the member document and signs the user out. */
async function setAccountStatus(status,message){
  const batch=writeBatch(db);
  const patch={accountStatus:status,accountStatusMessage:message,statusChangedAt:nowTs(),statusChangedBy:S.acc};
  batch.update(doc(db,'users',S.selUid),patch);
  const nRef=doc(collection(db,'users',S.selUid,'notifications'));
  const titles={active:'Account Reactivated',suspended:'Account Suspended',banned:'Account Banned'};
  batch.set(nRef,{id:nRef.id,title:titles[status],message:message||(status==='active'?'Your account is active again.':'Please contact support.'),type:'account',timestamp:nowTs(),read:false});
  await batch.commit();
  Object.assign(S.selUser,patch);
  const idx=S.users.findIndex(x=>x.id===S.selUid); if(idx!==-1) Object.assign(S.users[idx],patch);
  toast(`Account ${status==='active'?'reactivated':status} · #${S.selUser.accountNumber||'—'}`,'success');
  closeModal('userModal'); renderUsers(S.users);
}

/* ════════════ CHANGE ACCOUNT # ════════════ */
function openChangeAccNum(){
  if(!S.selUid||!S.selUser) return;
  $('changeAccCurrent').textContent=String(S.selUser.accountNumber||'—');
  $('changeAccNew').value='';
  $('changeAccReason').value='';
  clearAlert('changeAccAlert');
  openModal('changeAccModal'); closeModal('userModal');
}
window.openChangeAccNum=openChangeAccNum;

async function confirmChangeAccNum(){
  const newAcc=v('changeAccNew').trim();
  const reason=v('changeAccReason').trim();
  clearAlert('changeAccAlert');
  if(!newAcc){setAlert('changeAccAlert','danger','Enter a new account number.');return}
  if(RESERVED_ACC.includes(newAcc)){setAlert('changeAccAlert','danger','That number is reserved.');return}
  try{
    const existing=await getDocs(query(collection(db,'users'),where('accountNumber','==',newAcc)));
    if(!existing.empty){setAlert('changeAccAlert','danger','That account number is already in use.');return}
    const oldAccNo=String(S.selUser.accountNumber||'');
    const lb=writeBatch(db);
    lb.update(doc(db,'users',S.selUid),{
      accountNumber:newAcc,previousAccountNumber:S.selUser.accountNumber||'—',
      accountChangedAt:nowTs(),accountChangedBy:S.acc,accountChangeReason:reason||null,
    });
    if(S.selUser.email) lb.set(doc(db,'account_lookup',newAcc),{uid:S.selUid,email:S.selUser.email});
    if(oldAccNo&&oldAccNo!==newAcc) lb.delete(doc(db,'account_lookup',oldAccNo));
    await lb.commit();
    S.selUser.accountNumber=newAcc;
    const idx=S.users.findIndex(x=>x.id===S.selUid);
    if(idx!==-1){S.users[idx].accountNumber=newAcc;}
    toast('Account number updated to #'+newAcc,'success');
    closeModal('changeAccModal'); renderUsers(S.users);
  }catch(e){setAlert('changeAccAlert','danger','Error: '+e.message)}
}
window.confirmChangeAccNum=confirmChangeAccNum;

/* ════════════ TRANSACTIONS ════════════ */
async function loadTransactions(){
  $('txBody').innerHTML=loadingRow(8);
  try{
    const snap=await getDocs(query(collection(db,'transactions'),orderBy('timestamp','desc'),limit(500)));
    S.tx=snap.docs.map(d=>({id:d.id,...d.data()}));
    $('txCountLabel').textContent=`${S.tx.length} recent transactions`;
    renderTx(S.tx);
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadTransactions=loadTransactions;

function renderTx(list){
  const tbody=$('txBody');
  if(!list.length){tbody.innerHTML=emptyRow(8,'💸','No transactions');return}
  tbody.innerHTML=list.map(tx=>
    `<tr><td class="mono" style="font-size:10px">${esc(sid(tx.id))}</td>
    <td>${esc(tx.serviceType||tx.type||'—')}</td>
    <td class="mono">${esc(tx.fromAccount||tx.from?.slice?.(0,8)||'—')}</td>
    <td class="mono">${esc(tx.toAccount||tx.to?.slice?.(0,8)||'—')}</td>
    <td class="mono"><strong>${esc(tx.amount??'—')}</strong> ${esc(tx.currency||'')}</td>
    <td>${badge(tx.status)}</td>
    <td>${fmt(tx.timestamp)}</td>
    <td><button class="btn btn-xs btn-ghost" onclick="viewTx('${jsq(tx.id)}')">View</button></td></tr>`
  ).join('');
}

function filterTx(){
  const q=v('txSearch').toLowerCase(),t=v('txType'),s=v('txStatus');
  renderTx(S.tx.filter(tx=>{
    const txt=((tx.fromAccount||'')+(tx.toAccount||'')+(tx.id||'')+(tx.senderName||'')+(tx.recipientName||'')).toLowerCase();
    if(q&&!txt.includes(q)) return false;
    if(t){
      const types=[tx.type,tx.serviceType,tx.serviceName].map(x=>(x||'').toLowerCase());
      if(!types.some(x=>x.includes(t.toLowerCase()))) return false;
    }
    if(s&&tx.status!==s) return false;
    return true;
  }));
}
window.filterTx=filterTx;

async function viewTx(txId){
  try{
    const snap=await getDoc(doc(db,'transactions',txId));
    if(!snap.exists()){toast('Transaction not found','danger');return}
    const tx={id:snap.id,...snap.data()};
    const txHdr=document.querySelector('#txModal .modal-hdr h2'); if(txHdr) txHdr.textContent='Transaction Details';
    $('txModalBody').innerHTML=Object.entries(tx).map(([k,v2])=>{
      if(k==='id'||k==='_adminUid') return '';
      let display;
      if(v2&&typeof v2==='object'&&v2.seconds) display=esc(fmt(v2));
      else if(typeof v2==='number'&&k==='timestamp') display=esc(fmt(v2));
      else if(typeof v2==='object') display=`<span class="mono" style="font-size:10px">${esc(JSON.stringify(v2))}</span>`;
      else display=esc(String(v2??'—'));
      return dgr(k,display);
    }).join('');
    openModal('txModal');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.viewTx=viewTx;

/* ════════════ TOP-UP ════════════ */
async function loadTopup(){
  $('topupBody').innerHTML=loadingRow(9);
  try{
    const q=await getDocs(query(collection(db,'topup_requests'),where('status','==',S.topupTab),orderBy('timestamp','desc')));
    const rows=q.docs;
    const tbody=$('topupBody');
    if(!rows.length){tbody.innerHTML=emptyRow(9,'⬆️','No requests');return}
    tbody.innerHTML=rows.map(d=>{const r=d.data();return`<tr>
      <td class="mono"><strong>${esc(r.accountNumber||r.userAccount||'—')}</strong></td>
      <td>${esc(r.userName||r.name||'—')}</td>
      <td class="mono"><strong>${esc(r.amount)}</strong></td>
      <td>${esc(r.currency||'—')}</td>
      <td>${esc(r.method||r.paymentMethod||'—')}</td>
      <td class="mono" style="font-size:10px">${esc(r.transactionId||r.txId||'—')}</td>
      <td>${fmt(r.timestamp||r.createdAt)}</td>
      <td>${badge(r.status)}</td>
      <td>${S.topupTab==='pending'?`
        <button class="btn btn-xs btn-success" onclick="approveTopup('${jsq(d.id)}','${jsq(r.userId)}',${Number(r.amount)||0},'${jsq(r.currency||'USD')}','${jsq(r.accountNumber||'')}')">✓</button>
        <button class="btn btn-xs btn-danger" onclick="rejectDoc('topup_requests','${jsq(d.id)}','topup')">✗</button>`:'—'
      }</td></tr>`;}).join('');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadTopup=loadTopup;

async function approveTopup(id,userId,amount,currency,accNum){
  if(!confirm(`Approve top-up of ${amount} ${currency}?`)) return;
  try{
    const reqSnap=await getDoc(doc(db,'topup_requests',id));
    if(!reqSnap.exists()||reqSnap.data().status!=='pending'){toast('Request is no longer pending','danger');loadTopup();return}
    const batch=writeBatch(db);
    batch.update(doc(db,'topup_requests',id),{status:'approved',approvedAt:nowTs(),approvedBy:S.acc});
    // Get current balance and increment
    const userSnap=await getDoc(doc(db,'users',userId));
    const curBal=userSnap.data()?.balance||0;
    const newBal=parseFloat((curBal+amount).toFixed(10));
    batch.update(doc(db,'users',userId),{balance:newBal});
    const txRef=doc(collection(db,'transactions'));
    batch.set(txRef,{
      id:txRef.id,app:APP_ID,type:'topup',serviceType:'Top-Up',serviceName:'Top-Up Approved',
      to:userId,toAccount:String(accNum||''),amount,currency,
      status:'success',timestamp:nowTs(),
      description:'Top-up approved by admin',
      _adminBy:S.acc,
    });
    // Also write to user sub-transactions
    const subRef=doc(db,'users',userId,'transactions',txRef.id);
    batch.set(subRef,{
      id:txRef.id,app:APP_ID,type:'topup',serviceType:'Top-Up',serviceName:'Top-Up Approved',
      to:userId,toAccount:String(accNum||''),amount,currency,
      status:'success',timestamp:nowTs(),
      description:'Top-up approved',read:false,isIncoming:true,visibleToUser:true,
      _adminBy:S.acc,
    });
    // Notification to user
    const nRef=doc(collection(db,'users',userId,'notifications'));
    batch.set(nRef,{id:nRef.id,title:'Top-Up Approved',message:`Your top-up of ${amount} ${currency} has been approved.`,type:'topup',timestamp:nowTs(),read:false});
    await batch.commit();
    toast(`Top-up approved: +${amount} ${currency}`,'success');
    loadTopup(); loadBadges();
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.approveTopup=approveTopup;

async function rejectDoc(col,id,page){
  const reason=prompt('Rejection reason (required):');
  if(reason===null) return;
  if(!reason.trim()){toast('Rejection reason is required','danger');return}
  try{
    const upd={status:'rejected',rejectedAt:nowTs(),rejectedBy:S.acc,rejectionReason:reason.trim()};
    // For KYC also update the user's IsV flag to false
    if(col==='kyc_requests'){
      const kSnap=await getDoc(doc(db,col,id));
      if(kSnap.exists()&&kSnap.data().userId){
        await updateDoc(doc(db,'users',kSnap.data().userId),{IsV:false,kycRejectedAt:nowTs()});
      }
    }
    if(col==='account_number_requests'){
      const rs=await getDoc(doc(db,col,id));
      const r=rs.exists()?rs.data():null;
      if(r&&r.userId&&Number(r.feeAmount)>0&&r.refunded!==true){
        const uRef=doc(db,'users',r.userId); const us=await getDoc(uRef);
        const rb=writeBatch(db);
        rb.update(doc(db,col,id),{...upd,refunded:true,refundedAt:nowTs()});
        if(us.exists()&&(us.data().currency||'USD')===(r.feeCurrency||us.data().currency||'USD')){
          rb.update(uRef,{balance:increment(Number(r.feeAmount))});
          const rtx=doc(collection(db,'transactions'));
          const txd={id:rtx.id,app:APP_ID,type:'refund',serviceType:'Refund',serviceName:'Account number request refund',
            amount:Number(r.feeAmount),currency:r.feeCurrency||us.data().currency||'USD',to:r.userId,toAccount:String(us.data().accountNumber||''),
            toName:us.data().name||'',from:null,fromAccount:'SonPay',fromName:'SonPay',status:'success',
            description:'Refund: account number change request rejected',timestamp:Date.now(),isIncoming:true,visibleToUser:true};
          rb.set(rtx,txd); rb.set(doc(db,'users',r.userId,'transactions',rtx.id),{...txd,read:false});
          const nRef=doc(collection(db,'users',r.userId,'notifications'));
          rb.set(nRef,{id:nRef.id,title:'Account Number Request Rejected',message:`Your request was rejected and the fee was refunded. Reason: ${reason.trim()}`,type:'account',timestamp:Date.now(),read:false});
        }
        await rb.commit();
        toast('Rejected — fee refunded','success');
        ({topup:loadTopup,loans:loadLoans,kyc:loadKyc,accreq:loadAccReqs})[page]?.();
        return;
      }
    }
    await updateDoc(doc(db,col,id),upd);
    toast('Rejected — reason recorded','success');
    ({topup:loadTopup,loans:loadLoans,kyc:loadKyc,accreq:loadAccReqs})[page]?.();
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.rejectDoc=rejectDoc;

function switchTopupTab(tab,btn){S.topupTab=tab;$$('.topupTabBtn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');loadTopup()}
window.switchTopupTab=switchTopupTab;

/* ════════════ LOANS ════════════ */
async function loadLoans(){
  $('loansBody').innerHTML=loadingRow(9);
  try{
    const q=await getDocs(query(collection(db,'loans'),where('status','==',S.loansTab),orderBy('timestamp','desc')));
    const rows=q.docs;
    const tbody=$('loansBody');
    if(!rows.length){tbody.innerHTML=emptyRow(9,'🏦','No requests');return}
    tbody.innerHTML=rows.map(d=>{const r=d.data();return`<tr>
      <td class="mono"><strong>${esc(r.accountNumber||r.userAccount||'—')}</strong></td>
      <td>${esc(r.userName||r.name||'—')}</td>
      <td class="mono"><strong>${esc(r.amount||r.loanAmount||'—')}</strong></td>
      <td>${esc(r.currency||'—')}</td>
      <td>${esc(r.loanType||r.type||'—')}</td>
      <td style="max-width:140px">${r.supporting_file?`<span style='font-size:11px;color:var(--cyan)'>📎 ${esc(r.supporting_file)}</span>`:'<span style="color:var(--text3)">—</span>'}</td>
      <td>${fmt(r.timestamp||r.createdAt)}</td>
      <td>${badge(r.status)}</td>
      <td>${S.loansTab==='pending'?`
        <button class="btn btn-xs btn-success" onclick="approveLoan('${jsq(d.id)}','${jsq(r.userId)}',${Number(r.amount||r.loanAmount)||0},'${jsq(r.currency||'USD')}','${jsq(r.accountNumber||'')}')">✓</button>
        <button class="btn btn-xs btn-danger" onclick="rejectDoc('loans','${jsq(d.id)}','loans')">✗</button>`:'—'
      }</td></tr>`;}).join('');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadLoans=loadLoans;

async function approveLoan(id,userId,amount,currency,accNum){
  if(!confirm(`Approve loan of ${amount} ${currency}?`)) return;
  try{
    const reqSnap=await getDoc(doc(db,'loans',id));
    if(!reqSnap.exists()||reqSnap.data().status!=='pending'){toast('Request is no longer pending','danger');loadLoans();return}
    const batch=writeBatch(db);
    batch.update(doc(db,'loans',id),{status:'approved',approvedAt:nowTs(),approvedBy:S.acc});
    const loanUserSnap=await getDoc(doc(db,'users',userId));
    const loanCurBal=loanUserSnap.data()?.balance||0;
    const loanNewBal=parseFloat((loanCurBal+amount).toFixed(10));
    batch.update(doc(db,'users',userId),{balance:loanNewBal});
    const txRef=doc(collection(db,'transactions'));
    batch.set(txRef,{
      id:txRef.id,app:APP_ID,type:'loan',serviceType:'Loan',serviceName:'Loan Approved',
      to:userId,toAccount:String(accNum||''),amount,currency,
      status:'success',timestamp:nowTs(),
      description:'Loan approved by admin',
      _adminBy:S.acc,
    });
    const loanSubRef=doc(db,'users',userId,'transactions',txRef.id);
    batch.set(loanSubRef,{
      id:txRef.id,app:APP_ID,type:'loan',serviceType:'Loan',serviceName:'Loan Approved',
      to:userId,toAccount:String(accNum||''),amount,currency,
      status:'success',timestamp:nowTs(),
      description:'Loan approved',read:false,isIncoming:true,visibleToUser:true,
      _adminBy:S.acc,
    });
    const loanNRef=doc(collection(db,'users',userId,'notifications'));
    batch.set(loanNRef,{id:loanNRef.id,title:'Loan Approved',message:`Your loan of ${amount} ${currency} has been approved.`,type:'loan',timestamp:nowTs(),read:false});
    await batch.commit();
    toast(`Loan approved: +${amount} ${currency}`,'success');
    loadLoans(); loadBadges();
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.approveLoan=approveLoan;
function switchLoansTab(tab,btn){S.loansTab=tab;$$('.loansTabBtn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');loadLoans()}
window.switchLoansTab=switchLoansTab;

/* ════════════ KYC ════════════ */
async function loadKyc(){
  $('kycBody').innerHTML=loadingRow(8);
  try{
    const q=await getDocs(query(collection(db,'kyc_requests'),where('status','==',S.kycTab)));
    const rows=q.docs;
    const tbody=$('kycBody');
    if(!rows.length){tbody.innerHTML=emptyRow(8,'🪪','No KYC requests');return}
    tbody.innerHTML=rows.map(d=>{const k=d.data();return`<tr>
      <td class="mono"><strong>${esc(k.accountNumber||k.userAccount||'—')}</strong></td>
      <td>${esc(k.name||k.fullName||'—')}</td>
      <td style="font-size:11px">${esc(k.email||'—')}</td>
      <td>${esc(k.idType||k.documentType||'—')}</td>
      <td class="mono">${esc(k.idNumber||'—')}</td>
      <td>${fmt(k.timestamp||k.submittedAt)}</td>
      <td>${badge(k.status)}</td>
      <td>${S.kycTab==='pending'?`
        <button class="btn btn-xs btn-success" onclick="approveKyc('${jsq(d.id)}','${jsq(k.userId)}')">✓ Verify</button>
        <button class="btn btn-xs btn-danger" onclick="rejectDoc('kyc_requests','${jsq(d.id)}','kyc')">✗ Reject</button>`:'—'
      }</td></tr>`;}).join('');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadKyc=loadKyc;

async function approveKyc(id,userId){
  if(!confirm('Approve KYC and verify this account?')) return;
  try{
    const batch=writeBatch(db);
    batch.update(doc(db,'kyc_requests',id),{status:'approved',approvedAt:nowTs(),approvedBy:S.acc});
    batch.update(doc(db,'users',userId),{IsV:true,verifiedAt:nowTs(),verifiedBy:S.acc});
    const kycNRef=doc(collection(db,'users',userId,'notifications'));
    batch.set(kycNRef,{id:kycNRef.id,title:'KYC Approved ✓',message:'Your identity has been verified. Your account is now fully verified.',type:'kyc',timestamp:nowTs(),read:false});
    await batch.commit();
    toast('KYC approved & account verified ✓','success');
    loadKyc(); loadBadges();
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.approveKyc=approveKyc;
function switchKycTab(tab,btn){S.kycTab=tab;$$('.kycTabBtn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');loadKyc()}
window.switchKycTab=switchKycTab;

/* ════════════ ACCOUNT # CHANGE REQUESTS ════════════ */
async function loadAccReqs(){
  $('accReqBody').innerHTML=loadingRow(8);
  try{
    const q=await getDocs(query(collection(db,'account_number_requests'),orderBy('timestamp','desc'),limit(100)));
    const rows=q.docs;
    const tbody=$('accReqBody');
    if(!rows.length){tbody.innerHTML=emptyRow(8,'🔢','No requests');return}
    tbody.innerHTML=rows.map(d=>{const r=d.data();return`<tr>
      <td>${esc(r.userName||'—')} <span class="mono" style="font-size:10px">#${esc(r.currentAccount||'—')}</span></td>
      <td class="mono">${esc(r.currentAccount||'—')}</td>
      <td class="mono"><strong>${esc(r.requestedAccount||'—')}</strong></td>
      <td class="mono">${esc(r.feeAmount??'—')} ${esc(r.feeCurrency||'')}</td>
      <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.reason||'—')}</td>
      <td>${fmt(r.timestamp||r.createdAt)}</td>
      <td>${badge(r.status)}</td>
      <td>${r.status==='pending'?`
        <button class="btn btn-xs btn-success" onclick="approveAccReq('${jsq(d.id)}','${jsq(r.userId)}','${jsq(r.requestedAccount)}')">✓</button>
        <button class="btn btn-xs btn-danger" onclick="rejectDoc('account_number_requests','${jsq(d.id)}','accreq')">✗</button>`:'—'
      }</td></tr>`;}).join('');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadAccReqs=loadAccReqs;

async function approveAccReq(id,userId,newAcc){
  if(!confirm(`Approve account number change to #${newAcc}?`)) return;
  try{
    const snap=await getDoc(doc(db,'users',userId));
    const oldAcc=snap.data()?.accountNumber;
    const userEmail=snap.data()?.email||'';
    const batch=writeBatch(db);
    if(userEmail) batch.set(doc(db,'account_lookup',newAcc),{uid:userId,email:userEmail});
    if(oldAcc&&String(oldAcc)!==String(newAcc)) batch.delete(doc(db,'account_lookup',String(oldAcc)));
    batch.update(doc(db,'account_number_requests',id),{status:'approved',approvedAt:nowTs(),approvedBy:S.acc});
    batch.update(doc(db,'users',userId),{
      accountNumber:newAcc,previousAccountNumber:oldAcc,
      accountChangedAt:nowTs(),accountChangedBy:S.acc,
    });
    const accNRef=doc(collection(db,'users',userId,'notifications'));
    batch.set(accNRef,{id:accNRef.id,title:'Account Number Changed',message:`Your account number has been changed to #${newAcc}.`,type:'account',timestamp:nowTs(),read:false});
    await batch.commit();
    toast('Account number changed to #'+newAcc,'success');
    loadAccReqs(); loadBadges();
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.approveAccReq=approveAccReq;

/* ════════════ SPLIT PAYMENTS ════════════ */
async function loadSplitPayments(){
  $('splitBody').innerHTML=loadingRow(10);
  try{
    const filter=v('splitFilter');
    let q;
    if(filter) q=await getDocs(query(collection(db,'splitRequests'),where('status','==',filter),orderBy('createdAt','desc'),limit(100)));
    else q=await getDocs(query(collection(db,'splitRequests'),orderBy('createdAt','desc'),limit(100)));
    const rows=q.docs;
    const tbody=$('splitBody');
    if(!rows.length){tbody.innerHTML=emptyRow(10,'✂️','No split payments');return}
    tbody.innerHTML=rows.map(d=>{
      const s=d.data();
      const paid=(s.paidBy||[]).length; const total=(s.participants||[]).length+1;
      return`<tr>
        <td class="mono" style="font-size:10px">${esc(sid(d.id))}</td>
        <td>${esc(s.initiatorName||'—')}<br><span class="mono" style="font-size:10px">#${esc(s.initiatorAccount||'—')}</span></td>
        <td>${esc(s.recipientName||'—')}<br><span class="mono" style="font-size:10px">#${esc(s.recipientAccount||'—')}</span></td>
        <td class="mono"><strong>${esc(s.totalAmount||'—')}</strong> ${esc(s.currency||'')}</td>
        <td class="mono">${esc(s.perPersonAmount||'—')} ${esc(s.currency||'')}</td>
        <td>${(s.participants||[]).length+1} people</td>
        <td>
          <div class="split-progress"><div class="split-progress-bar" style="width:${total>0?Math.round(paid/total*100):0}%"></div></div>
          <span style="font-size:10px;color:var(--text3)">${paid}/${esc(total)} paid</span>
        </td>
        <td>${badge(s.status)}</td>
        <td>${fmt(s.createdAt)}</td>
        <td><button class="btn btn-xs btn-ghost" onclick="viewSplit('${jsq(d.id)}')">View</button></td>
      </tr>`;
    }).join('');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadSplitPayments=loadSplitPayments;

async function viewSplit(id){
  try{
    const snap=await getDoc(doc(db,'splitRequests',id));
    if(!snap.exists()){toast('Not found','danger');return}
    const s={id:snap.id,...snap.data()};
    const paid=(s.paidBy||[]).length; const total=(s.participants||[]).length+1;
    $('splitModalBody').innerHTML=`
      ${dr('ID',`<span class="mono">${esc(s.id)}</span>`)}
      ${dr('Status',badge(s.status))}
      ${dr('Initiator',`${esc(s.initiatorName||'—')} · #${esc(s.initiatorAccount||'—')}`)}
      ${dr('Recipient',`${esc(s.recipientName||'—')} · #${esc(s.recipientAccount||'—')}`)}
      ${dr('Total Amount',`<strong>${esc(s.totalAmount||'—')} ${esc(s.currency||'')}</strong>`)}
      ${dr('Per Person',`${esc(s.perPersonAmount||'—')} ${esc(s.currency||'')}`)}
      ${dr('Participants',`<span style="font-size:12px">${esc((s.participantNames||[]).join(', ')||'—')}</span>`)}
      ${dr('Payment Progress',`${paid}/${esc(total)} paid`)}
      ${dr('Paid By UIDs',`<span class="mono" style="font-size:10px;word-break:break-all">${esc((s.paidBy||[]).join(', ')||'—')}</span>`)}
      ${dr('Created',fmt(s.createdAt))}
      ${s.completedAt?dr('Completed',fmt(s.completedAt)):''}
      ${s.canceledAt?dr('Canceled',fmt(s.canceledAt)):''}
    `;
    openModal('splitModal');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.viewSplit=viewSplit;

/* ════════════ PAYMENT REQUESTS ════════════ */
async function loadPaymentRequests(){
  $('payReqBody').innerHTML=loadingRow(8);
  try{
    const filter=v('payReqFilter');
    let q;
    if(filter) q=await getDocs(query(collection(db,'payment_requests'),where('status','==',filter),orderBy('createdAt','desc'),limit(100)));
    else q=await getDocs(query(collection(db,'payment_requests'),orderBy('createdAt','desc'),limit(100)));
    const rows=q.docs;
    const tbody=$('payReqBody');
    if(!rows.length){tbody.innerHTML=emptyRow(8,'🔔','No payment requests');return}
    tbody.innerHTML=rows.map(d=>{
      const r=d.data();
      return`<tr>
        <td class="mono" style="font-size:10px">${esc(sid(d.id))}</td>
        <td>${esc(r.requesterName||'—')}<br><span class="mono" style="font-size:10px">#${esc(r.requesterAccount||'—')}</span></td>
        <td>${esc(r.targetName||'—')}<br><span class="mono" style="font-size:10px">#${esc(r.targetAccount||'—')}</span></td>
        <td class="mono"><strong>${esc(r.amount||'—')}</strong> ${esc(r.currency||'')}</td>
        <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.note||r.description||'—')}</td>
        <td>${badge(r.status)}</td>
        <td>${fmt(r.createdAt)}</td>
        <td><button class="btn btn-xs btn-ghost" onclick="viewPayReq('${jsq(d.id)}')">View</button></td>
      </tr>`;
    }).join('');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadPaymentRequests=loadPaymentRequests;

async function viewPayReq(id){
  try{
    const snap=await getDoc(doc(db,'payment_requests',id));
    if(!snap.exists()){toast('Not found','danger');return}
    const r={id:snap.id,...snap.data()};
    $('payReqModalBody').innerHTML=`
      ${dr('ID',`<span class="mono">${esc(r.id)}</span>`)}
      ${dr('Status',badge(r.status))}
      ${dr('From',`${esc(r.requesterName||'—')} · #${esc(r.requesterAccount||'—')}`)}
      ${dr('To',`${esc(r.targetName||'—')} · #${esc(r.targetAccount||'—')}`)}
      ${dr('Amount',`<strong>${esc(r.amount||'—')} ${esc(r.currency||'')}</strong>`)}
      ${dr('Note',esc(r.note||r.description||'—'))}
      ${dr('Created',fmt(r.createdAt))}
      ${r.paidAt?dr('Paid At',fmt(r.paidAt)):''}
    `;
    openModal('payReqModal');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.viewPayReq=viewPayReq;

/* ════════════ E-SERVICES ════════════ */
let _spcardAll = [];

async function loadEServices(){
  if(S.eTab==='spcard'){ await loadSPCards(); return; }
  $('spcardsView').style.display='none';
  $('eservNormal').style.display='';
  $('eservBody').innerHTML=loadingRow(7);
  try{
    const colMap={bill:'invoices',gift:'gift_cards',telcom:'telecom_services',donation:'campaigns',loan:'loans'};
    const col=colMap[S.eTab]||'invoices';
    const tsv=v=>v&&v.toMillis?v.toMillis():(Number(v)||0);
    const q=await getDocs(query(collection(db,col),limit(300)));
    const rows=q.docs.sort((a,b)=>tsv(b.data().timestamp||b.data().createdAt)-tsv(a.data().timestamp||a.data().createdAt)).slice(0,100);
    const tbody=$('eservBody');
    if(!rows.length){tbody.innerHTML=emptyRow(7,'🛎️','No records');return}
    tbody.innerHTML=rows.map(d=>{const r=d.data();return`<tr>
      <td class="mono">${esc(r.accountNumber||r.userAccount||r.fromAccountNumber||'—')}</td>
      <td>${esc(r.serviceType||r.serviceName||r.loanType||r.type||r.title||'—')}</td>
      <td class="mono"><strong>${esc(r.amount||r.target_amount||'—')}</strong></td>
      <td>${esc(r.currency||'—')}</td>
      <td style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.description||r.details||r.reason||r.invoice_number||r.org_name||'—')}</td>
      <td>${badge(r.status)}</td>
      <td>${fmt(r.timestamp||r.createdAt||r.created_at)}</td></tr>`;}).join('');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.loadEServices=loadEServices;

async function loadSPCards(){
  $('spcardsView').style.display='';
  $('eservNormal').style.display='none';
  $('spcardBody').innerHTML=loadingRow(12);
  try{
    const q=await getDocs(query(collection(db,'SPCards'),orderBy('createdAt','desc'),limit(200)));
    _spcardAll=q.docs.map(d=>({id:d.id,...d.data()}));
    renderSPCards(_spcardAll);
  }catch(e){
    $('spcardBody').innerHTML=emptyRow(12,'🃏','Error: '+e.message);
    toast('SPCards error: '+e.message,'danger');
  }
}
window.loadSPCards=loadSPCards;

function renderSPCards(list){
  const tbody=$('spcardBody');
  if(!list.length){tbody.innerHTML=emptyRow(12,'🃏','No SPCards found');return}
  tbody.innerHTML=list.map(c=>{
    const redeemed=(c.redeemedBy||[]).length;
    const total=c.totalShares||1;
    const remaining=c.remainingShares??total;
    const pct=Math.round(redeemed/total*100);
    const isActive=c.isActive!==false&&remaining>0;
    return`<tr>
      <td><strong class="mono" style="letter-spacing:1px;color:var(--cyan)">${esc(c.id)}</strong></td>
      <td class="mono" style="font-size:10px">${esc(c.owner?.slice?.(0,14)||'—')}…</td>
      <td class="mono"><strong>${(c.totalAmount||0).toFixed(2)}</strong></td>
      <td class="mono">${(c.perShareAmount||0).toFixed(2)}</td>
      <td class="mono">${esc(total)}</td>
      <td class="mono">${esc(remaining)}</td>
      <td>
        <div style="display:flex;align-items:center;gap:6px">
          <div style="background:var(--surf3);border-radius:4px;height:5px;width:60px;flex-shrink:0">
            <div style="background:var(--green);height:5px;border-radius:4px;width:${pct}%"></div>
          </div>
          <span style="font-size:10px;color:var(--text3)">${redeemed}/${esc(total)}</span>
        </div>
      </td>
      <td>${esc(c.currency||'—')}</td>
      <td style="max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px">${esc(c.note||'—')}</td>
      <td>${isActive?'<span class="badge badge-success">Active</span>':'<span class="badge badge-muted">Redeemed</span>'}</td>
      <td>${fmt(c.createdAt)}</td>
      <td><button class="btn btn-xs btn-ghost" onclick="viewSPCard('${jsq(c.id)}')">View</button></td>
    </tr>`;
  }).join('');
}

function filterSPCards(){
  const q=v('spcardSearch').toLowerCase();
  const s=v('spcardStatus');
  renderSPCards(_spcardAll.filter(c=>{
    const txt=((c.id||'')+(c.owner||'')).toLowerCase();
    if(q&&!txt.includes(q)) return false;
    if(s==='active'   && !(c.isActive!==false&&(c.remainingShares??1)>0)) return false;
    if(s==='inactive' && (c.isActive!==false&&(c.remainingShares??1)>0)) return false;
    return true;
  }));
}
window.filterSPCards=filterSPCards;

async function viewSPCard(id){
  try{
    const snap=await getDoc(doc(db,'SPCards',id));
    if(!snap.exists()){toast('Card not found','danger');return}
    const c={id:snap.id,...snap.data()};
    const redeemed=(c.redeemedBy||[]).length;
    const total=c.totalShares||1;
    const remaining=c.remainingShares??total;
    const isActive=c.isActive!==false&&remaining>0;

    // load redeemedBy UIDs → names
    let redeemedNames='—';
    if((c.redeemedBy||[]).length>0){
      try{
        const names=await Promise.all(c.redeemedBy.map(async uid=>{
          const u=await getDoc(doc(db,'users',uid));
          return u.exists()?(u.data().name||u.data().displayName||uid.slice(0,8)):uid.slice(0,8);
        }));
        redeemedNames=names.join(', ');
      }catch(_){redeemedNames=c.redeemedBy.join(', ')}
    }

    // load owner name
    let ownerName='—';
    if(c.owner){
      try{
        const ou=await getDoc(doc(db,'users',c.owner));
        if(ou.exists()) ownerName=ou.data().name||ou.data().displayName||'—';
      }catch(_){}
    }

    const body=`
      ${dr('Card ID',`<strong class="mono" style="font-size:14px;letter-spacing:2px;color:var(--cyan)">${esc(c.id)}</strong>`)}
      ${dr('Status',isActive?'<span class="badge badge-success">Active</span>':'<span class="badge badge-muted">Fully Redeemed</span>')}
      ${dr('Owner',`${esc(ownerName)} <span class="mono" style="font-size:10px">(${esc(c.owner||'—')})</span>`)}
      ${dr('Total Amount',`<strong>${(c.totalAmount||0).toFixed(2)} ${esc(c.currency||'')}</strong>`)}
      ${dr('Per Share Amount',`${(c.perShareAmount||0).toFixed(2)} ${esc(c.currency||'')}`)}
      ${dr('Total Shares',esc(total))}
      ${dr('Remaining Shares',esc(remaining))}
      ${dr('Redeemed',`${redeemed}/${esc(total)} (${esc(Math.round(redeemed/total*100))}%)`)}
      ${dr('Currency',esc(c.currency||'—'))}
      ${dr('Note',esc(c.note||'—'))}
      ${dr('Created',fmt(c.createdAt))}
      <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        <div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Redeemed By</div>
        <div style="font-size:12px;color:var(--text2)">${esc(redeemedNames)}</div>
      </div>
    `;

    // use txModal for display
    $('txModalBody').innerHTML=body;
    document.querySelector('#txModal .modal-hdr h2').textContent='SPCard Details';
    openModal('txModal');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.viewSPCard=viewSPCard;

function switchETab(tab,btn){
  S.eTab=tab;
  $$('.eTabBtn').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  loadEServices();
}
window.switchETab=switchETab;

/* ════════════ SUPPORT CHATS ════════════ */
/* Support polling interval */
let _supportPollTimer=null;
function startSupportPolling(){
  stopSupportPolling();
  _supportPollTimer=setInterval(()=>{
    if(S.page==='support') loadSupport(false);
  },8000);
}
function stopSupportPolling(){
  if(_supportPollTimer){clearInterval(_supportPollTimer);_supportPollTimer=null;}
}

async function loadSupport(showSpinner=true){
  if(showSpinner) $('supportBody').innerHTML=loadingRow(8);
  try{
    /* For 'open' tab also fetch 'replied' so agents see all active chats */
    let q;
    if(S.supportTab==='open'){
      q=await getDocs(query(collection(db,'support_chats'),
        where('status','in',['open','replied']),
        orderBy('lastMessageAt','desc')));
    } else {
      q=await getDocs(query(collection(db,'support_chats'),
        where('status','==',S.supportTab),
        orderBy('lastMessageAt','desc')));
    }
    const rows=q.docs;
    const tbody=$('supportBody');
    if(!rows.length){tbody.innerHTML=emptyRow(8,'💬','No chats');return}

    /* Enrich with user phone numbers */
    const enriched=await Promise.all(rows.map(async d=>{
      const t=d.data();
      let phone='—';
      try{
        if(t.userId){
          const uSnap=await getDoc(doc(db,'users',t.userId));
          phone=uSnap.data()?.phone||'—';
        }
      }catch(_){}
      return{id:d.id,data:t,phone};
    }));

    tbody.innerHTML=enriched.map(({id,data:t,phone})=>{
      const unread=t.unreadByAgent||0;
      const lastAct=t.lastMessageAt||t.createdAt;
      const isReplied=t.status==='replied';
      const rowBg=unread>0?'background:rgba(239,68,68,.04)':'';
      return`<tr style="${rowBg}">
        <td><strong>${esc(t.userName||'—')}</strong></td>
        <td style="font-size:11px;color:var(--text2)">${esc(t.userEmail||'—')}</td>
        <td style="font-size:11px;color:var(--cyan)">${esc(phone)}</td>
        <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px">${esc(t.lastMessage||'—')}</td>
        <td>${unread>0?`<span class="badge badge-danger" title="${esc(unread)} unread">${esc(unread)}</span>`:'<span class="badge badge-muted">0</span>'}</td>
        <td style="font-size:11px">${fmt(lastAct)}</td>
        <td>${badge(isReplied?'replied':t.status)}</td>
        <td style="display:flex;gap:4px">
          <button class="btn btn-xs btn-primary" onclick="viewSupportChat('${jsq(id)}')">💬 Open</button>
          ${t.status!=='closed'?`<button class="btn btn-xs btn-danger" onclick="quickCloseChat('${jsq(id)}')" title="Close chat">✕</button>`:''}
        </td>
      </tr>`;
    }).join('');
  }catch(e){toast('Error loading support: '+e.message,'danger')}
}
window.loadSupport=loadSupport;

async function quickCloseChat(chatId){
  if(!confirm('Close this chat?')) return;
  try{
    await updateDoc(doc(db,'support_chats',chatId),{status:'closed',closedAt:nowTs()});
    toast('Chat closed','success');
    loadSupport();loadBadges();
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.quickCloseChat=quickCloseChat;

/* Real-time listener for open chat */
let _chatUnsubscribe=null;
function _stopChatListener(){if(_chatUnsubscribe){_chatUnsubscribe();_chatUnsubscribe=null;}}

function _renderMessages(docs){
  const container=$('chatMessages');
  if(!docs.length){
    container.innerHTML='<div class="empty"><div>💬</div><p>No messages yet</p></div>';
    return;
  }
  const wasAtBottom=container.scrollHeight-container.scrollTop-container.clientHeight<60;
  container.innerHTML=docs.map(m=>{
    const msg=m.data?m.data():m;
    const isSupport=msg.isSupport===true||msg.senderId==='support';
    const time=fmt(msg.timestamp);
    const bg=isSupport?'rgba(34,197,94,.08)':'rgba(59,130,246,.08)';
    const border=isSupport?'rgba(34,197,94,.2)':'rgba(59,130,246,.2)';
    const nameColor=isSupport?'var(--green)':'var(--blue2)';
    return`<div style="background:${bg};border:1px solid ${border};border-radius:10px;padding:10px 14px;max-width:80%;${isSupport?'align-self:flex-start':'align-self:flex-end;margin-left:auto'}">
      <div style="font-size:10px;font-weight:700;color:${nameColor};margin-bottom:4px">${esc(msg.senderName||'—')}</div>
      <div style="font-size:13px;color:var(--text);line-height:1.5">${esc(msg.text||'').replace(/\n/g,'<br>')}</div>
      <div style="font-size:10px;color:var(--text3);margin-top:4px;text-align:right">${time}</div>
    </div>`;
  }).join('');
  if(wasAtBottom||container.scrollTop===0){
    setTimeout(()=>{ container.scrollTop=container.scrollHeight; },30);
  }
}

async function viewSupportChat(chatId){
  _stopChatListener();
  S.ticketId=chatId;
  try{
    const snap=await getDoc(doc(db,'support_chats',chatId));
    if(!snap.exists()){toast('Chat not found','danger');return}
    const chat=snap.data();

    /* Fetch user phone */
    let userPhone='';
    try{
      if(chat.userId){
        const uSnap=await getDoc(doc(db,'users',chat.userId));
        userPhone=uSnap.data()?.phone||'';
      }
    }catch(_){}

    $('chatModalTitle').textContent=`${chat.userName||'—'}`;
    $('chatModalSub').textContent=
      `${chat.userEmail||'—'}${userPhone?' · 📞 '+userPhone:''} · ${chat.status?.toUpperCase()||'OPEN'}`;
    $('chatCloseBtn').style.display=chat.status==='closed'?'none':'';
    $('chatReplyInput').disabled=chat.status==='closed';
    $('chatReplyInput').placeholder=chat.status==='closed'?'Chat is closed':'Type reply as SonPay Support…';

    /* Reset unread */
    try{ await updateDoc(doc(db,'support_chats',chatId),{unreadByAgent:0}); }catch(_){}

    openModal('supportModal');

    /* Real-time listener for messages */
    const msgsQ=query(
      collection(db,'support_chats',chatId,'messages'),
      orderBy('timestamp','asc')
    );
    _chatUnsubscribe=onSnapshot(msgsQ,snap=>{
      _renderMessages(snap.docs);
      /* Mark unread as 0 on every new message */
      updateDoc(doc(db,'support_chats',chatId),{unreadByAgent:0}).catch(_=>_);
      /* Refresh support list badge */
      loadBadges();
    },e=>console.warn('Chat listener error:',e));

  }catch(e){toast('Error: '+e.message,'danger')}
}
window.viewSupportChat=viewSupportChat;
window.viewTicket=viewSupportChat;

/* Stop listener when modal closes */
const _origCloseModal=window.closeModal||function(id){$(id).classList.remove('open')};
window.closeModal=function(id){
  _origCloseModal(id);
  if(id==='supportModal') _stopChatListener();
};

async function sendChatReply(){
  const text=v('chatReplyInput').trim();
  if(!text||!S.ticketId){toast('Enter a message','danger');return}
  const btn=document.querySelector('#supportModal .btn-primary');
  if(btn) btn.disabled=true;
  try{
    const now=nowTs();
    /* Get current unreadByUser in one read */
    const chatSnap=await getDoc(doc(db,'support_chats',S.ticketId));
    const currentUnread=(chatSnap.data()?.unreadByUser||0)+1;

    const batch=writeBatch(db);
    const msgRef=doc(collection(db,'support_chats',S.ticketId,'messages'));
    batch.set(msgRef,{
      id:msgRef.id,
      text,
      senderId:'support',
      senderName:'SonPay Support',
      timestamp:now,
      isSupport:true,
    });
    batch.update(doc(db,'support_chats',S.ticketId),{
      lastMessage:text,
      lastMessageAt:now,
      status:'replied',
      unreadByAgent:0,
      unreadByUser:currentUnread,
    });
    await batch.commit();
    $('chatReplyInput').value='';
    /* Real-time listener will auto-update messages */
    loadSupport(false);
  }catch(e){toast('Error sending reply: '+e.message,'danger')}
  finally{if(btn) btn.disabled=false;}
}
window.sendChatReply=sendChatReply;
window.sendTicketReply=sendChatReply;

async function closeSupportChat(){
  if(!S.ticketId||!confirm('Close this chat?')) return;
  try{
    await updateDoc(doc(db,'support_chats',S.ticketId),{
      status:'closed',closedAt:nowTs(),
    });
    toast('Chat closed','success');
    _stopChatListener();
    closeModal('supportModal');
    loadSupport(); loadBadges();
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.closeSupportChat=closeSupportChat;
window.closeTicket=closeSupportChat;

function switchSupportTab(tab,btn){S.supportTab=tab;$$('.supportTabBtn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');loadSupport();}
window.switchSupportTab=switchSupportTab;

/* ════════════ NOTIFICATIONS ════════════ */
$('notifTarget').addEventListener('change',function(){
  $('notifAccRow').style.display=this.value==='specific'?'':'none';
});

async function sendNotification(){
  const title=v('notifTitle').trim(),body=v('notifBody').trim(),target=v('notifTarget');
  clearAlert('notifAlert');
  if(!title||!body){setAlert('notifAlert','danger','Title and body are required.');return}

  const btn=document.querySelector('#page-notifications .btn-primary');
  btn.disabled=true; btn.textContent='Sending…';

  try{
    if(target==='all'){
      const users=await getDocs(collection(db,'users'));
      const batch=writeBatch(db);
      users.docs.forEach(u=>{
        const nRef=doc(collection(db,'users',u.id,'notifications'));
        batch.set(nRef,{id:nRef.id,title,message:body,type:'admin',timestamp:nowTs(),read:false,_sentBy:S.acc});
      });
      // Log to central admin_notifications
      const logRef=doc(collection(db,'admin_notifications'));
      await addDoc(collection(db,'admin_notifications'),{id:logRef.id,title,body,target:'all',sentBy:S.acc,timestamp:nowTs(),recipientCount:users.size});
      await batch.commit();
      toast(`Sent to ${users.size} users`,'success');
    } else if(target==='verified'){
      const users=await getDocs(query(collection(db,'users'),where('IsV','==',true)));
      const batch=writeBatch(db);
      users.docs.forEach(u=>{
        const nRef=doc(collection(db,'users',u.id,'notifications'));
        batch.set(nRef,{id:nRef.id,title,message:body,type:'admin',timestamp:nowTs(),read:false,_sentBy:S.acc});
      });
      await batch.commit();
      toast(`Sent to ${users.size} verified users`,'success');
    } else if(target==='business'){
      /* Business = any user that has a non-empty "type" field */
      const users=await getDocs(collection(db,'users'));
      const businessUsers=users.docs.filter(u=>u.data().type);
      const batch=writeBatch(db);
      businessUsers.forEach(u=>{
        const nRef=doc(collection(db,'users',u.id,'notifications'));
        batch.set(nRef,{id:nRef.id,title,message:body,type:'admin',timestamp:nowTs(),read:false,_sentBy:S.acc});
      });
      await batch.commit();
      toast(`Sent to ${businessUsers.length} business users`,'success');
    } else {
      const acc=v('notifAcc').trim();
      if(!acc){setAlert('notifAlert','danger','Enter account number.');btn.disabled=false;btn.textContent='📢 Send Notification';return}
      const uQ=await getDocs(query(collection(db,'users'),where('accountNumber','==',acc)));
      if(uQ.empty){setAlert('notifAlert','danger','Account not found.');btn.disabled=false;btn.textContent='📢 Send Notification';return}
      const uid=uQ.docs[0].id;
      const nRef=doc(collection(db,'users',uid,'notifications'));
      await setDoc(nRef,{id:nRef.id,title,message:body,type:'admin',timestamp:nowTs(),read:false,_sentBy:S.acc});
      toast('Notification sent to #'+acc,'success');
    }
    $('notifTitle').value='';$('notifBody').value='';
    loadNotifHistory();
  }catch(e){setAlert('notifAlert','danger','Error: '+e.message)}
  finally{btn.disabled=false;btn.textContent='📢 Send Notification'}
}
window.sendNotification=sendNotification;

async function loadNotifHistory(){
  try{
    // Get last 20 admin notifications from a central log collection
    const q=await getDocs(query(collection(db,'admin_notifications'),orderBy('timestamp','desc'),limit(20)));
    const el=$('notifHistory');
    if(q.empty){el.innerHTML='<div class="empty"><div>📢</div><p>No history yet</p></div>';return}
    el.innerHTML=q.docs.map(d=>{const n=d.data();return`
      <div style="border-bottom:1px solid var(--border);padding:10px 0;last-child{border:none}">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <strong style="font-size:12px">${esc(n.title||'—')}</strong>
          <span class="badge badge-muted" style="flex-shrink:0">${esc(n.target||'all')}</span>
        </div>
        <div style="font-size:11px;color:var(--text2);margin-top:3px">${esc(n.body||'—')}</div>
        <div style="font-size:10px;color:var(--text3);margin-top:3px">${fmt(n.timestamp)} · by #${esc(n.sentBy||'—')} · ${esc(n.recipientCount||'?')} recipients</div>
      </div>`}).join('');
  }catch(_){}
}



/* ════════════ EXPORT TRANSACTIONS CSV ════════════ */
function exportTxCSV(){
  if(!S.tx.length){toast('No transactions loaded','danger');return}
  const headers=['ID','Type','From Account','To Account','Amount','Currency','Status','Date'];
  const rows=S.tx.map(tx=>[
    tx.id||'',
    tx.serviceType||tx.type||'',
    tx.fromAccount||tx.from?.slice?.(0,12)||'',
    tx.toAccount||tx.to?.slice?.(0,12)||'',
    tx.amount??'',
    tx.currency||'',
    tx.status||'',
    tx.timestamp?new Date(tx.timestamp).toLocaleString('en-GB'):'',
  ].map(c=>{let t=String(c);if(typeof c!=='number'&&/^[=+\-@\t\r]/.test(t)) t="'"+t;return '"'+t.replace(/"/g,'""')+'"'}).join(','));
  const csv=[headers.join(','),...rows].join('\n');
  const blob=new Blob([csv],{type:'text/csv'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download='sonpay_transactions_'+new Date().toISOString().slice(0,10)+'.csv';
  a.click();
  toast('CSV downloaded','success');
}
window.exportTxCSV=exportTxCSV;


/* ════════════ SEND NOTIFICATION TO USER ════════════ */
async function sendUserNotification(){
  const u=S.selUser; if(!u) return;
  const title=prompt('Notification title:');
  if(!title?.trim()) return;
  const body=prompt('Notification message:');
  if(!body?.trim()) return;
  try{
    const nRef=doc(collection(db,'users',S.selUid,'notifications'));
    await setDoc(nRef,{id:nRef.id,title:title.trim(),message:body.trim(),type:'admin',timestamp:nowTs(),read:false,_sentBy:S.acc});
    toast('Notification sent to #'+(u.accountNumber||'—'),'success');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.sendUserNotification=sendUserNotification;

/* ════════════ DELETE USER (Super Admin only) ════════════ */
async function deleteUser(){
  const u=S.selUser; if(!u||!S.isSA) return;
  if(!confirm(`⚠️ PERMANENTLY delete account "${u.name||u.email}"?
This action cannot be undone.`)) return;
  if(!confirm('Are you absolutely sure? The user record will be removed permanently.')) return;
  try{
    const lb=writeBatch(db);
    lb.delete(doc(db,'users',S.selUid));
    if(u.accountNumber) lb.delete(doc(db,'account_lookup',String(u.accountNumber)));
    await lb.commit();
    S.users=S.users.filter(x=>x.id!==S.selUid);
    renderUsers(S.users);
    toast('User deleted','success');
    closeModal('userModal');
  }catch(e){toast('Error: '+e.message,'danger')}
}
window.deleteUser=deleteUser;


/* ════════════ HUB REGISTRATIONS ════════════ */
let _hubReqAll = [];
let _hubReqTab = 'pending';
let _selHubReqId = null;

async function loadHubReqs() {
  $('hubReqBody').innerHTML = loadingRow(12);
  try {
    let q;
    if (_hubReqTab === 'all') {
      q = await getDocs(query(collection(db,'sonpay_account_requests'), orderBy('timestamp','desc'), limit(200)));
    } else {
      q = await getDocs(query(collection(db,'sonpay_account_requests'), where('status','==',_hubReqTab), orderBy('timestamp','desc'), limit(200)));
    }
    _hubReqAll = q.docs.map(d=>({id:d.id,...d.data()}));
    renderHubReqs(_hubReqAll);

    // Update badge
    const pendQ = await getDocs(query(collection(db,'sonpay_account_requests'), where('status','==','pending')));
    const el = $('badgeHubReqs');
    if(el && pendQ.size > 0) { el.textContent = pendQ.size; el.style.display = ''; }
    else if(el) el.style.display = 'none';
  } catch(e) { toast('Error: '+e.message,'danger'); }
}
window.loadHubReqs = loadHubReqs;

function renderHubReqs(list) {
  const tbody = $('hubReqBody');
  if (!list.length) { tbody.innerHTML = emptyRow(12,'🏛️','No registration requests'); return; }
  tbody.innerHTML = list.map(r => `<tr>
    <td><span class="badge ${r.providerType==='Bank'?'badge-info':'badge-cyan'}">${esc(r.providerType||'—')}</span></td>
    <td><strong>${esc(r.institutionName||'—')}</strong></td>
    <td>${esc(r.country||'—')}</td>
    <td>${esc(r.currency||'—')}</td>
    <td>${esc(r.accountName||'—')}</td>
    <td class="mono">${esc(r.accountNumber||'—')}</td>
    <td class="mono" style="font-size:10px">${esc(r.iban||'—')}</td>
    <td class="mono" style="font-size:10px">${esc(r.swiftBic||'—')}</td>
    <td>${esc(r.submittedByName||'—')}<br><span class="mono" style="font-size:10px">#${esc(r.submittedByAccount||'—')}</span></td>
    <td>${fmt(r.timestamp)}</td>
    <td>${badge(r.status)}</td>
    <td>
      <button class="btn btn-xs btn-ghost" onclick="viewHubReq('${jsq(r.id)}')">View</button>
      ${r.status==='pending'?`
        <button class="btn btn-xs btn-success" onclick="quickApproveHubReq('${jsq(r.id)}')">✓</button>
        <button class="btn btn-xs btn-danger" onclick="quickRejectHubReq('${jsq(r.id)}')">✗</button>`:''}
    </td>
  </tr>`).join('');
}

function switchHubReqTab(tab, btn) {
  _hubReqTab = tab;
  $$('.hubReqTabBtn').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  loadHubReqs();
}
window.switchHubReqTab = switchHubReqTab;

async function viewHubReq(id) {
  const r = _hubReqAll.find(x=>x.id===id);
  if (!r) { toast('Not found','danger'); return; }
  _selHubReqId = id;
  $('hubReqModalBody').innerHTML = `
    ${dr('Status', badge(r.status))}
    ${dr('Provider Type', `<span class="badge ${r.providerType==='Bank'?'badge-info':'badge-cyan'}">${esc(r.providerType||'—')}</span>`)}
    ${dr('Institution Name', esc(r.institutionName||'—'))}
    ${dr('Country', esc(r.country||'—'))}
    ${dr('Currency', esc(r.currency||'—'))}
    ${dr('Account Holder Name', esc(r.accountName||'—'))}
    ${dr('Account Number', `<span class="mono">${esc(r.accountNumber||'—')}</span>`)}
    ${r.iban ? dr('IBAN', `<span class="mono">${esc(r.iban)}</span>`) : ''}
    ${r.swiftBic ? dr('SWIFT / BIC', `<span class="mono">${esc(r.swiftBic)}</span>`) : ''}
    ${dr('Submitted By', `${esc(r.submittedByName||'—')} · <span class="mono">#${esc(r.submittedByAccount||'—')}</span>`)}
    ${dr('Notes', esc(r.notes||'—'))}
    ${dr('Date', fmt(r.timestamp))}
    ${r.reviewedAt ? dr('Reviewed At', fmt(r.reviewedAt)) : ''}
    ${r.reviewedBy ? dr('Reviewed By', esc('#'+r.reviewedBy)) : ''}
    ${r.rejectionReason ? dr('Rejection Reason', `<span style="color:var(--red)">${esc(r.rejectionReason)}</span>`) : ''}
  `;
  const isPending = r.status === 'pending';
  $('hubReqApproveBtn').style.display = isPending ? '' : 'none';
  $('hubReqRejectBtn').style.display  = isPending ? '' : 'none';
  openModal('hubReqModal');
}
window.viewHubReq = viewHubReq;

async function approveHubReq() {
  if (!_selHubReqId || !confirm('Approve this registration request?')) return;
  try {
    await updateDoc(doc(db,'sonpay_account_requests',_selHubReqId), {
      status:'approved', reviewedAt:nowTs(), reviewedBy:S.acc
    });
    toast('Request approved ✓','success');
    closeModal('hubReqModal');
    loadHubReqs();
  } catch(e) { toast('Error: '+e.message,'danger'); }
}
window.approveHubReq = approveHubReq;

async function rejectHubReq() {
  if (!_selHubReqId) return;
  const reason = prompt('Rejection reason:');
  if (reason === null) return;
  try {
    await updateDoc(doc(db,'sonpay_account_requests',_selHubReqId), {
      status:'rejected', reviewedAt:nowTs(), reviewedBy:S.acc,
      rejectionReason: reason||''
    });
    toast('Request rejected','success');
    closeModal('hubReqModal');
    loadHubReqs();
  } catch(e) { toast('Error: '+e.message,'danger'); }
}
window.rejectHubReq = rejectHubReq;

async function quickApproveHubReq(id) {
  if (!confirm('Approve this request?')) return;
  try {
    await updateDoc(doc(db,'sonpay_account_requests',id), {status:'approved',reviewedAt:nowTs(),reviewedBy:S.acc});
    toast('Approved ✓','success'); loadHubReqs();
  } catch(e) { toast('Error: '+e.message,'danger'); }
}
window.quickApproveHubReq = quickApproveHubReq;

async function quickRejectHubReq(id) {
  const reason = prompt('Rejection reason:');
  if (reason === null) return;
  try {
    await updateDoc(doc(db,'sonpay_account_requests',id), {status:'rejected',rejectionReason:reason||'',reviewedAt:nowTs(),reviewedBy:S.acc});
    toast('Rejected','success'); loadHubReqs();
  } catch(e) { toast('Error: '+e.message,'danger'); }
}
window.quickRejectHubReq = quickRejectHubReq;


