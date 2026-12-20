const $ = s => document.querySelector(s);
const load = k => JSON.parse(localStorage.getItem(k) || '[]');
const save = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); }
  catch (e) { alert(t('storageFull')); throw e; }
};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const fancy = n => `<span class="fancy">${esc(n)}</span>`;
const LOGO = 'assets/logo.jpg';

// ---------- الحسابات ----------
async function hash(p) {
  const data = new TextEncoder().encode('lspd-salt::' + p);
  if (crypto.subtle) {
    const b = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  let h = 5381; for (const c of data) h = ((h << 5) + h + c) >>> 0; return 'x' + h;
}
async function initUsers() {
  if (!load('users').length)
    save('users', [{ u: 'admin', name: 'الإدارة', h: await hash('admin123'), role: 'admin' }]);
}
const me = () => { const u = sessionStorage.getItem('me'); return u ? load('users').find(x => x.u === u) || null : null; };
const isAdmin = () => me()?.role === 'admin';
const canEdit = it => { const m = me(); return !!m && (m.role === 'admin' || it.owner === m.u); };

// شاشة الدخول
$('#splash').onclick = () => { $('#splash').classList.add('hide'); setTimeout(() => $('#splash').remove(), 700); };

function renderNav() {
  const m = me();
  $('#nav').innerHTML = `<a href="#home" data-p="home">${t('navHome')}</a>` + (m ? `
    <a href="#reports" data-p="reports">${t('navReports')}</a>
    <a href="#achievements" data-p="achievements">${t('navAchievements')}</a>
    ${m.role === 'admin' ? `<a href="#admin" data-p="admin">${t('navAdmin')}</a>` : ''}
    <a href="#" id="logout">${t('navLogout')} (${esc(m.name)})</a>` : `<a href="#login" data-p="login">${t('navLogin')}</a>`) +
    `<a href="#" id="langBtn">${t('langSwitch')}</a>`;
  const lo = $('#logout');
  if (lo) lo.onclick = e => { e.preventDefault(); sessionStorage.removeItem('me'); location.hash = '#home'; route(); };
  $('#langBtn').onclick = e => { e.preventDefault(); setLang(getLang() === 'ar' ? 'en' : 'ar'); route(); };
}

// ---------- الصور ----------
function readImg(file) {
  return new Promise(res => {
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1000 / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = im.width * k; c.height = im.height * k;
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.75));
      };
      im.src = r.result;
    };
    r.readAsDataURL(file);
  });
}
function imgField(id, list) {
  const draw = () => {
    $('#pv-' + id).innerHTML = list.map((s, i) =>
      `<div class="pv"><img src="${s}"><span class="x" data-i="${i}">×</span></div>`).join('');
    document.querySelectorAll(`#pv-${id} .x`).forEach(x => x.onclick = () => { list.splice(+x.dataset.i, 1); draw(); });
  };
  $('#in-' + id).onchange = async e => {
    for (const f of e.target.files) list.push(await readImg(f));
    e.target.value = ''; draw();
  };
  draw();
}
const imgHtml = id => `<input type="file" id="in-${id}" accept="image/*" multiple><div class="previews" id="pv-${id}"></div>`;

// ---------- البطاقات ----------
const reportCard = r => `
  <div class="card">
    <span class="tag">${esc(r.type)}</span>
    <h3 style="margin-top:10px">${fancy(r.investigator)}</h3>
    <p>${esc((r.details || '').slice(0, 110))}${(r.details || '').length > 110 ? '...' : ''}</p>
    ${r.detailsImgs?.[0] ? `<img class="th" src="${r.detailsImgs[0]}">` : ''}
    <div class="row"><a class="btn" href="#view/${r.id}">${t('viewPdf')}</a>
    ${canEdit(r) ? `<a class="btn sec" href="#edit/${r.id}">${t('edit')}</a><a class="btn red" data-del="${r.id}" href="javascript:void 0">${t('del')}</a>` : ''}</div>
  </div>`;
const achCard = a => `
  <div class="card">
    <h3>🏆 ${esc(a.title)}</h3>
    ${a.person ? `<div>${fancy(a.person)}</div>` : ''}
    <p>${esc(a.desc)}</p>
    ${a.imgs?.[0] ? `<img class="th" src="${a.imgs[0]}">` : ''}
    <small style="color:var(--muted)">${esc(a.date || '')}</small>
    ${canEdit(a) ? `<div class="row"><a class="btn sec" href="#editA/${a.id}">${t('edit')}</a><a class="btn red" data-delA="${a.id}" href="javascript:void 0">${t('del')}</a></div>` : ''}
  </div>`;

// ---------- الصفحات ----------
function home() {
  const R = load('reports'), A = load('ach');
  return `
  <div class="hero">
    <img src="${LOGO}" alt="">
    <div>
      <h1>${t('welcome')}</h1>
      <div style="color:var(--muted)">${t('subtitle')}</div>
      <div class="stats">
        <div class="stat"><b>${R.length}</b>${t('statReport')}</div>
        <div class="stat"><b>${A.length}</b>${t('statAch')}</div>
      </div>
    </div>
  </div>
  <h2>${t('recentInvestigations')}</h2>
  ${R.length ? `<div class="grid">${R.slice().reverse().map(reportCard).join('')}</div>` : `<div class="empty">${t('noInvestigations')}</div>`}
  ${me() ? `<div class="row"><a class="btn" href="#new">${t('newReportBtn')}</a></div>` : ''}
  <h2>${t('topAchievements')}</h2>
  ${A.length ? `<div class="grid">${A.slice().reverse().map(achCard).join('')}</div>` : `<div class="empty">${t('noAchievements')}</div>`}`;
}

function login() {
  return `<h2>${t('loginTitle')}</h2>
  <form id="lf" style="max-width:420px">
    <label>${t('username')}</label><input type="text" name="u" required autocomplete="username">
    <label>${t('password')}</label><input type="password" name="p" required autocomplete="current-password">
    <div id="err" style="color:#ff6b5b;margin-top:10px"></div>
    <div class="row"><button class="btn">${t('enter')}</button></div>
  </form>`;
}
function bindLogin() {
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const u = load('users').find(x => x.u === f.u.trim());
    if (!u || u.h !== await hash(f.p)) { $('#err').textContent = t('loginErr'); return; }
    sessionStorage.setItem('me', u.u);
    location.hash = '#home'; route();
  };
}

function reports() {
  const R = load('reports');
  return `<h2>${t('reportsTitle')}</h2>
  <div class="row" style="margin:0 0 16px"><a class="btn" href="#new">${t('newReportBtn')}</a></div>
  ${R.length ? `<div class="grid">${R.slice().reverse().map(reportCard).join('')}</div>` : `<div class="empty">${t('noReports')}</div>`}`;
}

let draft, editing;
function reportForm(id) {
  editing = id ? load('reports').find(r => r.id === id) : null;
  const r = editing || {};
  draft = { detailsImgs: [...(r.detailsImgs || [])], resultImgs: [...(r.resultImgs || [])] };
  return `<h2>${editing ? t('editReport') : t('newReport')}</h2>
  <form id="rf">
    <label>${t('investigator')}</label><input type="text" name="investigator" required value="${esc(r.investigator ?? me().name)}">
    <label>${t('reportType')}</label><input type="text" name="type" required value="${esc(r.type)}" placeholder="${t('reportTypePh')}">
    <label>${t('relatedPeople')}</label><input type="text" name="people" value="${esc(r.people)}">
    <label>${t('details')}</label><textarea name="details" required>${esc(r.details)}</textarea>
    <label>${t('detailsImgs')}</label>${imgHtml('d')}
    <label>${t('result')}</label><textarea name="result" required>${esc(r.result)}</textarea>
    <label>${t('resultImgs')}</label>${imgHtml('r')}
    <div class="row"><button class="btn">${t('saveReport')}</button><a class="btn sec" href="#reports">${t('cancel')}</a></div>
  </form>`;
}
function bindReport() {
  imgField('d', draft.detailsImgs); imgField('r', draft.resultImgs);
  $('#rf').onsubmit = e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const R = load('reports');
    let rep;
    if (editing) { rep = R.find(x => x.id === editing.id); Object.assign(rep, f, draft); }
    else { rep = { id: uid(), owner: me().u, date: new Date().toLocaleDateString('ar-SA'), ...f, ...draft }; R.push(rep); }
    save('reports', R);
    location.hash = '#view/' + rep.id;
  };
}

function docHtml(r) {
  const people = (r.people || '').split(/[,،]/).map(s => s.trim()).filter(Boolean);
  const imgs = a => a?.length ? `<div class="imgs">${a.map(s => `<img src="${s}">`).join('')}</div>` : '';
  return `<div class="doc">
    <h1>${t('docTitle')}</h1>
    <div style="text-align:center;color:#7a4a1f">${t('docSub')}</div>
    <div class="meta">
      <div class="box"><h4>${t('investigator')}</h4><div style="font-size:1.5rem">${fancy(r.investigator)}</div></div>
      <div class="box"><h4>${t('reportType')}</h4><p>${esc(r.type)}</p></div>
      ${people.length ? `<div class="box"><h4>${t('relatedPeopleShort')}</h4><div style="font-size:1.3rem">${people.map(fancy).join(' ، ')}</div></div>` : ''}
      <div class="box"><h4>${t('date')}</h4><p>${esc(r.date)}</p></div>
    </div>
    <div class="box"><h4>${t('details')}</h4><p>${esc(r.details)}</p>${imgs(r.detailsImgs)}</div>
    <div class="box"><h4>${t('result')}</h4><p>${esc(r.result)}</p>${imgs(r.resultImgs)}</div>
    <div class="sign">
      <div class="sig fancy" style="font-size:2.4rem">${esc(r.investigator)}</div>
      <small>${t('signature')}</small>
      <img class="lg" src="${LOGO}" alt="">
    </div>
  </div>`;
}
function view(id) {
  const r = load('reports').find(x => x.id === id);
  if (!r) return `<div class="empty">${t('reportNotFound')}</div>`;
  window._cur = r;
  return `<div class="row noprint"><button class="btn" onclick="exportPdf()">${t('exportPdf')}</button><a class="btn sec" href="#home">${t('back')}</a></div>${docHtml(r)}`;
}
function exportPdf() {
  $('#printArea').innerHTML = docHtml(window._cur);
  const old = document.title; document.title = 'report-' + window._cur.type;
  setTimeout(() => { window.print(); document.title = old; }, 200);
}

let adraft, aediting;
function achievements(id) {
  aediting = id ? load('ach').find(a => a.id === id) : null;
  const a = aediting || {};
  adraft = [...(a.imgs || [])];
  const A = load('ach');
  return `<h2>${aediting ? t('editAch') : t('achTitle')}</h2>
  <form id="af">
    <label>${t('achName')}</label><input type="text" name="title" required value="${esc(a.title)}">
    <label>${t('personOpt')}</label><input type="text" name="person" value="${esc(a.person)}">
    <label>${t('desc')}</label><textarea name="desc">${esc(a.desc)}</textarea>
    <label>${t('images')}</label>${imgHtml('a')}
    <div class="row"><button class="btn">${aediting ? t('save') : t('addAch')}</button>${aediting ? `<a class="btn sec" href="#achievements">${t('cancel')}</a>` : ''}</div>
  </form>
  ${aediting ? '' : `<h2>${t('achList')}</h2>${A.length ? `<div class="grid">${A.slice().reverse().map(achCard).join('')}</div>` : `<div class="empty">${t('noAchievements')}</div>`}`}`;
}
function bindAch() {
  imgField('a', adraft);
  $('#af').onsubmit = e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const A = load('ach');
    if (aediting) Object.assign(A.find(x => x.id === aediting.id), f, { imgs: adraft });
    else A.push({ id: uid(), owner: me().u, date: new Date().toLocaleDateString('ar-SA'), ...f, imgs: adraft });
    save('ach', A);
    location.hash = '#achievements'; route();
  };
}

// ---------- الإدارة ----------
function admin() {
  const U = load('users');
  return `<h2>${t('adminTitle')}</h2>
  <form id="uf">
    <div class="grid2">
      <div><label>${t('username')}</label><input type="text" name="u" required></div>
      <div><label>${t('displayName')}</label><input type="text" name="name" required></div>
      <div><label>${t('password')}</label><input type="text" name="p" required></div>
      <div><label>${t('role')}</label><select name="role"><option value="user">${t('roleUser')}</option><option value="admin">${t('roleAdmin')}</option></select></div>
    </div>
    <div class="row"><button class="btn">${t('addAccount')}</button></div>
  </form>
  <h2>${t('currentAccounts')}</h2>
  <div class="grid">${U.map(u => `
    <div class="card">
      <h3>${fancy(u.name)}</h3>
      <p>${t('userLabel')}: ${esc(u.u)}</p>
      <span class="tag">${u.role === 'admin' ? t('roleAdminShort') : t('roleUserShort')}</span>
      <div class="row">
        <a class="btn sec" data-pw="${esc(u.u)}" href="javascript:void 0">${t('changePw')}</a>
        ${u.u !== me().u ? `<a class="btn red" data-du="${esc(u.u)}" href="javascript:void 0">${t('del')}</a>` : ''}
      </div>
    </div>`).join('')}</div>
  <h2>${t('summary')}</h2>
  <div class="stats"><div class="stat"><b>${load('reports').length}</b>${t('statReport')}</div><div class="stat"><b>${load('ach').length}</b>${t('statAch')}</div><div class="stat"><b>${U.length}</b>${t('statAccount')}</div></div>`;
}
function bindAdmin() {
  $('#uf').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const U = load('users'); f.u = f.u.trim();
    if (U.some(x => x.u === f.u)) return alert(t('userExists'));
    U.push({ u: f.u, name: f.name.trim(), role: f.role, h: await hash(f.p) });
    save('users', U); route();
  };
  document.querySelectorAll('[data-pw]').forEach(b => b.onclick = async () => {
    const p = prompt(t('newPwPrompt')); if (!p) return;
    const U = load('users'); U.find(x => x.u === b.dataset.pw).h = await hash(p);
    save('users', U); alert(t('pwChanged'));
  });
  document.querySelectorAll('[data-du]').forEach(b => b.onclick = () => {
    if (confirm(t('confirmDelAccount'))) { save('users', load('users').filter(x => x.u !== b.dataset.du)); route(); }
  });
}

// ---------- التوجيه ----------
function route() {
  applyLang();
  renderNav();
  const h = location.hash.slice(1) || 'home';
  const [p, arg] = h.split('/');
  const open = ['home', 'login', 'view'];
  let page = p;
  if (!open.includes(p) && !me()) page = 'login';
  if (p === 'admin' && !isAdmin()) page = 'home';
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.p === page));
  const pages = {
    home, login, reports, achievements: () => achievements(), admin,
    new: () => reportForm(), edit: () => { const r = load('reports').find(x => x.id === arg); return r && canEdit(r) ? reportForm(arg) : home(); },
    editA: () => { const a = load('ach').find(x => x.id === arg); return a && canEdit(a) ? achievements(arg) : home(); },
    view: () => view(arg)
  };
  const app = $('#app');
  app.innerHTML = (pages[page] || home)();
  if (page === 'login') bindLogin();
  if (page === 'new' || page === 'edit') bindReport();
  if (page === 'achievements' || page === 'editA') bindAch();
  if (page === 'admin') bindAdmin();
  app.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const r = load('reports').find(x => x.id === b.dataset.del);
    if (r && canEdit(r) && confirm(t('confirmDelReport'))) { save('reports', load('reports').filter(x => x.id !== r.id)); route(); }
  });
  app.querySelectorAll('[data-delA]').forEach(b => b.onclick = () => {
    const a = load('ach').find(x => x.id === b.dataset.dela);
    if (a && canEdit(a) && confirm(t('confirmDelAch'))) { save('ach', load('ach').filter(x => x.id !== a.id)); route(); }
  });
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
initUsers().then(route);
