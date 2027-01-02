const $ = s => document.querySelector(s);
const load = k => JSON.parse(localStorage.getItem(k) || '[]');
const BACKUP_KEYS = ['users', 'reports', 'db_cases', 'db_tickets', 'db_hierarchy', 'db_ranks', 'db_map', 'db_settings', 'db_protocol', 'db_funds', 'db_gang_submissions', 'db_wanted', 'db_informants', 'db_warrants', 'db_surveillance', 'db_activity_logs'];
const BACKUP_STORAGE_KEY = 'db_backups';
const MAX_BACKUPS = 12;
let lastAutoBackupTs = 0;

function collectBackupData() {
  const data = {};
  BACKUP_KEYS.forEach(k => {
    try { data[k] = JSON.parse(localStorage.getItem(k) || '[]'); }
    catch { data[k] = []; }
  });
  return data;
}

function getBackups() {
  try { return JSON.parse(localStorage.getItem(BACKUP_STORAGE_KEY) || '[]'); }
  catch { return []; }
}

function createBackupSnapshot(reason) {
  const data = collectBackupData();
  const snap = {
    id: uid(),
    time: nowStr(),
    reason: reason || t('backupManualReason'),
    counts: {
      users: (data.users || []).length,
      reports: (data.reports || []).length,
      cases: (data.db_cases || []).length,
      tickets: (data.db_tickets || []).length,
      hierarchy: (data.db_hierarchy || []).length
    },
    data
  };
  let list = getBackups();
  list.unshift(snap);
  if (list.length > MAX_BACKUPS) list = list.slice(0, MAX_BACKUPS);
  while (list.length > 0) {
    try {
      localStorage.setItem(BACKUP_STORAGE_KEY, JSON.stringify(list));
      break;
    } catch {
      list.pop();
    }
  }
  return snap;
}

function maybeAutoBackup() {
  const now = Date.now();
  if (now - lastAutoBackupTs > 5 * 60 * 1000) {
    lastAutoBackupTs = now;
    createBackupSnapshot(t('backupAutoEdit'));
  }
}

function restoreBackupData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.users)) {
    alert(t('backupInvalidFile'));
    return false;
  }
  createBackupSnapshot(t('backupPreRestore'));
  BACKUP_KEYS.forEach(k => {
    if (Array.isArray(data[k])) {
      localStorage.setItem(k, JSON.stringify(data[k]));
      cloudPushKey(k, data[k]);
    }
  });
  toast(t('backupRestored'));
  route();
  return true;
}

function exportBackupJson() {
  const payload = {
    app: 'LSPD Detective Bureau',
    exportedAt: new Date().toISOString(),
    data: collectBackupData()
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
  a.href = URL.createObjectURL(blob);
  a.download = `Detective-Bureau-Backup-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  toast(t('backupExported'));
}

const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    if (BACKUP_KEYS.includes(k)) maybeAutoBackup();
    return CLOUD_KEYS.includes(k) ? cloudPushKey(k, v) : Promise.resolve(true);
  } catch (e) {
    // إذا امتلأت المساحة نحذف أقدم نسخة احتياطية ونحاول مجدداً
    const bk = getBackups();
    if (bk.length > 1) {
      bk.pop();
      localStorage.setItem(BACKUP_STORAGE_KEY, JSON.stringify(bk));
      try {
        localStorage.setItem(k, JSON.stringify(v));
        return CLOUD_KEYS.includes(k) ? cloudPushKey(k, v) : Promise.resolve(true);
      } catch {}
    }
    alert(t('storageFull'));
    throw e;
  }
};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const fancy = n => `<span class="fancy">${esc(n)}</span>`;
const nowStr = () => new Date().toLocaleString(getLang() === 'en' ? 'en-US' : 'ar-SA', { dateStyle: 'medium', timeStyle: 'short' });
const initials = name => {
  const parts = String(name || 'DB').trim().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : String(name || 'DB').slice(0, 2).toUpperCase();
};
const LOGO = 'assets/logo.jpg';

// ---------- الربط السحابي مع Supabase (مزامنة تلقائية بين الكمبيوتر والجوال) ----------
const SUPABASE_URL = 'https://yqnwfcctfrtqvmwjpaqs.supabase.co';
const SUPABASE_KEY = 'sb_publishable_gcnzFLJSzQRrH5QbOoeRSw_1xzaDd9F';
const CLOUD_KEYS = ['users', 'reports', 'db_cases', 'db_tickets', 'db_hierarchy', 'db_ranks', 'db_map', 'db_settings', 'db_protocol', 'db_funds', 'db_gang_submissions', 'db_wanted', 'db_informants', 'db_warrants', 'db_surveillance', 'db_activity_logs'];
let cloudReady = false;
const pendingPushes = new Set();
const lastPushTime = {};

function sbHeaders(extra = {}) {
  return {
    apikey: SUPABASE_KEY,
    'Content-Type': 'application/json',
    ...extra
  };
}

async function cloudPushKey(key, value) {
  if (!CLOUD_KEYS.includes(key)) return true;
  pendingPushes.add(key);
  lastPushTime[key] = Date.now();
  const bodyStr = JSON.stringify([{ key, value, updated_at: new Date().toISOString() }]);
  const useKeepalive = bodyStr.length < 60000;
  try {
    let res = await fetch(`${SUPABASE_URL}/rest/v1/portal_store?on_conflict=key`, {
      method: 'POST',
      headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: bodyStr,
      keepalive: useKeepalive
    });
    if (!res.ok) {
      // محاولة ثانية تلقائية في حال انقطاع مؤقت
      res = await fetch(`${SUPABASE_URL}/rest/v1/portal_store?on_conflict=key`, {
        method: 'POST',
        headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: bodyStr
      });
    }
    if (!res.ok) {
      console.error('Cloud push failed:', key, res.status);
      return false;
    }
    lastPushTime[key] = Date.now();
    return true;
  } catch (e) {
    console.warn('Cloud push failed:', key, e);
    return false;
  } finally {
    pendingPushes.delete(key);
  }
}

async function syncFromCloud() {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/portal_store?select=key,value`, {
      method: 'GET',
      headers: sbHeaders(),
      cache: 'no-store'
    });
    if (!res.ok) return false;
    const rows = await res.json();
    const map = {};
    rows.forEach(r => { map[r.key] = r.value; });

    const now = Date.now();
    for (const k of CLOUD_KEYS) {
      // لا نستبدل مفتاحاً يتم رفعه حالياً أو رُفع خلال آخر 3 ثوانٍ
      if (pendingPushes.has(k) || (lastPushTime[k] && now - lastPushTime[k] < 3000)) {
        continue;
      }
      const hasCloud = Object.prototype.hasOwnProperty.call(map, k);
      const cloudVal = map[k];
      const localRaw = localStorage.getItem(k);
      let localVal = [];
      try { localVal = JSON.parse(localRaw || '[]'); } catch { localVal = []; }

      if (hasCloud && Array.isArray(cloudVal)) {
        // السحابة هي المصدر المعتمد دائماً (حتى لو كانت القائمة فارغة بعد الحذف)
        localStorage.setItem(k, JSON.stringify(cloudVal));
      } else if (!hasCloud && Array.isArray(localVal) && localVal.length > 0) {
        // أول مزامنة فقط: رفع البيانات المحلية الموجودة إلى السحابة
        cloudPushKey(k, localVal);
      }
    }
    cloudReady = true;
    return true;
  } catch (e) {
    console.warn('Cloud sync failed:', e);
    return false;
  }
}

// ---------- الصور العسكرية الاحترافية (أسماء بالإنجليزي بدون الضابطة المحجبة) ----------
const POLICE_AVATARS = [
  { id: 'm1', label: 'Police Chief', src: 'assets/avatars/police-m1.jpg' },
  { id: 'm2', label: 'Male Detective', src: 'assets/avatars/police-m2.jpg' },
  { id: 'f2', label: 'Female Officer', src: 'assets/avatars/police-f2.jpg' }
];

function getAvatarSrc(avatar) {
  if (!avatar) return POLICE_AVATARS[0].src;
  if (avatar.startsWith('data:') || avatar.startsWith('http') || avatar.startsWith('assets/')) return avatar;
  const legacyMap = { m3: 'm2', m4: 'm1', f1: 'f2', f3: 'f2', f4: 'f2' };
  const key = legacyMap[avatar] || avatar;
  const found = POLICE_AVATARS.find(a => a.id === key);
  return found ? found.src : POLICE_AVATARS[0].src;
}

function readAvatarImg(file) {
  return new Promise(res => {
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = () => {
        const size = 256;
        const c = document.createElement('canvas');
        c.width = size; c.height = size;
        const ctx = c.getContext('2d');
        const min = Math.min(im.width, im.height);
        const sx = (im.width - min) / 2;
        const sy = (im.height - min) / 2;
        ctx.drawImage(im, sx, sy, min, min, 0, 0, size, size);
        res(c.toDataURL('image/jpeg', 0.82));
      };
      im.src = r.result;
    };
    r.readAsDataURL(file);
  });
}

async function uploadTicketMedia(file) {
  const isVideo = file.type.startsWith('video/');
  const ext = (file.name.split('.').pop() || (isVideo ? 'mp4' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  try {
    let uploadBlob = file;
    let contentType = file.type || (isVideo ? 'video/mp4' : 'image/jpeg');
    if (!isVideo && file.size > 1200000) {
      const dataUrl = await readImg(file);
      const resBlob = await fetch(dataUrl);
      uploadBlob = await resBlob.blob();
      contentType = 'image/jpeg';
    }
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/ticket-media/${path}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        'Content-Type': contentType,
        'x-upsert': 'true'
      },
      body: uploadBlob
    });
    if (res.ok) {
      return {
        type: isVideo ? 'video' : 'image',
        url: `${SUPABASE_URL}/storage/v1/object/public/ticket-media/${path}`
      };
    }
  } catch (e) {
    console.warn('Media upload failed:', e);
  }
  if (!isVideo) {
    return { type: 'image', url: await readImg(file) };
  }
  alert(t('ticketUploadErr'));
  return null;
}

// ---------- عارض الصور مع التكبير والتصغير (Lightbox) ----------
function openLightbox(src) {
  if (!src) return;
  const old = $('#imgLightbox');
  if (old) old.remove();
  let scale = 1;
  const el = document.createElement('div');
  el.id = 'imgLightbox';
  el.className = 'lb-overlay';
  el.innerHTML = `
    <div class="lb-toolbar">
      <button type="button" class="btn btn-primary btn-xs" id="lbZoomInBtn"><i class="fa-solid fa-magnifying-glass-plus"></i> ${t('lbZoomIn')}</button>
      <span class="lb-zoom-val" id="lbZoomVal" dir="ltr">100%</span>
      <button type="button" class="btn btn-outline btn-xs" id="lbZoomOutBtn"><i class="fa-solid fa-magnifying-glass-minus"></i> ${t('lbZoomOut')}</button>
      <button type="button" class="btn btn-outline btn-xs" id="lbResetBtn">${t('lbReset')}</button>
      <button type="button" class="btn btn-danger btn-xs" id="lbCloseBtn"><i class="fa-solid fa-xmark"></i> ${t('mapCloseModal')}</button>
    </div>
    <div class="lb-stage" id="lbStage">
      <img src="${esc(src)}" alt="" class="lb-img" id="lbImg" />
    </div>`;
  document.body.appendChild(el);
  const img = el.querySelector('#lbImg');
  const val = el.querySelector('#lbZoomVal');
  const applyZoom = () => {
    scale = Math.max(0.5, Math.min(3.5, Math.round(scale * 100) / 100));
    img.style.transform = `scale(${scale})`;
    val.textContent = Math.round(scale * 100) + '%';
  };
  el.querySelector('#lbZoomInBtn').onclick = () => { scale += 0.3; applyZoom(); };
  el.querySelector('#lbZoomOutBtn').onclick = () => { scale -= 0.3; applyZoom(); };
  el.querySelector('#lbResetBtn').onclick = () => { scale = 1; applyZoom(); };
  el.querySelector('#lbCloseBtn').onclick = () => el.remove();
  el.querySelector('#lbStage').onclick = e => { if (e.target.id === 'lbStage') el.remove(); };
  el.addEventListener('wheel', e => {
    e.preventDefault();
    scale += e.deltaY < 0 ? 0.18 : -0.18;
    applyZoom();
  }, { passive: false });
}

function bindZoomableImages() {
  document.querySelectorAll('[data-zoomsrc]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      openLightbox(el.dataset.zoomsrc);
    };
  });
}

// ---------- إعدادات الموقع (التحكم بإظهار وإخفاء جميع الأقسام من الإدارة) ----------
const MANAGED_SECTIONS = [
  { key: 'profile', labelKey: 'navProfile' },
  { key: 'reports', labelKey: 'navReports' },
  { key: 'tickets', labelKey: 'navTickets' },
  { key: 'hierarchy', labelKey: 'hierTitleOnly' },
  { key: 'map', labelKey: 'navMap' },
  { key: 'wanted', labelKey: 'navWanted' },
  { key: 'informants', labelKey: 'navInformants' },
  { key: 'warrants', labelKey: 'navWarrants' },
  { key: 'surveillance', labelKey: 'navSurveillance' },
  { key: 'protocol', labelKey: 'protocolTitle' },
  { key: 'funds', labelKey: 'fundsTitle' },
  { key: 'workflow', labelKey: 'workflowTitle' }
];

function getSetting(key, defVal) {
  const list = load('db_settings');
  const found = list.find(x => x.key === key);
  return found ? found.value : defVal;
}
function setSetting(key, value) {
  const list = load('db_settings').filter(x => x.key !== key);
  list.push({ key, value });
  return save('db_settings', list);
}
function isSectionVisible(secKey) {
  if (secKey === 'map' && getSetting('mapOpen', null) === false) return false;
  const hidden = getSetting('hiddenSections', []);
  return !(Array.isArray(hidden) && hidden.includes(secKey));
}
function toggleSectionVisibility(secKey) {
  let hidden = getSetting('hiddenSections', []);
  if (!Array.isArray(hidden)) hidden = [];
  const currentlyVisible = isSectionVisible(secKey);
  if (currentlyVisible) {
    if (!hidden.includes(secKey)) hidden.push(secKey);
    if (secKey === 'map') setSetting('mapOpen', false);
  } else {
    hidden = hidden.filter(k => k !== secKey);
    if (secKey === 'map') setSetting('mapOpen', true);
  }
  setSetting('hiddenSections', hidden);
}
const isMapOpen = () => isSectionVisible('map');

// ---------- البيانات الافتراضية لقسم detective · protocol ----------
const DEFAULT_PROTOCOL = [
  {
    id: 'sec-1',
    title: 'أولاً — الهيكل الداخلي والأقسام التخصصية',
    intro: 'توزّع العمل داخل القسم على ثلاثة مسارات رئيسية لضمان التخصص ورفع كفاءة المتابعة',
    note: '',
    numbered: false,
    items: [
      { id: 'p1-1', title: 'قسم الجرائم غير المحلولة', body: 'أولًا متابعة القضايا التي لم تُحَل أو لم يُقبض على مرتكبيها، وجمع الأدلة حولها، وإجراء التحقيقات مع المشاركين للوصول إلى الجناة والقبض عليهم', amount: '' },
      { id: 'p1-2', title: 'قسم تجارة الأسلحة', body: 'البحث والتحرّي عن كل من يقوم ببيع الأسلحة أو توفيرها للمواطنين بطرق غير مشروعة، وضبط المتورطين وإيقاف نشاطهم', amount: '' },
      { id: 'p1-3', title: 'قسم تجارة المخدرات', body: 'البحث والتحرّي عن كل من يقوم ببيع المخدرات بشتّى أنواعها أو توفيرها بطرق غير مشروعة، والقبض عليهم وإيقاف تجارتهم.', amount: '' }
    ]
  },
  {
    id: 'sec-2',
    title: 'ثانيًا — آلية عمل القسم ومسار القضية',
    intro: '',
    note: '',
    numbered: true,
    items: [
      { id: 'p2-1', title: 'ورود المعلومة', body: 'تصل المعلومة إلى المحقق عبر بلاغ، أو مخبر، أو مراقبة ميدانية، أو من خلال قضية سابقة أو دليل مرتبط بها.', amount: '' },
      { id: 'p2-2', title: 'التحقق الأولي والتقييم', body: 'يقيّم المحقق جدّية المعلومة ودرجتها (بسيطة / متوسطة / كبيرة) ومدى ارتباطها بأحد المسارات التخصصية الثلاثة', amount: '' },
      { id: 'p2-3', title: 'فتح القضية', body: 'تُفتح قضية مستقلة عبر القناة المخصصة #open-new-case مع بيان مصدر المعلومة والمسار الذي قاد إليها، وتُسند إلى القسم التخصصي المعني.', amount: '' },
      { id: 'p2-4', title: 'التخطيط وأخذ الإذن', body: 'يحدّد المحقق أسلوب العمل (مراقبة، تخفٍّ، تجنيد مخبر)، ويحصل على إذن رئيس القسم مسبقًا في حالات التخفي والتوظّف.', amount: '' },
      { id: 'p2-5', title: 'التحرّي وجمع الأدلة', body: 'تُجمع الأدلة بالمراقبة والاستجواب والتصوير والتسجيل الصوتي وفق الوسائل المعتمدة في البند السادس.', amount: '' },
      { id: 'p2-6', title: 'التوثيق المستمر', body: 'تُحدَّث القضية أولًا بأول بكل جديد، وتُدوَّن المصاريف الميدانية في ثريد (مصاريف) داخل القضية.', amount: '' },
      { id: 'p2-7', title: 'الضبط والقبض', body: 'تُنفَّذ عملية الضبط بعد اكتمال الأدلة الكافية وبالتنسيق مع إدارة القسم، تجنّبًا لكشف التحقيق أو إفشاله.', amount: '' },
      { id: 'p2-8', title: 'الإحالة والإغلاق', body: 'تُحال القضية مكتملة الأدلة إلى الجهة المختصة، ثم تُغلق، أو تُحوَّل إلى قسم الجرائم غير المحلولة إذا تعذّر الوصول إلى الجاني', amount: '' }
    ]
  },
  {
    id: 'sec-3',
    title: 'ثالثًا — بروتوكولات العمل وحالات الخدمة',
    intro: '',
    note: '',
    numbered: false,
    items: [
      { id: 'p3-1', title: 'التمييز بين حالتَي (في الخدمة) و(خارج الخدمة)', body: 'عند تفعيل حالة في الخدمة يلتزم المحقق بالاستجابة لجميع البلاغات كأي فرد شرطة. أما عند مباشرة تحقيق خاص أو عمل يتبع القسم فيجب التحوّل إلى حالة خارج الخدمة؛ إذ يُمنع مباشرة الحالات بزي غير رسمي أو بمركبات غير مصرّح بها أثناء التواجد في الخدمة الرسمية.', amount: '' },
      { id: 'p3-2', title: 'فتح القضايا المستقلة', body: 'يُشترط فتح قضية منفصلة لكل تحقيق يجري العمل عليه، ومشاركة إدارة المكتب بجميع التفاصيل عبر القناة المخصصة لذلك.', amount: '' },
      { id: 'p3-3', title: 'توثيق مصدر المعلومة', body: 'عند فتح أي تحقيق جديد يجب توضيح كيفية التوصّل إلى المعلومات بشكل منطقي وموثّق، ويُمنع ذكر أسماء جهات أو عصابات دون بيان المسار أو المصدر الذي قاد إلى تلك المعلومة.', amount: '' },
      { id: 'p3-4', title: 'الحذر والمسؤولية أثناء التحقيقات المفتوحة', body: 'يجب الالتزام بأقصى درجات الحذر وعدم التسرّع؛ إذ يترتّب على الإهمال أو قلّة الحذر المؤدّية لفشل تحقيق جارٍ اتخاذ الإجراءات النظامية بحق المتسبّب.', amount: '' },
      { id: 'p3-5', title: 'التخفي والمراقبة', body: 'يُسمح للمحقق في حالات المراقبة بالتوظّف في أي مهنة تساعده على التخفي بعد أخذ الإذن من رئيس القسم، على أن يطلب لاحقًا من أصحاب الرتب العليا إعادته إلى وظيفته ورتبته السابقة.', amount: '' },
      { id: 'p3-6', title: 'توثيق المصاريف وتعويضها', body: 'نظرًا لوجود نفقات ميدانية مرتبطة بالقضايا، يتعيّن على المحقق تدوين جميع المصاريف المستهلكة في ثريد (مصاريف) داخل القضية ليتم تعويضه عنها.', amount: '' }
    ]
  },
  {
    id: 'sec-4',
    title: 'رابعًا — تصنيف المعلومات ومكافآت المخبرين',
    intro: 'تُقسَّم المعلومات الواردة من المخبرين إلى ثلاث درجات، وتُصرف المكافأة بحسب درجتها:',
    note: '📌 ملاحظة: تُسلَّم المبالغ للمخبر بعد إثبات جدّيته كمخبر، ويجب الحرص على أن تكون المبالغ المسلَّمة منطقية حفاظًا على ميزانية القسم.',
    numbered: false,
    items: [
      { id: 'p4-1', title: 'معلومة بسيطة', body: 'معلومة فائدتها محدودة أو سبق العلم بها، ويُصرف للمواطن مبلغ بسيط لتعزيز الثقة.', amount: '500 – 1,000' },
      { id: 'p4-2', title: 'معلومة متوسطة', body: 'معلومة جديدة ومفيدة، مثل اسم عضو في عصابة أو آلية تصنيع سلاح.', amount: '2,000 – 3,000' },
      { id: 'p4-3', title: 'معلومة كبيرة أو خطيرة', body: 'معلومة تخدم القسم بأكمله، مثل شحنة قادمة أو عصابة جديدة أو موقع مهم. يُسلَّم جزء من المبلغ قبل التأكد من المعلومة، ويُستكمل الباقي في حال ثبوت صحتها.', amount: '5,000 – 6,000' }
    ]
  }
];

function getProtocol() {
  const stored = localStorage.getItem('db_protocol');
  if (!stored) {
    save('db_protocol', DEFAULT_PROTOCOL);
    return JSON.parse(JSON.stringify(DEFAULT_PROTOCOL));
  }
  try {
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) && parsed.length ? parsed : JSON.parse(JSON.stringify(DEFAULT_PROTOCOL));
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_PROTOCOL));
  }
}

// ---------- البيانات الافتراضية لقسم detective · fund · requests ----------
const DEFAULT_FUND_TIERS = [
  { id: 'ft-1', emoji: '🟢', title: 'معلومة بسيطة', range: '$500 – 1,000', desc: 'معلومة فائدتها محدودة أو سبق العلم بها، ويُصرف للمواطن مبلغ بسيط لتعزيز الثقة.' },
  { id: 'ft-2', emoji: '🟡', title: 'معلومة متوسطة', range: '$2,000 – 3,000', desc: 'معلومة جديدة ومفيدة، مثل اسم عضو في عصابة أو آلية تصنيع سلاح.' },
  { id: 'ft-3', emoji: '🔴', title: 'معلومة كبيرة أو خطيرة', range: '$5,000 – 6,000', desc: 'معلومة تخدم القسم بأكمله، مثل شحنة قادمة أو عصابة جديدة أو موقع مهم. يُسلَّم جزء من المبلغ قبل التأكد من المعلومة، ويُستكمل الباقي في حال ثبوت صحتها.' }
];

function getFundTiers() {
  const stored = localStorage.getItem('db_funds');
  if (!stored) {
    save('db_funds', DEFAULT_FUND_TIERS);
    return JSON.parse(JSON.stringify(DEFAULT_FUND_TIERS));
  }
  try {
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) && parsed.length ? parsed : JSON.parse(JSON.stringify(DEFAULT_FUND_TIERS));
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_FUND_TIERS));
  }
}

// ---------- التسلسل الإداري والرتب الديناميكية ----------
const DEFAULT_RANKS = [
  { id: 'r-chief', title: 'رئاسة الشرطة (Police Chief)', short: 'Police Chief', tier: 'chief', legacyLevel: 1 },
  { id: 'r-deputy', title: 'Deputy Police Chief', short: 'Deputy Police Chief', tier: 'command', legacyLevel: 2 },
  { id: 'r-director', title: 'Detective Director', short: 'Detective Director', tier: 'director', legacyLevel: 3 },
  { id: 'r-supervisor', title: 'Detective Supervisor', short: 'Detective Supervisor', tier: 'supervisor', legacyLevel: 4 },
  { id: 'r-det3', title: 'Detective |||', short: 'Detective |||', tier: 'detective', legacyLevel: 5 },
  { id: 'r-det2', title: 'Detective ||', short: 'Detective ||', tier: 'detective', legacyLevel: 6 },
  { id: 'r-det1', title: 'Detective |', short: 'Detective |', tier: 'detective', legacyLevel: 7 }
];

const DEFAULT_HIERARCHY = [
  { id: 'h-chief', rankId: 'r-chief', level: 1, rank: 'Police Chief', name: 'Abdullah Turki', avatar: 'm4', discord: '', sub: '', badges: '' },
  { id: 'h-deputy', rankId: 'r-deputy', level: 2, rank: 'Deputy Police Chief', name: 'JAX lee', avatar: 'm1', discord: '', sub: '', badges: '' },
  { id: 'h-dir', rankId: 'r-director', level: 3, rank: 'Detective Director', name: 'Nawaf Nasser', avatar: 'm2', discord: '', sub: '', badges: '' },
  { id: 'h-sup1', rankId: 'r-supervisor', level: 4, rank: 'Detective Supervisor', name: 'Jehad Basem', avatar: 'm3', discord: '', sub: '', badges: '' },
  { id: 'h-sup2', rankId: 'r-supervisor', level: 4, rank: 'Detective Supervisor', name: 'Jubran Albeshre', avatar: 'm1', discord: '', sub: '', badges: '' }
];

function getRanks() {
  const stored = localStorage.getItem('db_ranks');
  if (!stored) {
    save('db_ranks', DEFAULT_RANKS);
    return [...DEFAULT_RANKS];
  }
  try {
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) && parsed.length ? parsed : [...DEFAULT_RANKS];
  } catch {
    return [...DEFAULT_RANKS];
  }
}

function getHierarchy() {
  const stored = localStorage.getItem('db_hierarchy');
  let list;
  if (!stored) {
    save('db_hierarchy', DEFAULT_HIERARCHY);
    list = [...DEFAULT_HIERARCHY];
  } else {
    try { list = JSON.parse(stored); } catch { list = [...DEFAULT_HIERARCHY]; }
  }
  const ranks = getRanks();
  return list.map(m => {
    if (!m.rankId) {
      const match = ranks.find(r => r.legacyLevel === m.level || r.short === m.rank || r.title === m.rank);
      return { ...m, rankId: match ? match.id : (ranks[ranks.length - 1]?.id || 'r-det1') };
    }
    return m;
  });
}

function getTicketRecipients() {
  const H = getHierarchy();
  const leaders = H.filter(x =>
    x.rankId === 'r-director' || x.rankId === 'r-supervisor' ||
    x.level === 3 || x.level === 4 ||
    /director|supervisor/i.test(x.rank || '')
  );
  if (leaders.length) {
    return leaders.map(x => ({
      id: `${x.rank} — ${x.name}`,
      rank: x.rank,
      name: x.name
    }));
  }
  return [
    { id: 'Detective Director — Nawaf Nasser', rank: 'Detective Director', name: 'Nawaf Nasser' },
    { id: 'Detective Supervisor — Jehad Basem', rank: 'Detective Supervisor', name: 'Jehad Basem' },
    { id: 'Detective Supervisor — Jubran Albeshre', rank: 'Detective Supervisor', name: 'Jubran Albeshre' }
  ];
}

// ---------- سجل نشاط الحسابات (روم خاص لكل حساب — للإدارة فقط) ----------
const MAX_ACTIVITY_LOGS = 800;
let selectedLogRoom = '__all__';

function logActivity(section, action, details = '', explicitUser = null) {
  const actor = explicitUser || me();
  if (!actor) return;
  const list = load('db_activity_logs');
  list.push({
    id: uid(),
    time: nowStr(),
    ts: Date.now(),
    user: actor.u,
    userName: actor.name,
    section,
    action,
    details: String(details || '').slice(0, 260)
  });
  const trimmed = list.length > MAX_ACTIVITY_LOGS ? list.slice(-MAX_ACTIVITY_LOGS) : list;
  save('db_activity_logs', trimmed);
}

// ---------- إشعارات Toast ----------
function toast(msg) {
  const box = $('#toastContainer');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

// ---------- الحسابات ----------
async function hash(p) {
  const data = new TextEncoder().encode('lspd-salt::' + p);
  if (crypto.subtle) {
    const b = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  let h = 5381;
  for (const c of data) h = ((h << 5) + h + c) >>> 0;
  return 'x' + h;
}
async function initUsers() {
  if (!load('users').length) {
    save('users', [{ u: 'admin', name: 'الإدارة', h: await hash('admin123'), role: 'admin' }]);
  }
  if (!localStorage.getItem('db_hierarchy')) {
    save('db_hierarchy', DEFAULT_HIERARCHY);
  }
}
const me = () => {
  const u = localStorage.getItem('db_me') || sessionStorage.getItem('me');
  if (u && !localStorage.getItem('db_me')) localStorage.setItem('db_me', u);
  return u ? load('users').find(x => x.u === u) || null : null;
};
const isAdmin = () => me()?.role === 'admin';
const canEdit = it => {
  const m = me();
  return !!m && (m.role === 'admin' || it.owner === m.u);
};
const ownsReport = (r, m) => {
  if (!m || !r) return false;
  if (m.role === 'admin') return true;
  if (r.owner === m.u) return true;
  if (r.investigator && r.investigator.trim().toLowerCase() === (m.name || '').trim().toLowerCase()) return true;
  return false;
};

// ---------- شاشة الدخول (Welcome Detective + صوت + خط متحرك + انتقال تلقائي بعد ثانيتين) ----------
let splashTimer = null;
let audioPlayed = false;

function playWelcomeAudio() {
  if (audioPlayed) return;
  const audio = $('#welcomeAudio');
  if (!audio) return;
  audio.volume = 1;
  audio.currentTime = 0;
  const p = audio.play();
  if (p && typeof p.then === 'function') {
    p.then(() => {
      audioPlayed = true;
    }).catch(() => {
      // المتصفح يمنع التشغيل التلقائي قبل التفاعل — سيعمل فور أول ضغطة
    });
  } else {
    audioPlayed = true;
  }
}

function enterPortal(fromAuto) {
  if (splashTimer) {
    clearTimeout(splashTimer);
    splashTimer = null;
  }
  if (!fromAuto) playWelcomeAudio();
  const splash = $('#splash');
  const shell = $('#appShell');
  if (shell) shell.classList.remove('is-locked');
  if (splash) {
    splash.classList.add('is-hidden');
    setTimeout(() => splash.remove(), 420);
  }
  sessionStorage.setItem('db_entered', '1');
  if (!me() && (!location.hash || location.hash === '#home')) {
    location.hash = '#login';
    route();
  }
}

if (sessionStorage.getItem('db_entered') === '1') {
  const sp = $('#splash');
  if (sp) sp.remove();
  const sh = $('#appShell');
  if (sh) sh.classList.remove('is-locked');
} else {
  const sp = $('#splash');
  if (sp) {
    playWelcomeAudio();
    const unlockAudio = () => {
      playWelcomeAudio();
      if (audioPlayed) {
        window.removeEventListener('pointerdown', unlockAudio);
        window.removeEventListener('keydown', unlockAudio);
      }
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    sp.onclick = () => enterPortal(false);
    splashTimer = setTimeout(() => enterPortal(true), 2000);
  }
}

// ---------- أزرار اللغة والمظهر ----------
document.querySelectorAll('#langSeg button').forEach(btn => {
  btn.onclick = () => {
    setLang(btn.dataset.lang);
    route();
  };
});
document.querySelectorAll('#themeSeg button').forEach(btn => {
  btn.onclick = () => {
    setTheme(btn.dataset.themeSet);
  };
});

// ---------- القائمة الجانبية (Icon Rail) والشريط العلوي ----------
function renderChrome(activePage) {
  const m = me();
  const mainGroup = $('#railMainGroup');
  const bottomGroup = $('#railBottomGroup');
  const authArea = $('#topbarAuthArea');

  const railLink = (hash, pageKey, icon, label, badgeCount = 0) => {
    const isActive = activePage === pageKey ||
      (pageKey === 'reports' && (activePage === 'new' || activePage === 'edit' || activePage === 'view')) ||
      (pageKey === 'tickets' && activePage === 'ticket');
    return `<a href="#${hash}" class="rail-btn ${isActive ? 'active' : ''}" data-p="${pageKey}">
      <span><i class="fa-solid ${icon}" aria-hidden="true"></i></span>
      <em>${label}</em>
      ${badgeCount > 0 ? `<span class="rail-badge">${badgeCount > 99 ? '99+' : badgeCount}</span>` : ''}
    </a>`;
  };

  const gsBtn = $('#globalSearchTrigger');
  if (gsBtn) {
    gsBtn.style.display = m ? 'inline-flex' : 'none';
    gsBtn.onclick = openGlobalSearch;
  }

  if (mainGroup) {
    if (!m) {
      // جميع الأقسام مخفية تماماً حتى يسجل الشخص دخوله
      mainGroup.innerHTML = '';
    } else {
      const canSee = k => isAdmin() || isSectionVisible(k);
      const openTicketsCount = load('db_tickets').filter(tk => tk.status !== 'closed' && (isAdmin() || (tk.owner === m.u && tk.ownerVisible !== false))).length;
      const pendingGangSubs = isAdmin() ? load('db_gang_submissions').filter(s => s.status === 'pending').length : 0;
      const activeWantedCount = load('db_wanted').filter(w => w.status !== 'captured').length;
      mainGroup.innerHTML =
        railLink('home', 'home', 'fa-house', t('navHome')) +
        (canSee('profile') ? railLink('profile', 'profile', 'fa-user-shield', t('navProfile')) : '') +
        (canSee('reports') ? railLink('reports', 'reports', 'fa-file-lines', t('navReports')) : '') +
        (canSee('reports') ? railLink('new', 'new', 'fa-file-circle-plus', t('navNewReport')) : '') +
        (canSee('tickets') ? railLink('tickets', 'tickets', 'fa-ticket', t('navTickets'), openTicketsCount) : '') +
        (canSee('hierarchy') ? railLink('hierarchy', 'hierarchy', 'fa-sitemap', t('navHierarchy')) : '') +
        (canSee('map') ? railLink('map', 'map', 'fa-skull-crossbones', t('navMap'), pendingGangSubs) : '') +
        (canSee('wanted') ? railLink('wanted', 'wanted', 'fa-bullhorn', t('navWanted'), activeWantedCount) : '') +
        (canSee('informants') ? railLink('informants', 'informants', 'fa-user-secret', t('navInformants')) : '') +
        (canSee('warrants') ? railLink('warrants', 'warrants', 'fa-gavel', t('navWarrants')) : '') +
        (canSee('surveillance') ? railLink('surveillance', 'surveillance', 'fa-binoculars', t('navSurveillance')) : '') +
        (canSee('protocol') ? railLink('protocol', 'protocol', 'fa-book-open', t('navProtocol')) : '') +
        (canSee('funds') ? railLink('funds', 'funds', 'fa-money-bill-transfer', t('navFunds')) : '') +
        (canSee('workflow') ? railLink('workflow', 'workflow', 'fa-diagram-project', t('navWorkflow')) : '') +
        (m.role === 'admin' ? railLink('logs', 'logs', 'fa-scroll', t('navLogs')) : '') +
        (m.role === 'admin' ? railLink('admin', 'admin', 'fa-gear', t('navAdmin')) : '');
    }
  }

  if (bottomGroup) {
    bottomGroup.innerHTML = m
      ? `<button type="button" class="rail-btn rail-logout" id="railLogoutBtn">
          <span><i class="fa-solid fa-power-off" aria-hidden="true"></i></span>
          <em>${t('navLogout')}</em>
        </button>`
      : `<a href="#login" class="rail-btn ${activePage === 'login' ? 'active' : ''}" data-p="login">
          <span><i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i></span>
          <em>${t('navLogin')}</em>
        </a>`;
  }

  if (authArea) {
    if (m) {
      authArea.innerHTML = `
        <a href="#profile" class="topbar-user-pill">
          <span class="topbar-user-dot"></span>
          <span>${esc(m.name)}</span>
          <span class="topbar-role-badge ${m.role === 'admin' ? 'is-admin' : ''}">
            ${m.role === 'admin' ? t('roleAdminShort') : t('roleUserShort')}
          </span>
        </a>`;
    } else {
      authArea.innerHTML = `
        <span class="topbar-mode-hint">${t('guestMode')}</span>
        <a href="#login" class="btn btn-primary btn-xs">
          <i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i>
          <span>${t('navLoginFull')}</span>
        </a>`;
    }
  }

  const lo = $('#railLogoutBtn');
  if (lo) {
    lo.onclick = () => {
      const cur = me();
      if (cur) logActivity('الحساب', 'تسجيل خروج', `@${cur.u}`, cur);
      localStorage.removeItem('db_me');
      sessionStorage.removeItem('me');
      toast(t('toastLoggedOut'));
      location.hash = '#login';
      route();
    };
  }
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
        c.width = im.width * k;
        c.height = im.height * k;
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
    document.querySelectorAll(`#pv-${id} .x`).forEach(x => {
      x.onclick = () => {
        list.splice(+x.dataset.i, 1);
        draw();
      };
    });
  };
  $('#in-' + id).onchange = async e => {
    for (const f of e.target.files) list.push(await readImg(f));
    e.target.value = '';
    draw();
  };
  draw();
}
const imgHtml = id => `
  <div class="file-drop">
    <input type="file" id="in-${id}" accept="image/*" multiple>
    <div class="previews" id="pv-${id}"></div>
  </div>`;

// ---------- بطاقة التقرير ----------
const reportCard = (r, opts = {}) => `
  <div class="item-card">
    <div class="item-card-top">
      <span class="tag"><i class="fa-solid fa-folder-open" aria-hidden="true"></i> ${esc(r.type)}</span>
      <span class="item-date">${esc(r.date || '')}</span>
    </div>
    <h3>${fancy(r.investigator)}</h3>
    <p>${esc((r.details || '').slice(0, 120))}${(r.details || '').length > 120 ? '...' : ''}</p>
    ${r.detailsImgs?.[0] ? `<img class="th" src="${r.detailsImgs[0]}" alt="">` : ''}
    <div class="item-actions">
      <a class="btn btn-primary btn-xs" href="#view/${r.id}">
        <i class="fa-solid fa-file-pdf" aria-hidden="true"></i>
        <span>${t('viewPdf')}</span>
      </a>
      ${canEdit(r) ? `
        <a class="btn btn-outline btn-xs" href="#edit/${r.id}">
          <i class="fa-solid fa-pen" aria-hidden="true"></i>
          <span>${t('edit')}</span>
        </a>
        <button type="button" class="btn btn-danger btn-xs" data-del="${r.id}">
          <i class="fa-solid fa-trash" aria-hidden="true"></i>
          <span>${t('del')}</span>
        </button>` : ''}
      ${opts.homeAdmin ? `
        <button type="button" class="btn btn-outline btn-xs" data-unfeature="${r.id}">
          <i class="fa-solid fa-eye-slash" aria-hidden="true"></i>
          <span>${t('homeRemoveFeatured')}</span>
        </button>` : ''}
    </div>
  </div>`;

// ---------- الصفحة الرئيسية (أحدث التحقيقات للإدارة فقط للإضافة والنشر) ----------
function home() {
  const R = load('reports');
  const featuredReports = R.filter(r => r.featured === true);
  const unfeaturedReports = R.filter(r => r.featured !== true);
  const C = load('db_cases');
  const H = getHierarchy();
  const m = me();
  const adminMode = isAdmin();

  const canSee = k => adminMode || isSectionVisible(k);
  const actionsHtml = m
    ? `
      ${canSee('profile') ? `<a class="btn btn-primary" href="#profile"><i class="fa-solid fa-user-shield" aria-hidden="true"></i><span>${t('profileTitle')}</span></a>` : ''}
      ${canSee('reports') ? `<a class="btn btn-outline" href="#new"><i class="fa-solid fa-file-circle-plus" aria-hidden="true"></i><span>${t('newReportBtn')}</span></a>` : ''}
      ${canSee('tickets') ? `<a class="btn btn-outline" href="#tickets"><i class="fa-solid fa-ticket" aria-hidden="true"></i><span>${t('ticketsTitle')}</span></a>` : ''}
      ${canSee('protocol') ? `<a class="btn btn-outline" href="#protocol"><i class="fa-solid fa-book-open" aria-hidden="true"></i><span dir="ltr">${t('protocolTitle')}</span></a>` : ''}
      ${canSee('funds') ? `<a class="btn btn-outline" href="#funds"><i class="fa-solid fa-money-bill-transfer" aria-hidden="true"></i><span dir="ltr">${t('fundsTitle')}</span></a>` : ''}
      ${canSee('workflow') ? `<a class="btn btn-outline" href="#workflow"><i class="fa-solid fa-diagram-project" aria-hidden="true"></i><span>${t('workflowTitle')}</span></a>` : ''}
      ${canSee('hierarchy') ? `<a class="btn btn-outline" href="#hierarchy"><i class="fa-solid fa-sitemap" aria-hidden="true"></i><span>${t('hierTitleOnly')}</span></a>` : ''}
      ${adminMode ? `<a class="btn btn-outline" href="#admin"><i class="fa-solid fa-gear" aria-hidden="true"></i><span>${t('adminTitle')}</span></a>` : ''}
    `
    : `<a class="btn btn-primary" href="#login"><i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i><span>${t('navLoginFull')}</span></a>`;

  return `
  <div class="welcome-stage">
    <div class="welcome-top">
      <div class="hero-tile">
        <div class="hero-bg" aria-hidden="true">
          <img class="hero-img hero-img-night" src="assets/detective-night.jpg" alt="" />
          <img class="hero-img hero-img-day" src="assets/detective-day.jpg" alt="" />
        </div>
        <div class="hero-shade" aria-hidden="true"></div>
        <span class="dispatch">
          <i class="dispatch-dot" aria-hidden="true"></i>
          <span>${t('dispatchMsg')}</span>
        </span>
        <div class="hero-content">
          <div class="welcome-logo-frame">
            <img src="${LOGO}" alt="Detective Bureau" class="welcome-logo" />
          </div>
          <div class="hero-text">
            <h1 class="welcome-title">${t('welcome')}</h1>
            <p class="welcome-subtitle">${t('subtitle')}</p>
          </div>
        </div>
      </div>

      <div class="welcome-actions">
        ${actionsHtml}
      </div>
    </div>

    <div class="welcome-stats-strip">
      <div class="stat-mini-card">
        <span class="stat-mini-label"><i class="fa-solid fa-file-lines" aria-hidden="true"></i> ${t('statReport')}</span>
        <strong class="stat-mini-val">${R.length}</strong>
      </div>
      <div class="stat-mini-card">
        <span class="stat-mini-label"><i class="fa-solid fa-briefcase" aria-hidden="true"></i> ${t('statCases')}</span>
        <strong class="stat-mini-val">${C.length}</strong>
      </div>
      <div class="stat-mini-card">
        <span class="stat-mini-label"><i class="fa-solid fa-sitemap" aria-hidden="true"></i> ${t('statHierarchy')}</span>
        <strong class="stat-mini-val">${H.length}</strong>
      </div>
      <div class="stat-mini-card">
        <span class="stat-mini-label"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> ${t('statStatus')}</span>
        <strong class="stat-mini-val" style="font-size:1.3rem;">${m ? esc(m.name) : t('statGuestVal')}</strong>
      </div>
    </div>

    <section class="panel-card" id="homeReportsPanel">
      <div class="panel-header">
        <h3><i class="fa-solid fa-folder-open" aria-hidden="true"></i> ${t('recentInvestigations')}</h3>
        ${adminMode ? `<a class="btn btn-primary btn-xs" href="#newHome"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${t('newReportBtn')}</a>` : `<span class="panel-tag">${featuredReports.length}</span>`}
      </div>
      ${adminMode ? `
        <form id="homeFeatureForm" class="header-actions" style="margin-bottom:16px;">
          <select name="reportId" class="compact-input" style="flex:1;min-width:240px;" required>
            <option value="">${unfeaturedReports.length ? t('homePickReportPh') : t('homeNoUnfeatured')}</option>
            ${unfeaturedReports.slice().reverse().map(r => `<option value="${r.id}">${esc(r.investigator)} — ${esc(r.type)} (${esc(r.date || '')})</option>`).join('')}
          </select>
          <button type="submit" class="btn btn-primary btn-sm" ${unfeaturedReports.length ? '' : 'disabled'}>
            <i class="fa-solid fa-bullhorn" aria-hidden="true"></i>
            <span>${t('homePublishBtn')}</span>
          </button>
        </form>` : ''}
      ${featuredReports.length
        ? `<div class="cards-grid">${featuredReports.slice().reverse().map(r => reportCard(r, { homeAdmin: adminMode })).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-folder-open" aria-hidden="true"></i><span>${t('noInvestigations')}</span></div>`}
    </section>
  </div>`;
}

function bindHome() {
  const ff = $('#homeFeatureForm');
  if (ff) {
    ff.onsubmit = e => {
      e.preventDefault();
      const id = new FormData(e.target).get('reportId');
      if (!id) return;
      const R = load('reports');
      const target = R.find(x => x.id === id);
      if (target) {
        target.featured = true;
        save('reports', R);
        toast(t('toastSaved'));
        route();
      }
    };
  }
  document.querySelectorAll('[data-unfeature]').forEach(btn => {
    btn.onclick = () => {
      const R = load('reports');
      const target = R.find(x => x.id === btn.dataset.unfeature);
      if (target) {
        target.featured = false;
        save('reports', R);
        toast(t('toastSaved'));
        route();
      }
    };
  });
}

// ---------- الملف الشخصي + ملف القضايا المستلمة + التحقيقات التي أجراها ----------
let activeProfileTab = 'cases';
let editingCaseId = null;

function resolveProfilePerson(targetKey) {
  const users = load('users');
  const H = getHierarchy();
  const m = me();
  if (!targetKey && m) {
    const hMatch = H.find(x => x.id === m.linkedHierarchyId || x.name.toLowerCase() === m.name.toLowerCase());
    return { key: m.u, name: m.name, username: m.u, rank: hMatch ? hMatch.rank : (m.role === 'admin' ? t('roleAdminShort') : t('roleUserShort')), isSelf: true };
  }
  const decoded = decodeURIComponent(targetKey || '');
  const hMatch = H.find(x => x.id === decoded || x.name.toLowerCase() === decoded.toLowerCase());
  const uMatch = users.find(x =>
    x.u === decoded ||
    (hMatch && x.linkedHierarchyId === hMatch.id) ||
    x.name.toLowerCase() === decoded.toLowerCase()
  );
  if (uMatch) {
    const h2 = hMatch || H.find(x => x.id === uMatch.linkedHierarchyId || x.name.toLowerCase() === uMatch.name.toLowerCase());
    return { key: uMatch.u, name: uMatch.name, username: uMatch.u, rank: h2 ? h2.rank : (uMatch.role === 'admin' ? t('roleAdminShort') : t('roleUserShort')), isSelf: !!m && m.u === uMatch.u };
  }
  if (hMatch) {
    return { key: 'name:' + hMatch.name.toLowerCase(), name: hMatch.name, username: '', rank: hMatch.rank, isSelf: !!m && m.name.toLowerCase() === hMatch.name.toLowerCase() };
  }
  return m
    ? { key: m.u, name: m.name, username: m.u, rank: m.role === 'admin' ? t('roleAdminShort') : t('roleUserShort'), isSelf: true }
    : null;
}

function caseStatusTag(st) {
  if (st === 'closed') return `<span class="tag tag-green"><i class="fa-solid fa-circle-check"></i> ${t('caseStatusClosed')}</span>`;
  if (st === 'referred') return `<span class="tag tag-amber"><i class="fa-solid fa-share"></i> ${t('caseStatusReferred')}</span>`;
  return `<span class="tag"><i class="fa-solid fa-magnifying-glass"></i> ${t('caseStatusOpen')}</span>`;
}

function profilePage(targetKey) {
  const person = resolveProfilePerson(targetKey);
  if (!person) return login();
  const m = me();
  const canManageCases = !!m && (isAdmin() || person.isSelf);

  const allCases = load('db_cases');
  const personCases = allCases.filter(c =>
    c.personKey === person.key ||
    (c.personName && c.personName.toLowerCase() === person.name.toLowerCase())
  );

  const allReports = load('reports');
  const personReports = allReports.filter(r =>
    ((person.username && r.owner === person.username) ||
    (r.investigator && r.investigator.trim().toLowerCase() === person.name.trim().toLowerCase())) &&
    (r.featured || ownsReport(r, m))
  );

  const editObj = editingCaseId ? personCases.find(c => c.id === editingCaseId) : null;

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('profileTitle')}</span>
      </div>
      <h2 class="page-title">${t('profileTitle')}</h2>
    </div>
    ${m ? `<div class="header-actions"><a class="btn btn-primary btn-sm" href="#new"><i class="fa-solid fa-file-circle-plus"></i> ${t('newReportBtn')}</a></div>` : ''}
  </div>

  <div class="pf-hero">
    <div class="pf-hero-glow" aria-hidden="true"></div>
    <div class="pf-avatar">${esc(initials(person.name))}</div>
    <div class="pf-identity">
      <span class="pf-kicker" dir="ltr">LSPD • DETECTIVE BUREAU FILE</span>
      <h2 class="pf-name">${esc(person.name)}</h2>
      <div class="pf-chips">
        <span class="tag"><i class="fa-solid fa-shield-halved"></i> ${esc(person.rank)}</span>
        ${person.username ? `<span class="tag tag-muted" dir="ltr">@${esc(person.username)}</span>` : ''}
        <span class="tag tag-green"><i class="fa-solid fa-briefcase"></i> ${t('statMyCases')}: ${personCases.length}</span>
        <span class="tag"><i class="fa-solid fa-file-lines"></i> ${t('statMyReports')}: ${personReports.length}</span>
      </div>
    </div>
  </div>

  <div class="pf-tabs" role="tablist">
    <button type="button" class="pf-tab ${activeProfileTab === 'cases' ? 'active' : ''}" data-pftab="cases">
      <i class="fa-solid fa-briefcase" aria-hidden="true"></i>
      <span>${t('profileCasesTab')} (${personCases.length})</span>
    </button>
    <button type="button" class="pf-tab ${activeProfileTab === 'reports' ? 'active' : ''}" data-pftab="reports">
      <i class="fa-solid fa-file-lines" aria-hidden="true"></i>
      <span>${t('profileInvestigationsTab')} (${personReports.length})</span>
    </button>
  </div>

  ${activeProfileTab === 'cases' ? `
    <div class="${canManageCases ? 'workspace-grid' : ''}">
      ${canManageCases ? `
        <div class="panel-card">
          <div class="panel-header">
            <h3><i class="fa-solid fa-folder-plus" aria-hidden="true"></i> ${editObj ? t('editCaseTitle') : t('addCaseTitle')}</h3>
          </div>
          <form id="caseForm" class="styled-form">
            <div class="form-group">
              <label>${t('caseTitle')}</label>
              <input type="text" name="title" required value="${esc(editObj?.title || '')}" placeholder="${t('caseTitlePh')}" />
            </div>
            <div class="form-row-2">
              <div class="form-group">
                <label>${t('caseCode')}</label>
                <input type="text" name="code" required value="${esc(editObj?.code || '')}" placeholder="${t('caseCodePh')}" />
              </div>
              <div class="form-group">
                <label>${t('caseStatus')}</label>
                <select name="status">
                  <option value="open" ${(!editObj || editObj.status === 'open') ? 'selected' : ''}>${t('caseStatusOpen')}</option>
                  <option value="referred" ${editObj?.status === 'referred' ? 'selected' : ''}>${t('caseStatusReferred')}</option>
                  <option value="closed" ${editObj?.status === 'closed' ? 'selected' : ''}>${t('caseStatusClosed')}</option>
                </select>
              </div>
            </div>
            <div class="form-group">
              <label>${t('caseSuspects')}</label>
              <input type="text" name="suspects" value="${esc(editObj?.suspects || '')}" />
            </div>
            <div class="form-group">
              <label>${t('caseNotes')}</label>
              <textarea name="notes">${esc(editObj?.notes || '')}</textarea>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary">
                <i class="fa-solid fa-floppy-disk"></i>
                <span>${t('saveCase')}</span>
              </button>
              ${editObj ? `<button type="button" id="cancelEditCaseBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
            </div>
          </form>
        </div>` : ''}

      <div class="panel-card">
        <div class="panel-header">
          <h3><i class="fa-solid fa-briefcase" aria-hidden="true"></i> ${t('profileCasesTab')}</h3>
          <span class="panel-tag">${personCases.length}</span>
        </div>
        ${personCases.length
          ? `<div class="cards-grid">${personCases.slice().reverse().map(c => `
              <div class="item-card">
                <div class="item-card-top">
                  ${caseStatusTag(c.status)}
                  <span class="item-date">${esc(c.date || '')}</span>
                </div>
                <h3>${esc(c.title)}</h3>
                <div class="item-date" style="color:var(--accent-bright);font-weight:800;">${esc(c.code)}</div>
                ${c.suspects ? `<p><strong>${t('relatedPeopleShort')}:</strong> ${esc(c.suspects)}</p>` : ''}
                ${c.notes ? `<p>${esc(c.notes)}</p>` : ''}
                ${canManageCases ? `
                  <div class="item-actions">
                    <button type="button" class="btn btn-outline btn-xs" data-editcase="${c.id}"><i class="fa-solid fa-pen"></i> ${t('edit')}</button>
                    <button type="button" class="btn btn-danger btn-xs" data-delcase="${c.id}"><i class="fa-solid fa-trash"></i> ${t('del')}</button>
                  </div>` : ''}
              </div>`).join('')}</div>`
          : `<div class="empty-state"><i class="fa-solid fa-briefcase" aria-hidden="true"></i><span>${t('noCases')}</span></div>`}
      </div>
    </div>
  ` : `
    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-file-lines" aria-hidden="true"></i> ${t('profileInvestigationsTab')}</h3>
        <span class="panel-tag">${personReports.length}</span>
      </div>
      ${personReports.length
        ? `<div class="cards-grid">${personReports.slice().reverse().map(reportCard).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-folder-open" aria-hidden="true"></i><span>${t('noInvestigations')}</span></div>`}
    </div>
  `}`;
}

function bindProfile(targetKey) {
  const person = resolveProfilePerson(targetKey);
  if (!person) return;

  document.querySelectorAll('[data-pftab]').forEach(btn => {
    btn.onclick = () => {
      activeProfileTab = btn.dataset.pftab;
      editingCaseId = null;
      route();
    };
  });

  const cf = $('#caseForm');
  if (cf) {
    cf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const list = load('db_cases');
      if (editingCaseId) {
        const target = list.find(x => x.id === editingCaseId);
        if (target) Object.assign(target, f);
        editingCaseId = null;
      } else {
        list.push({
          id: uid(),
          personKey: person.key,
          personName: person.name,
          owner: me().u,
          date: new Date().toLocaleDateString('ar-SA'),
          ...f
        });
      }
      save('db_cases', list);
      logActivity('القضايا', editingCaseId ? 'تعديل قضية' : 'إضافة قضية', `${f.title} (${f.code})`);
      toast(t('toastSaved'));
      route();
    };
  }

  const cancelBtn = $('#cancelEditCaseBtn');
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      editingCaseId = null;
      route();
    };
  }

  document.querySelectorAll('[data-editcase]').forEach(b => {
    b.onclick = () => {
      editingCaseId = b.dataset.editcase;
      route();
    };
  });

  document.querySelectorAll('[data-delcase]').forEach(b => {
    b.onclick = () => {
      if (confirm(t('confirmDelCase'))) {
        createBackupSnapshot(t('backupPreDelete'));
        save('db_cases', load('db_cases').filter(x => x.id !== b.dataset.delcase));
        toast(t('toastDeleted'));
        route();
      }
    };
  });
}

// ---------- قسم التذاكر ولوقات التذاكر (للمسجلين فقط) ----------
let activeTicketsTab = 'list';
let selectedTicketId = null;
let tkNewMediaDraft = [];
let tkReplyMediaDraft = [];

function renderTicketMedia(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return `<div class="tk-media-grid">${list.map(m =>
    m.type === 'video'
      ? `<video class="tk-media-video" src="${esc(m.url)}" controls playsinline preload="metadata"></video>`
      : `<img class="tk-media-img" src="${esc(m.url)}" data-zoomsrc="${esc(m.url)}" alt="" title="${t('lbClickHint')}" />`
  ).join('')}</div>`;
}

function renderMediaDraftPreviews(list, prefix) {
  if (!list.length) return '';
  return `<div class="previews">${list.map((m, i) => `
    <div class="pv">
      ${m.type === 'video'
        ? `<video src="${esc(m.url)}" style="width:104px;height:82px;object-fit:cover;border-radius:10px;border:1px solid var(--border-subtle);background:#000;"></video>`
        : `<img src="${esc(m.url)}" alt="" />`}
      <span class="x" data-rmmedia="${prefix}:${i}">×</span>
    </div>`).join('')}</div>`;
}

function ticketStatusBadge(st) {
  if (st === 'closed') return `<span class="tag tag-muted"><i class="fa-solid fa-lock"></i> ${t('ticketStatusClosed')}</span>`;
  if (st === 'review') return `<span class="tag tag-amber"><i class="fa-solid fa-clock"></i> ${t('ticketStatusReview')}</span>`;
  return `<span class="tag tag-green"><i class="fa-solid fa-circle-dot"></i> ${t('ticketStatusOpen')}</span>`;
}

function ticketPrioBadge(pr) {
  if (pr === 'urgent') return `<span class="tag tag-red">${t('prioUrgent')}</span>`;
  if (pr === 'high') return `<span class="tag tag-amber">${t('prioHigh')}</span>`;
  return `<span class="tag">${t('prioNormal')}</span>`;
}

function ticketsPage() {
  const m = me();
  if (!m) return login();
  const adminMode = isAdmin();

  const recipients = getTicketRecipients();
  const allTickets = load('db_tickets');
  // الإدارة ترى كل التذاكر (بما فيها المغلقة)، والمحقق لا يرى إلا تذاكره المفتوحة وغير المخفية عنه
  const visibleTickets = adminMode
    ? allTickets
    : allTickets.filter(tk => tk.owner === m.u && tk.status !== 'closed' && tk.ownerVisible !== false);

  const selected = selectedTicketId ? visibleTickets.find(x => x.id === selectedTicketId) : null;

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('navTickets')}</span>
      </div>
      <h2 class="page-title">${t('ticketsTitle')}</h2>
    </div>
  </div>

  <div class="workspace-grid">
    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-plus-circle" aria-hidden="true"></i> ${t('openTicketTitle')}</h3>
      </div>
      <form id="ticketForm" class="styled-form">
        <div class="form-group">
          <label>${t('ticketTo')}</label>
          <select name="recipient" required>
            ${recipients.map(r => `<option value="${esc(r.id)}">${esc(r.rank)} — ${esc(r.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('ticketSubject')}</label>
            <input type="text" name="subject" required placeholder="${t('ticketSubjectPh')}" />
          </div>
          <div class="form-group">
            <label>${t('ticketPriority')}</label>
            <select name="priority">
              <option value="normal">${t('prioNormal')}</option>
              <option value="high">${t('prioHigh')}</option>
              <option value="urgent">${t('prioUrgent')}</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>${t('ticketBody')}</label>
          <textarea name="body" required></textarea>
        </div>
        <div class="form-group">
          <label><i class="fa-solid fa-photo-film" style="color:var(--accent-bright);"></i> ${t('ticketAttachMedia')}</label>
          <div class="file-drop">
            <input type="file" id="tkNewMediaInput" accept="image/*,video/*" multiple />
            <div id="tkNewMediaPreview">${renderMediaDraftPreviews(tkNewMediaDraft, 'new')}</div>
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary btn-full">
            <i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
            <span>${t('ticketSubmit')}</span>
          </button>
        </div>
      </form>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-inbox" aria-hidden="true"></i> ${t('ticketsListTitle')}</h3>
        <span class="panel-tag">${visibleTickets.length}</span>
      </div>
      ${visibleTickets.length
        ? `<div class="tk-log-list">${visibleTickets.slice().reverse().map(tk => `
            <div class="item-card" style="padding:14px;cursor:pointer;${selected && selected.id === tk.id ? 'border-color:var(--accent-bright);box-shadow:0 0 0 1px var(--accent-bright);' : ''}" data-opentk="${tk.id}">
              <div class="item-card-top">
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                  <span class="tag tag-muted" dir="ltr">${esc(tk.code)}</span>
                  ${ticketStatusBadge(tk.status)}
                  ${ticketPrioBadge(tk.priority)}
                </div>
                <span class="item-date">${esc(tk.createdAt)}</span>
              </div>
              <h3 style="font-size:1.02rem;">${esc(tk.subject)}</h3>
              <div class="tk-log-meta">
                <strong>${t('ticketRecipientLabel')}:</strong> <span dir="ltr">${esc(tk.recipient)}</span> •
                <strong>${t('ticketCreatedBy')}:</strong> ${esc(tk.ownerName)}
              </div>
            </div>`).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-ticket" aria-hidden="true"></i><span>${t('noTickets')}</span></div>`}
    </div>
  </div>

  ${selected ? `
    <div class="panel-card" style="margin-top:20px;" id="ticketDetailPanel">
      <div class="panel-header">
        <div>
          <h3><i class="fa-solid fa-comments" aria-hidden="true"></i> <span dir="ltr">${esc(selected.code)}</span> — ${esc(selected.subject)}</h3>
          <div class="tk-log-meta" style="margin-top:4px;">
            ${t('ticketRecipientLabel')}: <strong dir="ltr">${esc(selected.recipient)}</strong> • ${t('ticketCreatedBy')}: <strong>${esc(selected.ownerName)}</strong>
          </div>
        </div>
        <div class="header-actions">
          ${ticketStatusBadge(selected.status)}
          ${adminMode ? `
            <span class="tag ${selected.ownerVisible === false || selected.status === 'closed' ? 'tag-muted' : 'tag-green'}">
              <i class="fa-solid ${selected.ownerVisible === false || selected.status === 'closed' ? 'fa-eye-slash' : 'fa-eye'}"></i>
              ${selected.ownerVisible === false || selected.status === 'closed' ? t('ticketHiddenFromOwner') : t('ticketVisibleToOwner')}
            </span>
            <button type="button" class="btn btn-outline btn-xs" id="tkToggleVisBtn">
              <i class="fa-solid ${selected.ownerVisible === false ? 'fa-eye' : 'fa-eye-slash'}"></i>
              <span>${selected.ownerVisible === false ? t('ticketShowOwnerBtn') : t('ticketHideOwnerBtn')}</span>
            </button>
            <button type="button" class="btn btn-outline btn-xs" id="tkRenameBtn">
              <i class="fa-solid fa-pen"></i>
              <span>${t('ticketRename')}</span>
            </button>
          ` : ''}
          ${selected.status !== 'closed'
            ? `${adminMode ? `<button type="button" class="btn btn-outline btn-xs" id="tkReviewBtn">${t('ticketStatusReview')}</button>` : ''}
               <button type="button" class="btn btn-danger btn-xs" id="tkCloseBtn"><i class="fa-solid fa-lock"></i> ${t('ticketClose')}</button>`
            : (adminMode ? `<button type="button" class="btn btn-primary btn-xs" id="tkReopenBtn"><i class="fa-solid fa-lock-open"></i> ${t('ticketReopen')}</button>` : '')}
        </div>
      </div>

      <div class="tk-thread">
        ${(selected.messages || []).map(msg => `
          <div class="tk-msg ${msg.isAdmin ? 'is-staff' : ''}">
            <div class="tk-msg-head">
              <strong>${esc(msg.sender)}</strong>
              <span class="item-date">${esc(msg.time)}</span>
            </div>
            ${msg.text ? `<p class="tk-msg-body">${esc(msg.text)}</p>` : ''}
            ${renderTicketMedia(msg.media)}
          </div>`).join('')}
      </div>

      ${selected.status !== 'closed' ? `
        <form id="tkReplyForm" class="styled-form" style="margin-top:10px;">
          <div class="form-group">
            <textarea name="reply" placeholder="${t('ticketReplyPh')}" style="min-height:80px;"></textarea>
          </div>
          <div class="form-group">
            <label><i class="fa-solid fa-photo-film" style="color:var(--accent-bright);"></i> ${t('ticketAttachMedia')}</label>
            <div class="file-drop">
              <input type="file" id="tkReplyMediaInput" accept="image/*,video/*" multiple />
              <div id="tkReplyMediaPreview">${renderMediaDraftPreviews(tkReplyMediaDraft, 'reply')}</div>
            </div>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-reply"></i> ${t('ticketSendReply')}</button>
          </div>
        </form>` : ''}
    </div>` : ''}`;
}

function renderTicketLogsRows(logs) {
  if (!logs.length) {
    return `<div class="empty-state"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>${t('noTicketLogs')}</span></div>`;
  }
  return `<div class="tk-log-list">${logs.map(lg => `
    <div class="tk-log-row">
      <div class="tk-log-main">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="tag tag-muted" dir="ltr">${esc(lg.ticketId)}</span>
          <strong>${esc(lg.action)}</strong>
          ${ticketStatusBadge(lg.status)}
        </div>
        <span class="tk-log-meta">
          ${esc(lg.ticketSubject)} • ${esc(lg.actor)} • <span dir="ltr">${esc(lg.recipient)}</span>
          ${lg.note ? ' — ' + esc(lg.note) : ''}
        </span>
      </div>
      <span class="item-date">${esc(lg.time)}</span>
    </div>`).join('')}</div>`;
}

function bindTickets() {
  const m = me();
  if (!m) return;

  document.querySelectorAll('[data-tktab]').forEach(btn => {
    btn.onclick = () => {
      activeTicketsTab = btn.dataset.tktab;
      route();
    };
  });

  const bindMediaPicker = (inputId, previewId, draftArr, prefix) => {
    const inp = $(inputId);
    const pv = $(previewId);
    const draw = () => {
      if (!pv) return;
      pv.innerHTML = renderMediaDraftPreviews(draftArr, prefix);
      pv.querySelectorAll('[data-rmmedia]').forEach(x => {
        x.onclick = () => {
          const idx = Number(x.dataset.rmmedia.split(':')[1]);
          draftArr.splice(idx, 1);
          draw();
        };
      });
    };
    draw();
    if (inp) {
      inp.onchange = async e => {
        const files = [...(e.target.files || [])];
        if (!files.length) return;
        toast(t('ticketUploading'));
        for (const f of files) {
          const uploaded = await uploadTicketMedia(f);
          if (uploaded) draftArr.push(uploaded);
        }
        e.target.value = '';
        draw();
      };
    }
  };
  bindMediaPicker('#tkNewMediaInput', '#tkNewMediaPreview', tkNewMediaDraft, 'new');
  bindMediaPicker('#tkReplyMediaInput', '#tkReplyMediaPreview', tkReplyMediaDraft, 'reply');

  const tf = $('#ticketForm');
  if (tf) {
    tf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const list = load('db_tickets');
      const code = 'TK-' + String(list.length + 101);
      const time = nowStr();
      const tk = {
        id: uid(),
        code,
        owner: m.u,
        ownerName: m.name,
        recipient: f.recipient,
        subject: f.subject.trim(),
        priority: f.priority,
        status: 'open',
        ownerVisible: true,
        createdAt: time,
        messages: [{ sender: m.name, isAdmin: isAdmin(), time, text: f.body.trim(), media: [...tkNewMediaDraft] }],
        logs: [{ time, actor: m.name, action: t('logOpened'), note: f.recipient }]
      };
      tkNewMediaDraft = [];
      list.push(tk);
      save('db_tickets', list);
      logActivity('التذاكر', 'فتح تذكرة جديدة', `${tk.code} — ${tk.subject} (إلى: ${tk.recipient})`);
      selectedTicketId = tk.id;
      toast(t('toastTicketCreated'));
      route();
    };
  }

  document.querySelectorAll('[data-opentk]').forEach(el => {
    el.onclick = () => {
      selectedTicketId = el.dataset.opentk;
      tkReplyMediaDraft = [];
      route();
      setTimeout(() => $('#ticketDetailPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    };
  });

  const rf = $('#tkReplyForm');
  if (rf && selectedTicketId) {
    rf.onsubmit = e => {
      e.preventDefault();
      const txt = (new FormData(e.target).get('reply') || '').trim();
      if (!txt && !tkReplyMediaDraft.length) return;
      const list = load('db_tickets');
      const tk = list.find(x => x.id === selectedTicketId);
      if (!tk) return;
      const time = nowStr();
      tk.messages.push({ sender: m.name, isAdmin: isAdmin(), time, text: txt, media: [...tkReplyMediaDraft] });
      tk.logs.push({ time, actor: m.name, action: t('logReply'), note: txt.slice(0, 70) });
      tkReplyMediaDraft = [];
      save('db_tickets', list);
      logActivity('التذاكر', 'رد على تذكرة', `${tk.code} — ${txt.slice(0, 80) || 'مرفق وسائط'}`);
      toast(t('toastReplyAdded'));
      route();
    };
  }

  const updateTkStatus = (newStatus, logKey) => {
    const list = load('db_tickets');
    const tk = list.find(x => x.id === selectedTicketId);
    if (!tk) return;
    tk.status = newStatus;
    if (newStatus === 'closed') {
      tk.ownerVisible = false;
      if (!isAdmin()) selectedTicketId = null;
    }
    tk.logs = tk.logs || [];
    tk.logs.push({ time: nowStr(), actor: m.name, action: t(logKey), note: '' });
    save('db_tickets', list);
    logActivity('التذاكر', t(logKey), `${tk.code} — ${tk.subject}`);
    toast(t('toastSaved'));
    route();
  };

  if ($('#tkCloseBtn')) $('#tkCloseBtn').onclick = () => updateTkStatus('closed', 'logClosed');
  if ($('#tkReopenBtn')) $('#tkReopenBtn').onclick = () => updateTkStatus('open', 'logReopened');
  if ($('#tkReviewBtn')) $('#tkReviewBtn').onclick = () => updateTkStatus('review', 'logReview');
  if ($('#tkToggleVisBtn') && isAdmin()) {
    $('#tkToggleVisBtn').onclick = () => {
      const list = load('db_tickets');
      const tk = list.find(x => x.id === selectedTicketId);
      if (!tk) return;
      tk.ownerVisible = tk.ownerVisible === false ? true : false;
      if (tk.ownerVisible && tk.status === 'closed') tk.status = 'open';
      save('db_tickets', list);
      toast(t('toastSaved'));
      route();
    };
  }
  if ($('#tkRenameBtn') && isAdmin()) {
    $('#tkRenameBtn').onclick = () => {
      const list = load('db_tickets');
      const tk = list.find(x => x.id === selectedTicketId);
      if (!tk) return;
      const newName = prompt(t('ticketRenamePrompt'), tk.subject);
      if (!newName || !newName.trim()) return;
      tk.subject = newName.trim();
      save('db_tickets', list);
      toast(t('toastSaved'));
      route();
    };
  }

  const logSearch = $('#tkLogsSearch');
  if (logSearch) {
    logSearch.oninput = () => {
      const q = logSearch.value.trim().toLowerCase();
      const allTickets = load('db_tickets');
      const visibleTickets = isAdmin()
        ? allTickets
        : allTickets.filter(tk => tk.owner === m.u || (tk.recipient || '').toLowerCase().includes(m.name.toLowerCase()));
      const logs = [];
      visibleTickets.forEach(tk => {
        (tk.logs || []).forEach(lg => {
          logs.push({ ticketId: tk.code, ticketSubject: tk.subject, recipient: tk.recipient, status: tk.status, ...lg });
        });
      });
      const filtered = logs.reverse().filter(lg =>
        !q ||
        lg.ticketId.toLowerCase().includes(q) ||
        lg.ticketSubject.toLowerCase().includes(q) ||
        lg.actor.toLowerCase().includes(q) ||
        lg.action.toLowerCase().includes(q) ||
        lg.recipient.toLowerCase().includes(q) ||
        (lg.note || '').toLowerCase().includes(q)
      );
      $('#tkLogsContainer').innerHTML = renderTicketLogsRows(filtered);
    };
  }
}

// ---------- التسلسل الإداري المطور (نفس تصميم الصورة + صور عسكرية + ترتيب وإضافة رتب) ----------
let editingHierId = null;
let selectedHierAvatar = 'm1';

function hierCardHtml(mb, rk, adminMode, isChief) {
  const badges = (mb.badges || '').split(/[,،]/).map(s => s.trim()).filter(Boolean);
  const tierClass = isChief ? 'is-chief' : `is-${rk.tier || 'detective'}`;
  const showVerified = isChief || rk.tier === 'command' || rk.tier === 'director';
  return `
  <div class="hier-card ${tierClass}">
    <img src="${esc(getAvatarSrc(mb.avatar))}" alt="${esc(mb.name)}" class="hier-avatar" />
    <div class="hier-info">
      <div class="hier-name" dir="ltr">
        <span>${esc(mb.name)}</span>
        ${showVerified ? '<i class="fa-solid fa-circle-check hier-verified" aria-hidden="true"></i>' : ''}
      </div>
      <div class="hier-role" dir="ltr">${esc(rk.short || rk.title)}</div>
      ${mb.sub ? `<div class="hier-sub">${esc(mb.sub)}</div>` : ''}
      ${badges.length ? `<div class="hier-badges">${badges.map(b => `<span class="hier-badge">${esc(b)}</span>`).join('')}</div>` : ''}
      ${mb.discord ? `
        <button type="button" class="hier-discord-btn" data-copydiscord="${esc(mb.discord)}" dir="ltr">
          <i class="fa-regular fa-copy" aria-hidden="true"></i>
          <span>${esc(mb.discord)}</span>
        </button>` : ''}
    </div>
    ${adminMode ? `
      <div class="hier-card-admin">
        <button type="button" class="btn btn-outline btn-xs" data-edith="${mb.id}" title="${t('edit')}">
          <i class="fa-solid fa-pen" aria-hidden="true"></i>
        </button>
        <button type="button" class="btn btn-danger btn-xs" data-delh="${mb.id}" title="${t('del')}">
          <i class="fa-solid fa-trash" aria-hidden="true"></i>
        </button>
      </div>` : ''}
  </div>`;
}

function hierarchyPage() {
  const ranks = getRanks();
  const H = getHierarchy();
  const adminMode = isAdmin();
  const editObj = editingHierId ? H.find(x => x.id === editingHierId) : null;
  if (editObj && !selectedHierAvatar) selectedHierAvatar = editObj.avatar || 'm1';

  const firstRank = ranks[0];
  const restRanks = ranks.slice(1);
  const chiefMembers = firstRank ? H.filter(x => x.rankId === firstRank.id) : [];

  const boardHtml = `
  <div class="hier-board">
    <div class="hier-top-bar">
      <div class="hier-top-title">
        <h2>${t('hierTitleOnly')}</h2>
        <span class="hier-top-kicker" dir="ltr"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> ADMINISTRATIVE HIERARCHY</span>
      </div>
      <span class="hier-copy-hint">${t('hierCopyHint')}</span>
    </div>

    ${firstRank ? `
      <div class="hier-chief-wrap">
        <span class="hier-pill is-chief"><i class="fa-solid fa-crown" aria-hidden="true"></i> ${esc(firstRank.title)}</span>
        ${chiefMembers.length
          ? chiefMembers.map(mb => hierCardHtml(mb, firstRank, adminMode, true)).join('')
          : `<div class="hier-card is-chief" style="opacity:.7;border-style:dashed;"><span class="tree-node-empty">${t('rankVacant')}</span></div>`}
      </div>
      <hr class="hier-divider" />` : ''}

    ${restRanks.map(rk => {
      const members = H.filter(x => x.rankId === rk.id);
      return `
      <div class="hier-group">
        <span class="hier-pill is-${rk.tier || 'detective'}">
          <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
          <span>${esc(rk.title)} (${members.length})</span>
        </span>
        ${members.length
          ? `<div class="hier-grid">${members.map(mb => hierCardHtml(mb, rk, adminMode, false)).join('')}</div>`
          : `<div class="empty-state" style="padding:18px;"><span>${t('rankVacant')}</span></div>`}
      </div>`;
    }).join('')}
  </div>`;

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('hierTitleOnly')}</span>
      </div>
      <h2 class="page-title">${t('hierTitleOnly')}</h2>
    </div>
    ${adminMode ? `
      <div class="header-actions">
        <button type="button" id="resetHierarchyBtn" class="btn btn-outline btn-sm">
          <i class="fa-solid fa-rotate-left" aria-hidden="true"></i>
          <span>${t('hierarchyReset')}</span>
        </button>
      </div>` : ''}
  </div>

  <div class="panel-card" style="margin-bottom:20px;">
    ${boardHtml}
  </div>

  ${adminMode ? `
  <div class="workspace-grid">
    <!-- إضافة / تعديل عضو -->
    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-user-plus" aria-hidden="true"></i> ${editObj ? t('hierEditMember') : t('hierarchyAddTitle')}</h3>
      </div>
      <form id="hierarchyForm" class="styled-form">
        <div class="form-group">
          <label>${t('hierarchyRank')}</label>
          <select name="rankId" dir="ltr" required>
            ${ranks.map(rk => `<option value="${esc(rk.id)}" ${editObj && editObj.rankId === rk.id ? 'selected' : ''}>${esc(rk.title)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>${t('hierarchyName')}</label>
          <select name="accountUser" id="hierarchyAccountSelect">
            <option value="">${t('hierarchySelectAcc')}</option>
            ${load('users').map(u => `<option value="${esc(u.u)}" data-uname="${esc(u.name)}">${esc(u.name)} (@${esc(u.u)})</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>${t('hierarchyCustomOpt')}</label>
          <input type="text" name="name" id="hierarchyCustomName" dir="ltr" value="${esc(editObj?.name || '')}" placeholder="${t('hierarchyCustomPh')}" />
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('hierDiscordOpt')}</label>
            <input type="text" name="discord" dir="ltr" value="${esc(editObj?.discord || '')}" placeholder="743681615368..." />
          </div>
          <div class="form-group">
            <label>${t('hierSubOpt')}</label>
            <input type="text" name="sub" value="${esc(editObj?.sub || '')}" />
          </div>
        </div>
        <div class="form-group">
          <label>${t('hierBadgesOpt')}</label>
          <input type="text" name="badges" dir="ltr" value="${esc(editObj?.badges || '')}" placeholder="HC, FTO, DB..." />
        </div>
        <div class="form-group">
          <label>${t('hierAvatarLabel')}</label>
          <div class="avatar-picker-grid" id="hierAvatarGrid">
            ${POLICE_AVATARS.map(av => `
              <button type="button" class="avatar-opt ${selectedHierAvatar === av.id ? 'selected' : ''}" data-pickav="${av.id}">
                <img src="${av.src}" alt="${esc(av.label)}" />
                <span>${esc(av.label)}</span>
              </button>`).join('')}
          </div>
          <div style="margin-top:8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <label class="btn btn-outline btn-xs" for="hierCustomAvatarFile" style="cursor:pointer;">
              <i class="fa-solid fa-upload"></i> ${t('hierUploadAvatar')}
              <input type="file" id="hierCustomAvatarFile" accept="image/*" hidden />
            </label>
            <img id="hierAvatarPreview" src="${esc(getAvatarSrc(selectedHierAvatar))}" alt="" style="width:42px;height:42px;border-radius:50%;object-fit:cover;border:2px solid var(--accent);" />
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">
            <i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>
            <span>${editObj ? t('save') : t('hierarchyAddBtn')}</span>
          </button>
          ${editObj ? `<button type="button" id="cancelEditHierBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
        </div>
      </form>
    </div>

    <!-- إدارة وترتيب الرتب -->
    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-layer-group" aria-hidden="true"></i> ${t('hierRanksMgrTitle')}</h3>
        <span class="panel-tag">${ranks.length}</span>
      </div>
      <div class="rank-mgr-list">
        ${ranks.map((rk, i) => `
          <div class="rank-mgr-row">
            <div class="rank-mgr-title">
              <span class="rank-mgr-num">${i + 1}</span>
              <span dir="ltr">${esc(rk.title)}</span>
            </div>
            <div class="header-actions">
              <button type="button" class="btn btn-outline btn-xs" data-rankup="${i}" ${i === 0 ? 'disabled' : ''} title="Up">
                <i class="fa-solid fa-arrow-up"></i>
              </button>
              <button type="button" class="btn btn-outline btn-xs" data-rankdown="${i}" ${i === ranks.length - 1 ? 'disabled' : ''} title="Down">
                <i class="fa-solid fa-arrow-down"></i>
              </button>
              ${ranks.length > 1 ? `
                <button type="button" class="btn btn-danger btn-xs" data-delrank="${esc(rk.id)}" title="${t('del')}">
                  <i class="fa-solid fa-trash"></i>
                </button>` : ''}
            </div>
          </div>`).join('')}
      </div>

      <form id="addRankForm" class="styled-form" style="padding-top:12px;border-top:1px dashed var(--border-subtle);">
        <div class="form-group">
          <label>${t('hierNewRankName')}</label>
          <input type="text" name="title" dir="ltr" required placeholder="${t('hierNewRankPh')}" />
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('hierNewRankPos')}</label>
            <select name="insertIdx">
              <option value="0">${t('hierPosFirst')}</option>
              ${ranks.map((rk, idx) => `<option value="${idx + 1}" ${idx === ranks.length - 1 ? 'selected' : ''}>${t('hierPosAfter')}: ${esc(rk.short || rk.title)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>${t('hierNewRankTier')}</label>
            <select name="tier">
              <option value="chief">${t('hierTierChief')}</option>
              <option value="command">${t('hierTierCommand')}</option>
              <option value="director">${t('hierTierDirector')}</option>
              <option value="supervisor">${t('hierTierSupervisor')}</option>
              <option value="detective" selected>${t('hierTierDetective')}</option>
            </select>
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-full">
          <i class="fa-solid fa-plus"></i> ${t('hierAddRankBtn')}
        </button>
      </form>
    </div>
  </div>` : ''}`;
}

function bindHierarchy() {
  document.querySelectorAll('[data-copydiscord]').forEach(btn => {
    btn.onclick = () => {
      navigator.clipboard?.writeText(btn.dataset.copydiscord).catch(() => {});
      toast(t('hierCopied'));
    };
  });

  document.querySelectorAll('[data-pickav]').forEach(btn => {
    btn.onclick = () => {
      selectedHierAvatar = btn.dataset.pickav;
      document.querySelectorAll('#hierAvatarGrid .avatar-opt').forEach(b => b.classList.toggle('selected', b.dataset.pickav === selectedHierAvatar));
      const pv = $('#hierAvatarPreview');
      if (pv) pv.src = getAvatarSrc(selectedHierAvatar);
    };
  });

  const customAvFile = $('#hierCustomAvatarFile');
  if (customAvFile) {
    customAvFile.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      selectedHierAvatar = await readAvatarImg(f);
      document.querySelectorAll('#hierAvatarGrid .avatar-opt').forEach(b => b.classList.remove('selected'));
      const pv = $('#hierAvatarPreview');
      if (pv) pv.src = selectedHierAvatar;
      e.target.value = '';
    };
  }

  const accSel = $('#hierarchyAccountSelect');
  const customInp = $('#hierarchyCustomName');
  if (accSel && customInp) {
    accSel.onchange = () => {
      const opt = accSel.options[accSel.selectedIndex];
      const uname = opt?.dataset?.uname || '';
      if (uname) customInp.value = uname;
    };
  }

  const hf = $('#hierarchyForm');
  if (hf) {
    hf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const ranks = getRanks();
      const rk = ranks.find(r => r.id === f.rankId) || ranks[0];
      const accUser = (f.accountUser || '').trim();
      const chosenName = (f.name || '').trim() || (accUser ? (load('users').find(u => u.u === accUser)?.name || '') : '');
      if (!chosenName) return;
      const H = getHierarchy();
      if (editingHierId) {
        const target = H.find(x => x.id === editingHierId);
        if (target) {
          Object.assign(target, {
            rankId: rk.id,
            rank: rk.short || rk.title,
            name: chosenName,
            discord: (f.discord || '').trim(),
            sub: (f.sub || '').trim(),
            badges: (f.badges || '').trim(),
            avatar: selectedHierAvatar || target.avatar || 'm1'
          });
        }
        editingHierId = null;
      } else {
        const newId = uid();
        H.push({
          id: newId,
          rankId: rk.id,
          rank: rk.short || rk.title,
          name: chosenName,
          discord: (f.discord || '').trim(),
          sub: (f.sub || '').trim(),
          badges: (f.badges || '').trim(),
          avatar: selectedHierAvatar || 'm1'
        });
        if (accUser) {
          const U = load('users');
          const targetAcc = U.find(u => u.u === accUser);
          if (targetAcc) {
            targetAcc.linkedHierarchyId = newId;
            save('users', U);
          }
        }
      }
      save('db_hierarchy', H);
      selectedHierAvatar = 'm1';
      toast(t('toastSaved'));
      route();
    };
  }

  const cancelBtn = $('#cancelEditHierBtn');
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      editingHierId = null;
      selectedHierAvatar = 'm1';
      route();
    };
  }

  document.querySelectorAll('[data-edith]').forEach(b => {
    b.onclick = () => {
      const H = getHierarchy();
      const target = H.find(x => x.id === b.dataset.edith);
      if (!target) return;
      editingHierId = target.id;
      selectedHierAvatar = target.avatar || 'm1';
      route();
      setTimeout(() => $('#hierarchyForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    };
  });

  document.querySelectorAll('[data-delh]').forEach(b => {
    b.onclick = () => {
      if (confirm(t('confirmDelHierarchy'))) {
        createBackupSnapshot(t('backupPreDelete'));
        save('db_hierarchy', getHierarchy().filter(x => x.id !== b.dataset.delh));
        toast(t('toastDeleted'));
        route();
      }
    };
  });

  document.querySelectorAll('[data-rankup]').forEach(b => {
    b.onclick = () => {
      const i = Number(b.dataset.rankup);
      const ranks = getRanks();
      if (i > 0) {
        [ranks[i - 1], ranks[i]] = [ranks[i], ranks[i - 1]];
        save('db_ranks', ranks);
        toast(t('toastSaved'));
        route();
      }
    };
  });

  document.querySelectorAll('[data-rankdown]').forEach(b => {
    b.onclick = () => {
      const i = Number(b.dataset.rankdown);
      const ranks = getRanks();
      if (i < ranks.length - 1) {
        [ranks[i + 1], ranks[i]] = [ranks[i], ranks[i + 1]];
        save('db_ranks', ranks);
        toast(t('toastSaved'));
        route();
      }
    };
  });

  document.querySelectorAll('[data-delrank]').forEach(b => {
    b.onclick = () => {
      if (confirm(t('hierDelRankConfirm'))) {
        createBackupSnapshot(t('backupPreDelete'));
        const id = b.dataset.delrank;
        const ranks = getRanks().filter(r => r.id !== id);
        if (!ranks.length) return;
        save('db_ranks', ranks);
        toast(t('toastDeleted'));
        route();
      }
    };
  });

  const addRankForm = $('#addRankForm');
  if (addRankForm) {
    addRankForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const title = (f.title || '').trim();
      if (!title) return;
      const ranks = getRanks();
      const idx = Math.max(0, Math.min(ranks.length, Number(f.insertIdx)));
      ranks.splice(idx, 0, {
        id: 'r-' + uid(),
        title,
        short: title,
        tier: f.tier || 'detective'
      });
      save('db_ranks', ranks);
      toast(t('toastSaved'));
      route();
    };
  }

  const resetBtn = $('#resetHierarchyBtn');
  if (resetBtn) {
    resetBtn.onclick = () => {
      if (confirm(t('confirmResetHierarchy'))) {
        createBackupSnapshot(t('backupPreDelete'));
        save('db_ranks', DEFAULT_RANKS);
        save('db_hierarchy', DEFAULT_HIERARCHY);
        editingHierId = null;
        toast(t('toastSaved'));
        route();
      }
    };
  }
}

// ---------- قسم العصابات (ملف عصابة كامل + صور البوس والكو بوس + بصمة كل شخص وسياراته — للمسجلين فقط) ----------
let selectedMapPinId = null;
let selectedGangMemberId = null;
let gangCustomImg = '';
let gangMemberDraftPhoto = '';
let gangCarDraftPhoto = '';
let gangOutfitDraftPhoto = '';
let gangBossDraftPhoto = '';
let gangCoBossDraftPhoto = '';
let gangSubPhotosDraft = [];
let editingGangInfo = false;
let gangPageNum = 0;

function gangSubStatusTag(st) {
  if (st === 'approved') return `<span class="tag tag-green"><i class="fa-solid fa-check"></i> ${t('gangSubStatusApproved')}</span>`;
  if (st === 'rejected') return `<span class="tag tag-red"><i class="fa-solid fa-xmark"></i> ${t('gangSubStatusRejected')}</span>`;
  return `<span class="tag tag-amber"><i class="fa-solid fa-clock"></i> ${t('gangSubStatusPending')}</span>`;
}

function renderGangSubForm(allGangs, preselectGangId = '') {
  return `
  <div class="panel-card" style="margin-top:18px;">
    <div class="panel-header">
      <h3><i class="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i> ${t('gangSubTitle')}</h3>
    </div>
    <form id="gangSubForm" class="styled-form">
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('gangSubTarget')}</label>
          <select name="targetGangId">
            <option value="__new__" ${!preselectGangId ? 'selected' : ''}>${t('gangSubNewGang')}</option>
            ${allGangs.map(g => `<option value="${esc(g.id)}" ${preselectGangId === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>${t('gangSubName')}</label>
          <input type="text" name="name" required placeholder="${t('gangSubNamePh')}" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('gangMemberRole')}</label>
          <input type="text" name="role" placeholder="${t('gangMemberRolePh')}" />
        </div>
        <div class="form-group">
          <label><i class="fa-solid fa-fingerprint" style="color:var(--accent-bright);"></i> ${t('gangMemberFingerprint')}</label>
          <input type="text" name="fingerprint" dir="ltr" placeholder="${t('gangMemberFingerprintPh')}" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('gangSubCar')}</label>
          <input type="text" name="car" placeholder="${t('gangSubCarPh')}" />
        </div>
        <div class="form-group">
          <label>${t('gangSubPhotos')}</label>
          <div class="file-drop">
            <input type="file" id="gangSubPhotoInput" accept="image/*" multiple />
            <div class="previews" id="gangSubPhotoPreview">
              ${gangSubPhotosDraft.map((s, i) => `<div class="pv"><img src="${s}" alt="" /><span class="x" data-rmsubphoto="${i}">×</span></div>`).join('')}
            </div>
          </div>
        </div>
      </div>
      <div class="form-group">
        <label>${t('gangSubNotes')}</label>
        <textarea name="notes" style="min-height:75px;"></textarea>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">
          <i class="fa-solid fa-paper-plane"></i> ${t('gangSubSendBtn')}
        </button>
      </div>
    </form>
  </div>`;
}

function renderGangSubAdminPanel(allGangs) {
  const pending = load('db_gang_submissions').filter(s => s.status === 'pending').reverse();
  if (!pending.length) return '';
  return `
  <div class="panel-card" style="margin-bottom:20px;border-color:rgba(245,158,11,.5);">
    <div class="panel-header">
      <h3><i class="fa-solid fa-inbox" aria-hidden="true"></i> ${t('gangSubPendingTitle')}</h3>
      <span class="panel-tag">${pending.length}</span>
    </div>
    <div class="tk-log-list">
      ${pending.map(sub => {
        const gObj = allGangs.find(g => g.id === sub.targetGangId);
        const targetLabel = sub.targetGangId === '__new__' ? t('gangSubNewGang') : (gObj ? gObj.name : sub.targetGangName || '');
        return `
        <div class="item-card" style="padding:16px;">
          <div class="item-card-top">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              ${gangSubStatusTag(sub.status)}
              <span class="tag">${esc(targetLabel)}</span>
              <span class="item-date">${t('gangSubBy')}: <strong>${esc(sub.ownerName)}</strong> • ${esc(sub.createdAt)}</span>
            </div>
            <div class="header-actions">
              <button type="button" class="btn btn-primary btn-xs" data-approvesub="${sub.id}">
                <i class="fa-solid fa-check"></i> ${t('gangSubApprove')}
              </button>
              <button type="button" class="btn btn-danger btn-xs" data-rejectsub="${sub.id}">
                <i class="fa-solid fa-xmark"></i> ${t('gangSubReject')}
              </button>
            </div>
          </div>
          <h3 style="margin:6px 0 4px;">${esc(sub.name)}</h3>
          <div class="tk-log-meta">
            ${sub.role ? `<span>${esc(sub.role)}</span> • ` : ''}
            ${sub.fingerprint ? `<span dir="ltr"><i class="fa-solid fa-fingerprint"></i> ${esc(sub.fingerprint)}</span> • ` : ''}
            ${sub.car ? `<span><i class="fa-solid fa-car"></i> ${esc(sub.car)}</span>` : ''}
          </div>
          ${sub.notes ? `<p style="margin:6px 0 0;">${esc(sub.notes)}</p>` : ''}
          ${(sub.photos || []).length ? `
            <div class="tk-media-grid">
              ${sub.photos.map(src => `<img class="tk-media-img" src="${esc(src)}" data-zoomsrc="${esc(src)}" alt="" title="${t('lbClickHint')}" />`).join('')}
            </div>` : ''}
        </div>`;
      }).join('')}
    </div>
  </div>`;
}

function renderMyGangSubmissions(allGangs) {
  const m = me();
  const mine = load('db_gang_submissions').filter(s => s.owner === m.u).reverse();
  if (!mine.length) return '';
  return `
  <div class="panel-card" style="margin-top:18px;">
    <div class="panel-header">
      <h3><i class="fa-solid fa-list-check"></i> ${t('gangSubMyTitle')}</h3>
      <span class="panel-tag">${mine.length}</span>
    </div>
    <div class="tk-log-list">
      ${mine.map(sub => {
        const gObj = allGangs.find(g => g.id === sub.targetGangId);
        const targetLabel = sub.targetGangId === '__new__' ? t('gangSubNewGang') : (gObj ? gObj.name : sub.targetGangName || '');
        return `
        <div class="tk-log-row">
          <div class="tk-log-main">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <strong>${esc(sub.name)}</strong>
              <span class="tag tag-muted">${esc(targetLabel)}</span>
              ${gangSubStatusTag(sub.status)}
            </div>
            <span class="tk-log-meta">${esc(sub.createdAt)} ${sub.notes ? '— ' + esc(sub.notes.slice(0, 80)) : ''}</span>
          </div>
        </div>`;
      }).join('')}
    </div>
  </div>`;
}

function drawGangCircuits() {
  const arena = $('#gangNetworkArena');
  const svg = $('#gangCircuitSvg');
  const hub = $('#gangCenterChip');
  if (!arena || !svg || !hub) return;
  const aRect = arena.getBoundingClientRect();
  if (!aRect.width || !aRect.height) return;
  svg.setAttribute('viewBox', `0 0 ${aRect.width} ${aRect.height}`);
  const hRect = hub.getBoundingClientRect();
  const hy = hRect.top - aRect.top + hRect.height / 2;
  const nodes = arena.querySelectorAll('.gang-node');
  let paths = `<defs><filter id="gangGlow"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
  nodes.forEach(node => {
    const r = node.getBoundingClientRect();
    const isLeftSide = (r.left + r.width / 2) < (aRect.left + aRect.width / 2);
    const sx = isLeftSide ? (r.right - aRect.left) : (r.left - aRect.left);
    const sy = r.top - aRect.top + r.height / 2;
    const ex = isLeftSide ? (hRect.left - aRect.left) : (hRect.right - aRect.left);
    const offsetY = Math.max(-55, Math.min(55, (sy - hy) * 0.32));
    const ey = hy + offsetY;
    const midX = isLeftSide ? (sx + (ex - sx) * 0.35) : (sx - (sx - ex) * 0.35);
    const midX2 = isLeftSide ? (ex - (ex - sx) * 0.25) : (ex + (sx - ex) * 0.25);
    paths += `<path d="M ${sx} ${sy} L ${midX} ${sy} L ${midX2} ${ey} L ${ex} ${ey}" fill="none" stroke="rgba(245,179,1,0.72)" stroke-width="2" filter="url(#gangGlow)" />`;
    paths += `<circle cx="${sx}" cy="${sy}" r="3.5" fill="#fde68a" />`;
    paths += `<circle cx="${ex}" cy="${ey}" r="3" fill="#f5b301" />`;
  });
  svg.innerHTML = paths;
}

function normalizeGangMembers(gang) {
  const members = Array.isArray(gang.members) ? [...gang.members] : [];
  if (!members.length && Array.isArray(gang.names) && gang.names.length) {
    gang.names.forEach((nm, i) => {
      members.push({ id: 'legacy-' + i, name: nm, role: '', photo: '', cars: [] });
    });
  }
  return members;
}

function mapPage() {
  if (!me()) return login();
  const open = isMapOpen();
  const adminMode = isAdmin();
  if (!open && !adminMode) {
    return `
    <div class="panel-card" style="text-align:center;padding:56px 24px;">
      <i class="fa-solid fa-lock" style="font-size:2.6rem;color:var(--accent-bright);margin-bottom:12px;"></i>
      <h2 style="margin:0 0 8px;">${t('mapTitle')}</h2>
      <p style="color:var(--text-secondary);margin:0;">${t('mapClosedMsg')}</p>
    </div>`;
  }

  const allGangs = load('db_map').map((g, idx) => ({
    ...g,
    side: g.side || (idx % 2 === 0 ? 'right' : 'left')
  }));

  // ===== عرض ملف العصابة الكامل (نفس الصورة: البوس، الكو بوس، الملابس، الملاحظات، الأعضاء وكل شخص بسياراته) =====
  if (selectedMapPinId) {
    const gang = allGangs.find(p => p.id === selectedMapPinId);
    if (gang) {
      const members = normalizeGangMembers(gang);
      const activeMember = selectedGangMemberId ? members.find(x => x.id === selectedGangMemberId) : null;
      const hasGangImg = gang.avatar && (gang.avatar.startsWith('data:') || gang.avatar.startsWith('http'));

      return `
      <div class="gf-shell">
        <div class="gf-top">
          <div class="gf-identity">
            <div class="gf-emblem-lg">
              ${hasGangImg ? `<img src="${esc(gang.avatar)}" alt="${esc(gang.name)}" />` : `<i class="fa-solid fa-skull" aria-hidden="true"></i>`}
            </div>
            <div>
              <h2 class="gf-title">${esc(gang.name)}</h2>
              <div class="gf-meta-line">
                ${gang.category ? `<span class="gf-loc-pill"><i class="fa-solid fa-location-dot"></i> ${esc(gang.category)}</span>` : ''}
                <span class="tag">${t('gangMembersTitle')}: ${members.length}</span>
              </div>
            </div>
          </div>

          <div class="header-actions">
            <button type="button" id="gangCopyDiscordBtn" class="btn btn-discord btn-xs">
              <i class="fa-brands fa-discord"></i> ${t('copyDiscordBtn')}
            </button>
            <button type="button" id="gangBackBtn" class="btn btn-outline btn-sm">
              <i class="fa-solid fa-arrow-right"></i> ${t('gangBack')}
            </button>
            ${adminMode ? `
              <button type="button" id="gangMoveUpBtn" class="btn btn-outline btn-xs" title="${t('gangMoveUp')}"><i class="fa-solid fa-arrow-up"></i></button>
              <button type="button" id="gangMoveDownBtn" class="btn btn-outline btn-xs" title="${t('gangMoveDown')}"><i class="fa-solid fa-arrow-down"></i></button>
              <button type="button" id="gangSwitchSideBtn" class="btn btn-outline btn-xs" title="${t('gangSwitchSide')}"><i class="fa-solid fa-right-left"></i></button>
              <button type="button" id="toggleEditGangInfoBtn" class="btn btn-primary btn-xs"><i class="fa-solid fa-pen"></i> ${t('gangEditInfo')}</button>
              <button type="button" id="delMapPinBtn" class="btn btn-danger btn-xs"><i class="fa-solid fa-trash"></i> ${t('del')}</button>
            ` : ''}
          </div>
        </div>

        ${adminMode && editingGangInfo ? `
        <form id="editGangInfoForm" class="styled-form" style="padding:16px;border-radius:14px;background:rgba(255,255,255,.03);border:1px solid rgba(245,179,1,.3);">
          <div class="form-row-2">
            <div class="form-group">
              <label>${t('gangBoss')}</label>
              <div style="display:flex;align-items:center;gap:8px;">
                <input type="text" name="boss" style="flex:1;" value="${esc(gang.boss || '')}" placeholder="Boss name..." />
                <label class="btn btn-outline btn-xs" for="gangBossFile" style="cursor:pointer;" title="${t('gangBossPhoto')}">
                  <i class="fa-solid fa-camera"></i>
                  <input type="file" id="gangBossFile" accept="image/*" hidden />
                </label>
              </div>
            </div>
            <div class="form-group">
              <label>${t('gangCoBoss')}</label>
              <div style="display:flex;align-items:center;gap:8px;">
                <input type="text" name="coBoss" style="flex:1;" value="${esc(gang.coBoss || '')}" placeholder="Co-Boss name..." />
                <label class="btn btn-outline btn-xs" for="gangCoBossFile" style="cursor:pointer;" title="${t('gangCoBossPhoto')}">
                  <i class="fa-solid fa-camera"></i>
                  <input type="file" id="gangCoBossFile" accept="image/*" hidden />
                </label>
              </div>
            </div>
          </div>
          <div class="form-row-2">
            <div class="form-group">
              <label>${t('mapPinCat')}</label>
              <input type="text" name="category" value="${esc(gang.category || '')}" placeholder="${t('mapPinCatPh')}" />
            </div>
            <div class="form-group">
              <label>${t('gangOutfit')}</label>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <input type="text" name="outfitText" style="flex:1;" value="${esc(gang.outfitText || '')}" placeholder="Black / Brown..." />
                <label class="btn btn-outline btn-xs" for="gangOutfitFile" style="cursor:pointer;">
                  <i class="fa-solid fa-upload"></i> ${t('hierUploadAvatar')}
                  <input type="file" id="gangOutfitFile" accept="image/*" hidden />
                </label>
              </div>
            </div>
          </div>
          <div class="form-group">
            <label>${t('gangNotes')}</label>
            <textarea name="notes" style="min-height:70px;">${esc(gang.notes || '')}</textarea>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-floppy-disk"></i> ${t('save')}</button>
            <button type="button" id="cancelEditGangInfoBtn" class="btn btn-outline btn-sm">${t('cancel')}</button>
          </div>
        </form>` : ''}

        <div class="gf-sec-label"><span>${t('gangLeadership')}</span></div>
        <div class="gf-lead-grid">
          <div class="gf-box">
            <span class="gf-box-title">${t('gangBoss')}</span>
            <div class="gf-lead-person">
              <div class="gf-lead-avatar">${gang.bossPhoto ? `<img src="${esc(gang.bossPhoto)}" alt="Boss" />` : `<i class="fa-solid fa-user"></i>`}</div>
              <strong style="font-size:1rem;">${esc(gang.boss || '—')}</strong>
            </div>
          </div>
          <div class="gf-box">
            <span class="gf-box-title">${t('gangCoBoss')}</span>
            <div class="gf-lead-person">
              <div class="gf-lead-avatar">${gang.coBossPhoto ? `<img src="${esc(gang.coBossPhoto)}" alt="Co-Boss" />` : `<i class="fa-solid fa-user"></i>`}</div>
              <strong style="font-size:1rem;">${esc(gang.coBoss || '—')}</strong>
            </div>
          </div>
          <div class="gf-box">
            <span class="gf-box-title">${t('gangOutfit')}</span>
            ${gang.outfitImg ? `<img src="${esc(gang.outfitImg)}" alt="Outfit" class="gf-outfit-img" />` : ''}
            <span style="font-size:.86rem;color:#cbd5e1;">${esc(gang.outfitText || (gang.outfitImg ? '' : '—'))}</span>
          </div>
          <div class="gf-box">
            <span class="gf-box-title">${t('gangNotes')}</span>
            <p style="margin:0;font-size:.86rem;color:#cbd5e1;white-space:pre-wrap;">${esc(gang.notes || '—')}</p>
          </div>
        </div>

        <div class="gf-sec-label">
          <span>${t('gangMembersTitle')} (${members.length})</span>
        </div>

        ${members.length
          ? `<div class="gf-members-grid">${members.map(mb => `
              <button type="button" class="gf-member-tile" data-openmember="${esc(mb.id)}">
                <div class="gf-member-circle">
                  ${mb.photo ? `<img src="${esc(mb.photo)}" alt="${esc(mb.name)}" />` : `<i class="fa-solid fa-user"></i>`}
                  <span class="gf-member-cars-badge" title="${t('gangCarsTitle')}"><i class="fa-solid fa-car" style="font-size:.58rem;"></i> ${(mb.cars || []).length}</span>
                </div>
                <span class="gf-member-name">${esc(mb.name)}</span>
                ${mb.role ? `<span style="font-size:.7rem;color:#f5b301;">${esc(mb.role)}</span>` : ''}
              </button>`).join('')}</div>`
          : `<div class="empty-state" style="border-color:rgba(245,179,1,.25);"><i class="fa-solid fa-users"></i><span>${t('gangNoMembers')}</span></div>`}

        ${adminMode ? `
        <form id="addGangMemberForm" class="styled-form" style="padding:16px;border-radius:14px;background:rgba(255,255,255,.03);border:1px solid rgba(245,179,1,.25);">
          <h4 style="margin:0 0 6px;color:#f5b301;"><i class="fa-solid fa-user-plus"></i> ${t('gangAddMemberTitle')}</h4>
          <div class="form-row-2">
            <div class="form-group">
              <label>${t('gangMemberName')}</label>
              <input type="text" name="name" required placeholder="${t('gangMemberNamePh')}" />
            </div>
            <div class="form-group">
              <label>${t('gangMemberRole')}</label>
              <input type="text" name="role" placeholder="${t('gangMemberRolePh')}" />
            </div>
          </div>
          <div class="form-row-2">
            <div class="form-group">
              <label><i class="fa-solid fa-fingerprint" style="color:#f5b301;"></i> ${t('gangMemberFingerprint')}</label>
              <input type="text" name="fingerprint" dir="ltr" placeholder="${t('gangMemberFingerprintPh')}" />
            </div>
            <div class="form-group">
              <label>${t('gangMemberPhoto')}</label>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <label class="btn btn-outline btn-xs" for="gangMemberPhotoFile" style="cursor:pointer;">
                  <i class="fa-solid fa-upload"></i> ${t('hierUploadAvatar')}
                  <input type="file" id="gangMemberPhotoFile" accept="image/*" hidden />
                </label>
                ${gangMemberDraftPhoto ? `<img src="${gangMemberDraftPhoto}" alt="" style="width:42px;height:42px;border-radius:50%;object-fit:cover;border:2px solid #f5b301;" />` : ''}
              </div>
            </div>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> ${t('gangAddMemberBtn')}</button>
          </div>
        </form>` : renderGangSubForm(allGangs, gang.id)}
      </div>

      ${activeMember ? `
      <div class="map-modal-overlay" id="memberModalOverlay">
        <div class="map-modal-box">
          <div class="map-modal-head">
            <div class="gf-member-circle ${activeMember.photo ? 'zoomable-img' : ''}" style="width:78px;height:78px;font-size:1.8rem;" ${activeMember.photo ? `data-zoomsrc="${esc(activeMember.photo)}" title="${t('lbClickHint')}"` : ''}>
              ${activeMember.photo ? `<img src="${esc(activeMember.photo)}" alt="${esc(activeMember.name)}" />` : `<i class="fa-solid fa-user"></i>`}
            </div>
            <div style="flex:1;min-width:0;">
              <h3 style="margin:0;font-size:1.35rem;color:var(--fg-strong);">${esc(activeMember.name)}</h3>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center;">
                ${activeMember.role ? `<span class="tag">${esc(activeMember.role)}</span>` : ''}
                ${activeMember.fingerprint ? `
                  <button type="button" class="hier-discord-btn" style="margin-top:0;" data-copyfp="${esc(activeMember.fingerprint)}" dir="ltr">
                    <i class="fa-solid fa-fingerprint"></i>
                    <span>${esc(activeMember.fingerprint)}</span>
                  </button>` : ''}
                ${activeMember.photo ? `
                  <button type="button" class="btn btn-outline btn-xs" data-zoomsrc="${esc(activeMember.photo)}">
                    <i class="fa-solid fa-magnifying-glass-plus"></i> ${t('lbZoomIn')}
                  </button>` : ''}
                ${adminMode ? `
                  <label class="btn btn-outline btn-xs" for="editMemberPhotoFile" style="cursor:pointer;">
                    <i class="fa-solid fa-camera"></i> ${t('gangChangePhoto')}
                    <input type="file" id="editMemberPhotoFile" accept="image/*" hidden />
                  </label>` : ''}
              </div>
            </div>
            <button type="button" id="closeMemberModalBtn" class="btn btn-outline btn-xs">${t('mapCloseModal')}</button>
          </div>

          <div>
            <h4 style="margin:0 0 10px;color:#f5b301;"><i class="fa-solid fa-car"></i> ${t('gangCarsTitle')} (${(activeMember.cars || []).length})</h4>
            ${(activeMember.cars || []).length
              ? `<div class="tk-log-list">${activeMember.cars.map((car, cIdx) => `
                  <div class="gf-car-card">
                    <div class="gf-car-info">
                      ${car.photo ? `<img src="${esc(car.photo)}" alt="${esc(car.name)}" class="gf-car-img zoomable-img" data-zoomsrc="${esc(car.photo)}" title="${t('lbClickHint')}" />` : `<i class="fa-solid fa-car" style="font-size:1.3rem;color:#f5b301;"></i>`}
                      <div>
                        <strong style="display:block;color:var(--fg-strong);">${esc(car.name)}</strong>
                        ${car.plate ? `<span style="font-size:.78rem;color:var(--text-muted);">${esc(car.plate)}</span>` : ''}
                      </div>
                    </div>
                    <div class="header-actions">
                      ${car.photo ? `<button type="button" class="btn btn-outline btn-xs" data-zoomsrc="${esc(car.photo)}" title="${t('lbZoomIn')}"><i class="fa-solid fa-magnifying-glass-plus"></i></button>` : ''}
                      ${adminMode ? `<button type="button" class="btn btn-danger btn-xs" data-delmembercar="${cIdx}"><i class="fa-solid fa-trash"></i></button>` : ''}
                    </div>
                  </div>`).join('')}</div>`
              : `<div style="font-size:.86rem;color:var(--text-muted);">${t('gangNoCars')}</div>`}

            ${adminMode ? `
            <form id="addMemberCarForm" class="styled-form" style="margin-top:14px;padding-top:12px;border-top:1px dashed var(--border-subtle);">
              <div class="form-row-2">
                <input type="text" name="name" class="compact-input" required placeholder="${t('gangCarNamePh')}" />
                <input type="text" name="plate" class="compact-input" placeholder="${t('gangCarPlatePh')}" />
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <label class="btn btn-outline btn-xs" for="gangCarPhotoFile" style="cursor:pointer;">
                  <i class="fa-solid fa-camera"></i> ${t('gangCarPhoto')}
                  <input type="file" id="gangCarPhotoFile" accept="image/*" hidden />
                </label>
                ${gangCarDraftPhoto ? `<img src="${gangCarDraftPhoto}" alt="" style="width:52px;height:36px;border-radius:6px;object-fit:cover;border:1px solid #f5b301;" />` : ''}
                <button type="submit" class="btn btn-primary btn-xs"><i class="fa-solid fa-plus"></i> ${t('gangAddCarBtn')}</button>
              </div>
            </form>` : ''}
          </div>

          ${adminMode ? `
          <div style="padding-top:12px;border-top:1px dashed var(--border-subtle);display:flex;justify-content:flex-end;">
            <button type="button" id="delGangMemberBtn" class="btn btn-danger btn-xs"><i class="fa-solid fa-trash"></i> ${t('del')}</button>
          </div>` : ''}
        </div>
      </div>` : ''}`;
    }
  }

  // ===== العرض الرئيسي لقسم العصابات (بدون شريط سري للغاية) =====
  const rightAll = allGangs.filter(g => g.side === 'right');
  const leftAll = allGangs.filter(g => g.side === 'left');
  const totalPages = Math.max(1, Math.ceil(Math.max(rightAll.length, leftAll.length) / 6));
  if (gangPageNum >= totalPages) gangPageNum = totalPages - 1;

  const rightSlice = rightAll.slice(gangPageNum * 6, gangPageNum * 6 + 6);
  const leftSlice = leftAll.slice(gangPageNum * 6, gangPageNum * 6 + 6);

  const gangCard = (g, fileNum) => {
    const hasImg = g.avatar && (g.avatar.startsWith('data:') || g.avatar.startsWith('http'));
    const count = normalizeGangMembers(g).length;
    return `
    <button type="button" class="gang-node" data-openpin="${g.id}">
      <div class="gang-emblem">
        ${hasImg ? `<img src="${esc(g.avatar)}" alt="${esc(g.name)}" />` : `<i class="fa-solid fa-skull" aria-hidden="true"></i>`}
      </div>
      <div class="gang-node-info">
        <span class="gang-node-name">${esc(g.name)}</span>
        <span class="gang-node-file" dir="ltr">FILE ${String(fileNum).padStart(2, '0')}${g.category ? ' • ' + esc(g.category) : ''}</span>
      </div>
      <span class="gang-node-badge">${count}</span>
    </button>`;
  };

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('navMap')}</span>
      </div>
      <h2 class="page-title">${t('mapTitle')}</h2>
    </div>
    ${adminMode ? `
      <div class="header-actions">
        <span class="tag ${open ? 'tag-green' : 'tag-red'}">
          <i class="fa-solid ${open ? 'fa-lock-open' : 'fa-lock'}"></i>
          ${open ? t('mapOpenState') : t('mapClosedState')}
        </span>
        <button type="button" id="toggleMapOpenBtn" class="btn ${open ? 'btn-danger' : 'btn-primary'} btn-sm">
          <i class="fa-solid ${open ? 'fa-eye-slash' : 'fa-eye'}"></i>
          <span>${open ? t('mapCloseBtn') : t('mapOpenBtn')}</span>
        </button>
      </div>` : ''}
  </div>

  ${adminMode ? renderGangSubAdminPanel(allGangs) : ''}

  <div class="gang-board-shell" style="margin-bottom:20px;">
    <div class="gang-board-header">
      <div class="gang-brand">
        <img src="${LOGO}" alt="Detective Bureau" />
        <div class="gang-brand-text">
          <h2>${t('mapTitle')}</h2>
          <span dir="ltr">GANGS • ${allGangs.length} FILES</span>
        </div>
      </div>
      <span class="tag" dir="ltr">PAGE ${String(gangPageNum + 1).padStart(2, '0')} / ${String(totalPages).padStart(2, '0')}</span>
    </div>

    <div class="gang-network-arena" id="gangNetworkArena">
      <svg class="gang-circuit-svg" id="gangCircuitSvg" aria-hidden="true"></svg>

      <div class="gang-col gang-col-right">
        ${rightSlice.map((g, i) => gangCard(g, gangPageNum * 12 + i + 1)).join('')}
      </div>

      <div class="gang-center-hub">
        <div class="gang-chip-box" id="gangCenterChip">
          <img src="${LOGO}" alt="Detective Bureau Hub" />
        </div>
        ${totalPages > 1 ? `
          <div class="gang-pager">
            ${Array.from({ length: totalPages }, (_, idx) => `
              <button type="button" class="gang-page-btn ${idx === gangPageNum ? 'active' : ''}" data-gangpage="${idx}">
                ${String(idx + 1).padStart(2, '0')}
              </button>`).join('')}
          </div>` : ''}
      </div>

      <div class="gang-col gang-col-left">
        ${leftSlice.map((g, i) => gangCard(g, gangPageNum * 12 + rightSlice.length + i + 1)).join('')}
      </div>
    </div>
    ${!allGangs.length ? `<div style="text-align:center;padding:0 20px 26px;color:var(--text-muted);">${t('mapEmpty')}</div>` : ''}
  </div>

  ${adminMode ? `
  <div class="panel-card">
    <div class="panel-header">
      <h3><i class="fa-solid fa-skull-crossbones" aria-hidden="true"></i> ${t('mapAddPinTitle')}</h3>
    </div>
    <form id="mapPinForm" class="styled-form">
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('mapPinName')}</label>
          <input type="text" name="name" required placeholder="${t('mapPinNamePh')}" />
        </div>
        <div class="form-group">
          <label>${t('gangSideLabel')}</label>
          <select name="side">
            <option value="right">${t('gangSideRight')}</option>
            <option value="left">${t('gangSideLeft')}</option>
          </select>
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('mapPinCat')}</label>
          <input type="text" name="category" placeholder="${t('mapPinCatPh')}" />
        </div>
        <div class="form-group">
          <label>${t('gangUploadLogo')}</label>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <label class="btn btn-outline btn-xs" for="mapCustomAvatarFile" style="cursor:pointer;">
              <i class="fa-solid fa-upload"></i> ${t('hierUploadAvatar')}
              <input type="file" id="mapCustomAvatarFile" accept="image/*" hidden />
            </label>
            ${gangCustomImg ? `<img id="mapAvatarPreview" src="${gangCustomImg}" alt="" style="width:40px;height:40px;border-radius:50%;object-fit:cover;border:2px solid #f5b301;" />` : `<span id="mapAvatarPreview" style="font-size:.8rem;color:var(--text-muted);"><i class="fa-solid fa-skull"></i></span>`}
          </div>
        </div>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">
          <i class="fa-solid fa-plus"></i> ${t('mapAddPinBtn')}
        </button>
      </div>
    </form>
  </div>` : (renderGangSubForm(allGangs) + renderMyGangSubmissions(allGangs))}`;
}

function bindMap() {
  requestAnimationFrame(drawGangCircuits);
  setTimeout(drawGangCircuits, 120);
  window.onresize = drawGangCircuits;

  const toggleBtn = $('#toggleMapOpenBtn');
  if (toggleBtn) {
    toggleBtn.onclick = () => {
      toggleSectionVisibility('map');
      toast(t('toastSaved'));
      route();
    };
  }

  document.querySelectorAll('[data-gangpage]').forEach(btn => {
    btn.onclick = () => {
      gangPageNum = Number(btn.dataset.gangpage);
      route();
    };
  });

  document.querySelectorAll('[data-openpin]').forEach(btn => {
    btn.onclick = () => {
      selectedMapPinId = btn.dataset.openpin;
      selectedGangMemberId = null;
      editingGangInfo = false;
      route();
    };
  });

  if ($('#gangCopyDiscordBtn') && selectedMapPinId) {
    $('#gangCopyDiscordBtn').onclick = () => {
      const g = load('db_map').find(p => p.id === selectedMapPinId);
      if (!g) return;
      const mbs = normalizeGangMembers(g);
      const txt = [
        `**📁 ملف عصابة — ${g.name}**`,
        g.category ? `**الموقع:** ${g.category}` : '',
        g.boss ? `**البوس (Boss):** ${g.boss}` : '',
        g.coBoss ? `**الكو بوس (Co-Boss):** ${g.coBoss}` : '',
        g.outfitText ? `**الملابس:** ${g.outfitText}` : '',
        g.notes ? `**ملاحظات:** ${g.notes}` : '',
        `**الأعضاء (${mbs.length}):**`,
        ...mbs.map(mb => `• ${mb.name}${mb.role ? ` (${mb.role})` : ''}${mb.fingerprint ? ` — بصمة: \`${mb.fingerprint}\`` : ''}${(mb.cars || []).length ? ` — سيارات: ${mb.cars.map(c => c.name + (c.plate ? ' [' + c.plate + ']' : '')).join('، ')}` : ''}`)
      ].filter(Boolean).join('\n');
      copyForDiscord(txt);
    };
  }

  if ($('#gangBackBtn')) {
    $('#gangBackBtn').onclick = () => {
      selectedMapPinId = null;
      selectedGangMemberId = null;
      editingGangInfo = false;
      route();
    };
  }

  if ($('#toggleEditGangInfoBtn')) {
    $('#toggleEditGangInfoBtn').onclick = () => {
      editingGangInfo = !editingGangInfo;
      gangOutfitDraftPhoto = '';
      gangBossDraftPhoto = '';
      gangCoBossDraftPhoto = '';
      route();
    };
  }
  if ($('#cancelEditGangInfoBtn')) {
    $('#cancelEditGangInfoBtn').onclick = () => {
      editingGangInfo = false;
      gangOutfitDraftPhoto = '';
      gangBossDraftPhoto = '';
      gangCoBossDraftPhoto = '';
      route();
    };
  }

  const bossFile = $('#gangBossFile');
  if (bossFile) {
    bossFile.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      gangBossDraftPhoto = await readAvatarImg(f);
      toast(t('toastSaved'));
      e.target.value = '';
    };
  }
  const coBossFile = $('#gangCoBossFile');
  if (coBossFile) {
    coBossFile.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      gangCoBossDraftPhoto = await readAvatarImg(f);
      toast(t('toastSaved'));
      e.target.value = '';
    };
  }

  const outfitFile = $('#gangOutfitFile');
  if (outfitFile) {
    outfitFile.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      gangOutfitDraftPhoto = await readImg(f);
      toast(t('toastSaved'));
      e.target.value = '';
    };
  }

  const editInfoForm = $('#editGangInfoForm');
  if (editInfoForm && selectedMapPinId) {
    editInfoForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const pins = load('db_map');
      const g = pins.find(p => p.id === selectedMapPinId);
      if (!g) return;
      g.boss = (f.boss || '').trim();
      g.coBoss = (f.coBoss || '').trim();
      g.category = (f.category || '').trim();
      g.outfitText = (f.outfitText || '').trim();
      g.notes = (f.notes || '').trim();
      if (gangOutfitDraftPhoto) g.outfitImg = gangOutfitDraftPhoto;
      if (gangBossDraftPhoto) g.bossPhoto = gangBossDraftPhoto;
      if (gangCoBossDraftPhoto) g.coBossPhoto = gangCoBossDraftPhoto;
      save('db_map', pins);
      editingGangInfo = false;
      gangOutfitDraftPhoto = '';
      gangBossDraftPhoto = '';
      gangCoBossDraftPhoto = '';
      toast(t('toastSaved'));
      route();
    };
  }

  const customMapAv = $('#mapCustomAvatarFile');
  if (customMapAv) {
    customMapAv.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      gangCustomImg = await readAvatarImg(f);
      e.target.value = '';
      route();
    };
  }

  const pinForm = $('#mapPinForm');
  if (pinForm) {
    pinForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const pins = load('db_map');
      const pin = {
        id: uid(),
        name: (f.name || '').trim(),
        category: (f.category || '').trim(),
        side: f.side === 'left' ? 'left' : 'right',
        avatar: gangCustomImg || '',
        boss: '',
        coBoss: '',
        outfitText: '',
        outfitImg: '',
        notes: '',
        members: []
      };
      pins.push(pin);
      save('db_map', pins);
      gangCustomImg = '';
      selectedMapPinId = pin.id;
      toast(t('toastSaved'));
      route();
    };
  }

  const moveGang = dir => {
    const pins = load('db_map');
    const curIdx = pins.findIndex(p => p.id === selectedMapPinId);
    if (curIdx < 0) return;
    const curSide = pins[curIdx].side || (curIdx % 2 === 0 ? 'right' : 'left');
    pins[curIdx].side = curSide;
    const sameSideIndices = pins.map((p, i) => ({ i, s: p.side || (i % 2 === 0 ? 'right' : 'left') })).filter(x => x.s === curSide).map(x => x.i);
    const pos = sameSideIndices.indexOf(curIdx);
    const swapPos = pos + dir;
    if (swapPos < 0 || swapPos >= sameSideIndices.length) return;
    const swapIdx = sameSideIndices[swapPos];
    [pins[curIdx], pins[swapIdx]] = [pins[swapIdx], pins[curIdx]];
    save('db_map', pins);
    toast(t('toastSaved'));
    route();
  };

  if ($('#gangMoveUpBtn')) $('#gangMoveUpBtn').onclick = () => moveGang(-1);
  if ($('#gangMoveDownBtn')) $('#gangMoveDownBtn').onclick = () => moveGang(1);
  if ($('#gangSwitchSideBtn')) {
    $('#gangSwitchSideBtn').onclick = () => {
      const pins = load('db_map');
      const curIdx = pins.findIndex(p => p.id === selectedMapPinId);
      if (curIdx < 0) return;
      const curSide = pins[curIdx].side || (curIdx % 2 === 0 ? 'right' : 'left');
      pins[curIdx].side = curSide === 'right' ? 'left' : 'right';
      save('db_map', pins);
      toast(t('toastSaved'));
      route();
    };
  }

  // إضافة عضو للعصابة
  const mbPhotoFile = $('#gangMemberPhotoFile');
  if (mbPhotoFile) {
    mbPhotoFile.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      gangMemberDraftPhoto = await readImg(f);
      e.target.value = '';
      route();
    };
  }

  const addMbForm = $('#addGangMemberForm');
  if (addMbForm && selectedMapPinId) {
    addMbForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const pins = load('db_map');
      const g = pins.find(p => p.id === selectedMapPinId);
      if (!g) return;
      g.members = normalizeGangMembers(g);
      const mb = {
        id: uid(),
        name: (f.name || '').trim(),
        role: (f.role || '').trim(),
        fingerprint: (f.fingerprint || '').trim(),
        photo: gangMemberDraftPhoto || '',
        cars: []
      };
      g.members.push(mb);
      delete g.names;
      save('db_map', pins);
      gangMemberDraftPhoto = '';
      toast(t('toastSaved'));
      route();
    };
  }

  document.querySelectorAll('[data-copyfp]').forEach(b => {
    b.onclick = () => {
      navigator.clipboard?.writeText(b.dataset.copyfp).catch(() => {});
      toast(t('gangFingerprintCopied'));
    };
  });

  const editMbPhotoFile = $('#editMemberPhotoFile');
  if (editMbPhotoFile && selectedMapPinId && selectedGangMemberId) {
    editMbPhotoFile.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      const img = await readImg(f);
      const pins = load('db_map');
      const g = pins.find(p => p.id === selectedMapPinId);
      if (!g) return;
      g.members = normalizeGangMembers(g);
      const mb = g.members.find(x => x.id === selectedGangMemberId);
      if (!mb) return;
      mb.photo = img;
      save('db_map', pins);
      toast(t('toastSaved'));
      route();
    };
  }

  // فتح نافذة عضو وسياراته
  document.querySelectorAll('[data-openmember]').forEach(btn => {
    btn.onclick = () => {
      selectedGangMemberId = btn.dataset.openmember;
      gangCarDraftPhoto = '';
      route();
    };
  });

  const closeMbModal = () => { selectedGangMemberId = null; gangCarDraftPhoto = ''; route(); };
  if ($('#closeMemberModalBtn')) $('#closeMemberModalBtn').onclick = closeMbModal;
  if ($('#memberModalOverlay')) {
    $('#memberModalOverlay').onclick = e => {
      if (e.target.id === 'memberModalOverlay') closeMbModal();
    };
  }

  const carPhotoFile = $('#gangCarPhotoFile');
  if (carPhotoFile) {
    carPhotoFile.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      gangCarDraftPhoto = await readImg(f);
      e.target.value = '';
      route();
    };
  }

  const addCarForm = $('#addMemberCarForm');
  if (addCarForm && selectedMapPinId && selectedGangMemberId) {
    addCarForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const pins = load('db_map');
      const g = pins.find(p => p.id === selectedMapPinId);
      if (!g) return;
      g.members = normalizeGangMembers(g);
      const mb = g.members.find(x => x.id === selectedGangMemberId);
      if (!mb) return;
      mb.cars = mb.cars || [];
      mb.cars.push({
        name: (f.name || '').trim(),
        plate: (f.plate || '').trim(),
        photo: gangCarDraftPhoto || ''
      });
      save('db_map', pins);
      gangCarDraftPhoto = '';
      toast(t('toastSaved'));
      route();
    };
  }

  document.querySelectorAll('[data-delmembercar]').forEach(b => {
    b.onclick = () => {
      const pins = load('db_map');
      const g = pins.find(p => p.id === selectedMapPinId);
      if (!g) return;
      g.members = normalizeGangMembers(g);
      const mb = g.members.find(x => x.id === selectedGangMemberId);
      if (!mb || !mb.cars) return;
      mb.cars.splice(Number(b.dataset.delmembercar), 1);
      save('db_map', pins);
      toast(t('toastDeleted'));
      route();
    };
  });

  const delMbBtn = $('#delGangMemberBtn');
  if (delMbBtn && selectedMapPinId && selectedGangMemberId) {
    delMbBtn.onclick = () => {
      if (confirm(t('gangDelMemberConfirm'))) {
        const pins = load('db_map');
        const g = pins.find(p => p.id === selectedMapPinId);
        if (!g) return;
        g.members = normalizeGangMembers(g).filter(x => x.id !== selectedGangMemberId);
        save('db_map', pins);
        selectedGangMemberId = null;
        toast(t('toastDeleted'));
        route();
      }
    };
  }

  const delPinBtn = $('#delMapPinBtn');
  if (delPinBtn && selectedMapPinId) {
    delPinBtn.onclick = () => {
      if (confirm(t('mapDelPinConfirm'))) {
        createBackupSnapshot(t('backupPreDelete'));
        save('db_map', load('db_map').filter(p => p.id !== selectedMapPinId));
        selectedMapPinId = null;
        selectedGangMemberId = null;
        toast(t('toastDeleted'));
        route();
      }
    };
  }

  // رفع صور وإرسال طلبات العصابات من المحققين + القبول/الرفض من الإدارة
  const subPhotoInp = $('#gangSubPhotoInput');
  if (subPhotoInp) {
    subPhotoInp.onchange = async e => {
      for (const f of (e.target.files || [])) {
        gangSubPhotosDraft.push(await readImg(f));
      }
      e.target.value = '';
      route();
    };
  }
  document.querySelectorAll('[data-rmsubphoto]').forEach(x => {
    x.onclick = () => {
      gangSubPhotosDraft.splice(Number(x.dataset.rmsubphoto), 1);
      route();
    };
  });

  const subForm = $('#gangSubForm');
  if (subForm) {
    subForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const m = me();
      const allGangs = load('db_map');
      const targetObj = allGangs.find(g => g.id === f.targetGangId);
      const list = load('db_gang_submissions');
      list.push({
        id: uid(),
        owner: m.u,
        ownerName: m.name,
        targetGangId: f.targetGangId || '__new__',
        targetGangName: targetObj ? targetObj.name : '',
        name: (f.name || '').trim(),
        role: (f.role || '').trim(),
        fingerprint: (f.fingerprint || '').trim(),
        car: (f.car || '').trim(),
        notes: (f.notes || '').trim(),
        photos: [...gangSubPhotosDraft],
        status: 'pending',
        createdAt: nowStr()
      });
      gangSubPhotosDraft = [];
      save('db_gang_submissions', list);
      logActivity('العصابات', 'رفع طلب بيانات عصابة', `${f.name}`);
      toast(t('gangSubSentToast'));
      route();
    };
  }

  document.querySelectorAll('[data-approvesub]').forEach(btn => {
    btn.onclick = () => {
      const subs = load('db_gang_submissions');
      const sub = subs.find(x => x.id === btn.dataset.approvesub);
      if (!sub) return;
      const gangs = load('db_map');
      if (sub.targetGangId === '__new__') {
        gangs.push({
          id: uid(),
          name: sub.name,
          category: sub.role || '',
          side: gangs.length % 2 === 0 ? 'right' : 'left',
          avatar: sub.photos?.[0] || '',
          boss: '',
          coBoss: '',
          outfitText: '',
          outfitImg: sub.photos?.[1] || '',
          notes: [sub.notes, sub.car ? `سيارات: ${sub.car}` : ''].filter(Boolean).join('\n'),
          members: []
        });
      } else {
        const g = gangs.find(x => x.id === sub.targetGangId);
        if (g) {
          g.members = normalizeGangMembers(g);
          const cars = [];
          if (sub.car) {
            cars.push({ name: sub.car, plate: '', photo: sub.photos?.[1] || '' });
          }
          g.members.push({
            id: uid(),
            name: sub.name,
            role: sub.role || '',
            fingerprint: sub.fingerprint || '',
            photo: sub.photos?.[0] || '',
            cars
          });
          if (sub.notes) {
            g.notes = g.notes ? `${g.notes}\n• ${sub.name}: ${sub.notes}` : `• ${sub.name}: ${sub.notes}`;
          }
        }
      }
      sub.status = 'approved';
      save('db_map', gangs);
      save('db_gang_submissions', subs);
      logActivity('العصابات', 'قبول طلب بيانات عصابة', `${sub.name} (مرسل من: ${sub.ownerName})`);
      toast(t('gangSubApprovedToast'));
      route();
    };
  });

  document.querySelectorAll('[data-rejectsub]').forEach(btn => {
    btn.onclick = () => {
      const subs = load('db_gang_submissions');
      const sub = subs.find(x => x.id === btn.dataset.rejectsub);
      if (!sub) return;
      sub.status = 'rejected';
      save('db_gang_submissions', subs);
      toast(t('gangSubRejectedToast'));
      route();
    };
  });
}

// ---------- قسم detective · protocol (قابل للتعديل والإضافة والحذف بالكامل من الإدارة) ----------
let editingProtoRef = null; // { secId, itemId }

function secVisibilityToggleHtml(secKey) {
  if (!isAdmin()) return '';
  const vis = isSectionVisible(secKey);
  return `
    <span class="tag ${vis ? 'tag-green' : 'tag-red'}">
      <i class="fa-solid ${vis ? 'fa-eye' : 'fa-eye-slash'}"></i>
      ${vis ? t('secVisibleTag') : t('secHiddenTag')}
    </span>
    <button type="button" class="btn ${vis ? 'btn-danger' : 'btn-primary'} btn-sm" data-togglesec="${secKey}">
      <i class="fa-solid ${vis ? 'fa-eye-slash' : 'fa-eye'}"></i>
      <span>${vis ? t('secHideBtn') : t('secShowBtn')}</span>
    </button>`;
}

function protocolPage() {
  const sections = getProtocol();
  const adminMode = isAdmin();
  let editItem = null;
  if (editingProtoRef) {
    const sc = sections.find(s => s.id === editingProtoRef.secId);
    editItem = sc?.items?.find(it => it.id === editingProtoRef.itemId) || null;
  }

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span dir="ltr">${t('protocolTitle')}</span>
      </div>
      <h2 class="page-title" dir="ltr">${t('protocolTitle')}</h2>
    </div>
    <div class="header-actions">
      ${secVisibilityToggleHtml('protocol')}
      ${adminMode ? `<button type="button" id="resetProtoBtn" class="btn btn-outline btn-sm"><i class="fa-solid fa-rotate-left"></i> ${t('protoResetBtn')}</button>` : ''}
    </div>
  </div>

  <div class="proto-stack">
    ${sections.map(sec => `
      <section class="panel-card">
        <div class="panel-header">
          <h3><i class="fa-solid fa-book-open" aria-hidden="true"></i> ${esc(sec.title)}</h3>
          <span class="panel-tag">${(sec.items || []).length}</span>
        </div>
        ${sec.intro ? `<p class="proto-sec-intro">${esc(sec.intro)}</p>` : ''}
        ${sec.note ? `<div class="proto-note">${esc(sec.note)}</div>` : ''}
        <div class="proto-list">
          ${(sec.items || []).map((it, idx) => `
            <div class="proto-item">
              <div class="proto-item-main">
                ${sec.numbered ? `<span class="proto-num">${idx + 1}</span>` : ''}
                <div style="flex:1;min-width:0;">
                  <h4>${esc(it.title)}</h4>
                  <p>${esc(it.body)}</p>
                  ${it.amount ? `<span class="proto-amount" dir="ltr">${esc(it.amount)}</span>` : ''}
                </div>
              </div>
              ${adminMode ? `
                <div class="header-actions">
                  <button type="button" class="btn btn-outline btn-xs" data-editproto="${sec.id}:${it.id}"><i class="fa-solid fa-pen"></i></button>
                  <button type="button" class="btn btn-danger btn-xs" data-delproto="${sec.id}:${it.id}"><i class="fa-solid fa-trash"></i></button>
                </div>` : ''}
            </div>`).join('')}
        </div>
      </section>`).join('')}

    ${adminMode ? `
    <div class="panel-card" id="protoAdminFormCard">
      <div class="panel-header">
        <h3><i class="fa-solid fa-pen-to-square"></i> ${editItem ? t('protoEditItemTitle') : t('protoAddItemTitle')}</h3>
      </div>
      <form id="protoItemForm" class="styled-form">
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('protoSectionLabel')}</label>
            <select name="secId" required>
              ${sections.map(s => `<option value="${esc(s.id)}" ${editingProtoRef && editingProtoRef.secId === s.id ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>${t('protoItemAmount')}</label>
            <input type="text" name="amount" dir="ltr" value="${esc(editItem?.amount || '')}" placeholder="500 – 1,000" />
          </div>
        </div>
        <div class="form-group">
          <label>${t('protoItemTitle')}</label>
          <input type="text" name="title" required value="${esc(editItem?.title || '')}" />
        </div>
        <div class="form-group">
          <label>${t('protoItemBody')}</label>
          <textarea name="body" required>${esc(editItem?.body || '')}</textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> ${t('save')}</button>
          ${editItem ? `<button type="button" id="cancelProtoEditBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
        </div>
      </form>
    </div>` : ''}
  </div>`;
}

function bindProtocol() {
  bindSectionToggleButtons();
  const pf = $('#protoItemForm');
  if (pf) {
    pf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const sections = getProtocol();
      const targetSec = sections.find(s => s.id === f.secId);
      if (!targetSec) return;
      targetSec.items = targetSec.items || [];
      if (editingProtoRef) {
        const oldSec = sections.find(s => s.id === editingProtoRef.secId);
        if (oldSec && oldSec.id !== targetSec.id) {
          oldSec.items = (oldSec.items || []).filter(x => x.id !== editingProtoRef.itemId);
          targetSec.items.push({ id: editingProtoRef.itemId, title: f.title.trim(), body: f.body.trim(), amount: (f.amount || '').trim() });
        } else {
          const it = targetSec.items.find(x => x.id === editingProtoRef.itemId);
          if (it) Object.assign(it, { title: f.title.trim(), body: f.body.trim(), amount: (f.amount || '').trim() });
        }
        editingProtoRef = null;
      } else {
        targetSec.items.push({ id: 'p-' + uid(), title: f.title.trim(), body: f.body.trim(), amount: (f.amount || '').trim() });
      }
      save('db_protocol', sections);
      toast(t('toastSaved'));
      route();
    };
  }
  if ($('#cancelProtoEditBtn')) {
    $('#cancelProtoEditBtn').onclick = () => { editingProtoRef = null; route(); };
  }
  document.querySelectorAll('[data-editproto]').forEach(b => {
    b.onclick = () => {
      const [secId, itemId] = b.dataset.editproto.split(':');
      editingProtoRef = { secId, itemId };
      route();
      setTimeout(() => $('#protoAdminFormCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    };
  });
  document.querySelectorAll('[data-delproto]').forEach(b => {
    b.onclick = () => {
      if (!confirm(t('del') + '?')) return;
      const [secId, itemId] = b.dataset.delproto.split(':');
      const sections = getProtocol();
      const sc = sections.find(s => s.id === secId);
      if (sc) sc.items = (sc.items || []).filter(x => x.id !== itemId);
      save('db_protocol', sections);
      toast(t('toastDeleted'));
      route();
    };
  });
  if ($('#resetProtoBtn')) {
    $('#resetProtoBtn').onclick = () => {
      if (!confirm(t('protoResetBtn') + '?')) return;
      save('db_protocol', DEFAULT_PROTOCOL);
      editingProtoRef = null;
      toast(t('toastSaved'));
      route();
    };
  }
}

// ---------- قسم detective · fund · requests (يفتح تذكرة تلقائياً في التذاكر باسم الدرجة) ----------
let selectedFundTierId = null;
let editingFundTierId = null;

function fundsPage() {
  const m = me();
  const adminMode = isAdmin();
  const tiers = getFundTiers();
  const activeTier = selectedFundTierId ? tiers.find(x => x.id === selectedFundTierId) : null;
  const editTier = editingFundTierId ? tiers.find(x => x.id === editingFundTierId) : null;
  const openTickets = load('db_tickets').filter(tk => tk.status !== 'closed' && (adminMode || tk.owner === m.u));

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span dir="ltr">${t('fundsTitle')}</span>
      </div>
      <h2 class="page-title" dir="ltr">${t('fundsTitle')}</h2>
    </div>
    <div class="header-actions">
      ${secVisibilityToggleHtml('funds')}
    </div>
  </div>

  <div class="fund-hero">
    <h3 style="margin:0 0 6px;font-size:1.35rem;color:var(--fg-strong);"><i class="fa-solid fa-money-bill-transfer" style="color:var(--accent-bright);"></i> ${t('fundHeroTitle')}</h3>
    <p style="margin:0;color:var(--text-secondary);">${t('fundHeroSub')}</p>
    <div class="fund-steps">
      <div>${t('fundStep1')}</div>
      <div>${t('fundStep2')}</div>
      <div>${t('fundStep3')}</div>
    </div>
    <div style="font-size:.86rem;color:var(--accent-bright);font-weight:700;">${t('fundFooterNote')}</div>
  </div>

  <div class="fund-tiers-grid">
    ${tiers.map(tier => `
      <div class="fund-tier-card ${selectedFundTierId === tier.id ? 'selected' : ''}">
        <div class="fund-tier-head">
          <span class="fund-tier-title">${esc(tier.emoji || '🟢')} ${esc(tier.title)}</span>
          <span class="fund-tier-range" dir="ltr">${esc(tier.range)}</span>
        </div>
        <p style="margin:0;font-size:.88rem;color:var(--text-secondary);line-height:1.65;flex:1;">${esc(tier.desc)}</p>
        <div class="header-actions" style="margin-top:8px;">
          <button type="button" class="btn btn-primary btn-xs" style="flex:1;" data-pickfund="${esc(tier.id)}">
            <i class="fa-solid fa-ticket"></i> ${t('fundSelectTierBtn')}
          </button>
          ${adminMode ? `
            <button type="button" class="btn btn-outline btn-xs" data-editfund="${esc(tier.id)}"><i class="fa-solid fa-pen"></i></button>
            <button type="button" class="btn btn-danger btn-xs" data-delfund="${esc(tier.id)}"><i class="fa-solid fa-trash"></i></button>
          ` : ''}
        </div>
      </div>`).join('')}
  </div>

  ${activeTier ? `
  <div class="panel-card" id="fundRequestFormCard" style="margin-bottom:20px;">
    <div class="panel-header">
      <h3><i class="fa-solid fa-receipt"></i> ${t('fundFormTitle')}: ${esc(activeTier.emoji || '')} ${esc(activeTier.title)} (${esc(activeTier.range)})</h3>
      <button type="button" id="closeFundReqBtn" class="btn btn-outline btn-xs">${t('cancel')}</button>
    </div>
    <form id="fundReqForm" class="styled-form">
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('fundLinkedTicket')}</label>
          <select name="linkedTicket">
            <option value="">${t('fundNoOpenTickets')}</option>
            ${openTickets.map(tk => `<option value="${esc(tk.code + ' — ' + tk.subject)}">${esc(tk.code)} — ${esc(tk.subject)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>${t('fundAmountLabel')}</label>
          <input type="text" name="amount" dir="ltr" required placeholder="${esc(activeTier.range)}" />
        </div>
      </div>
      <div class="form-group">
        <label>${t('fundDetailsLabel')}</label>
        <textarea name="details" required></textarea>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary btn-full">
          <i class="fa-solid fa-paper-plane"></i> ${t('fundSubmitBtn')}
        </button>
      </div>
    </form>
  </div>` : ''}

  ${adminMode ? `
  <div class="panel-card" id="fundAdminCard">
    <div class="panel-header">
      <h3><i class="fa-solid fa-sliders"></i> ${t('fundManageTiers')}</h3>
    </div>
    <form id="fundTierAdminForm" class="styled-form">
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('protoItemTitle')}</label>
          <input type="text" name="title" required value="${esc(editTier?.title || '')}" placeholder="معلومة بسيطة" />
        </div>
        <div class="form-group">
          <label>${t('fundRangeLabel')}</label>
          <input type="text" name="range" dir="ltr" required value="${esc(editTier?.range || '')}" placeholder="$500 – 1,000" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('fundEmojiLabel')}</label>
          <input type="text" name="emoji" value="${esc(editTier?.emoji || '🟢')}" />
        </div>
        <div class="form-group">
          <label>${t('protoItemBody')}</label>
          <input type="text" name="desc" required value="${esc(editTier?.desc || '')}" />
        </div>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> ${t('save')}</button>
        ${editTier ? `<button type="button" id="cancelFundTierEditBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
      </div>
    </form>
  </div>` : ''}`;
}

function bindFunds() {
  bindSectionToggleButtons();
  const m = me();
  document.querySelectorAll('[data-pickfund]').forEach(b => {
    b.onclick = () => {
      selectedFundTierId = b.dataset.pickfund;
      route();
      setTimeout(() => $('#fundRequestFormCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    };
  });
  if ($('#closeFundReqBtn')) $('#closeFundReqBtn').onclick = () => { selectedFundTierId = null; route(); };

  const frf = $('#fundReqForm');
  if (frf && selectedFundTierId) {
    frf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const tier = getFundTiers().find(x => x.id === selectedFundTierId);
      if (!tier) return;
      const list = load('db_tickets');
      const code = 'TK-' + String(list.length + 101);
      const time = nowStr();
      const recipients = getTicketRecipients();
      const recStr = recipients[0]?.id || 'Detective Director — Nawaf Nasser';
      const bodyLines = [
        `درجة المعلومة: ${tier.emoji || ''} ${tier.title} (${tier.range})`,
        `المبلغ المصروف: ${f.amount.trim()}`,
        f.linkedTicket ? `تكت المخبر المرتبط: ${f.linkedTicket}` : '',
        `تفاصيل الصرف والحساب:\n${f.details.trim()}`
      ].filter(Boolean).join('\n');

      const tk = {
        id: uid(),
        code,
        owner: m.u,
        ownerName: m.name,
        recipient: recStr,
        subject: tier.title,
        priority: 'high',
        status: 'open',
        ownerVisible: true,
        createdAt: time,
        messages: [{ sender: m.name, isAdmin: isAdmin(), time, text: bodyLines, media: [] }],
        logs: [{ time, actor: m.name, action: t('logOpened'), note: tier.title }]
      };
      list.push(tk);
      save('db_tickets', list);
      logActivity('التعويضات', 'رفع طلب تعويض مخبر', `${tier.title} — المبلغ: ${f.amount}`);
      selectedFundTierId = null;
      selectedTicketId = tk.id;
      toast(t('fundTicketCreated'));
      location.hash = '#tickets';
      route();
    };
  }

  const admForm = $('#fundTierAdminForm');
  if (admForm) {
    admForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const tiers = getFundTiers();
      if (editingFundTierId) {
        const tg = tiers.find(x => x.id === editingFundTierId);
        if (tg) Object.assign(tg, { emoji: f.emoji.trim(), title: f.title.trim(), range: f.range.trim(), desc: f.desc.trim() });
        editingFundTierId = null;
      } else {
        tiers.push({ id: 'ft-' + uid(), emoji: f.emoji.trim() || '🟢', title: f.title.trim(), range: f.range.trim(), desc: f.desc.trim() });
      }
      save('db_funds', tiers);
      toast(t('toastSaved'));
      route();
    };
  }
  if ($('#cancelFundTierEditBtn')) $('#cancelFundTierEditBtn').onclick = () => { editingFundTierId = null; route(); };
  document.querySelectorAll('[data-editfund]').forEach(b => {
    b.onclick = () => {
      editingFundTierId = b.dataset.editfund;
      route();
      setTimeout(() => $('#fundAdminCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    };
  });
  document.querySelectorAll('[data-delfund]').forEach(b => {
    b.onclick = () => {
      if (!confirm(t('del') + '?')) return;
      save('db_funds', getFundTiers().filter(x => x.id !== b.dataset.delfund));
      toast(t('toastDeleted'));
      route();
    };
  });
}

// ---------- قسم آلية عمل قسم التحقيقات (4 صور بالترتيب مع إمكانية التكبير) ----------
function workflowPage() {
  const pages = [1, 2, 3, 4];
  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('workflowTitle')}</span>
      </div>
      <h2 class="page-title">${t('workflowTitle')}</h2>
    </div>
    <div class="header-actions">
      ${secVisibilityToggleHtml('workflow')}
    </div>
  </div>
  <div class="wf-pages">
    ${pages.map(num => `
      <div class="wf-page-card">
        <div class="item-card-top">
          <span class="tag">${t('workflowPageLabel')} ${num} / 4</span>
          <button type="button" class="btn btn-outline btn-xs" data-zoomsrc="assets/workflow/page-${num}.png">
            <i class="fa-solid fa-magnifying-glass-plus"></i> ${t('lbZoomIn')}
          </button>
        </div>
        <img src="assets/workflow/page-${num}.png" alt="${t('workflowTitle')} ${num}" class="wf-page-img" data-zoomsrc="assets/workflow/page-${num}.png" />
      </div>`).join('')}
  </div>`;
}

function bindSectionToggleButtons() {
  document.querySelectorAll('[data-togglesec]').forEach(b => {
    b.onclick = () => {
      toggleSectionVisibility(b.dataset.togglesec);
      toast(t('toastSaved'));
      route();
    };
  });
}

// ---------- زر نسخ منسق لديسكورد + البحث الشامل الفوري (Ctrl + K) ----------
function copyForDiscord(text) {
  navigator.clipboard?.writeText(text).catch(() => {});
  toast(t('copiedDiscordToast'));
}

function openGlobalSearch() {
  const m = me();
  if (!m) return;
  const old = $('#globalSearchOverlay');
  if (old) old.remove();
  const el = document.createElement('div');
  el.id = 'globalSearchOverlay';
  el.className = 'gsearch-overlay';
  el.innerHTML = `
    <div class="gsearch-box">
      <div class="gsearch-input-row">
        <i class="fa-solid fa-magnifying-glass"></i>
        <input type="search" id="gsearchInput" class="gsearch-input" placeholder="${t('gsearchPh')}" autocomplete="off" />
        <button type="button" id="gsearchCloseBtn" class="btn btn-outline btn-xs">ESC</button>
      </div>
      <div class="gsearch-results" id="gsearchResults">
        <div style="text-align:center;padding:24px;color:var(--text-muted);font-size:.88rem;">${t('gsearchEmpty')}</div>
      </div>
    </div>`;
  document.body.appendChild(el);
  const inp = el.querySelector('#gsearchInput');
  const resBox = el.querySelector('#gsearchResults');
  const close = () => el.remove();
  el.querySelector('#gsearchCloseBtn').onclick = close;
  el.onclick = e => { if (e.target.id === 'globalSearchOverlay') close(); };
  inp.focus();

  inp.oninput = () => {
    const q = inp.value.trim().toLowerCase();
    if (!q) {
      resBox.innerHTML = `<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:.88rem;">${t('gsearchEmpty')}</div>`;
      return;
    }
    const hits = [];
    const canSee = k => isAdmin() || isSectionVisible(k);

    if (canSee('map')) {
      load('db_map').forEach(g => {
        if ((g.name || '').toLowerCase().includes(q) || (g.boss || '').toLowerCase().includes(q) || (g.coBoss || '').toLowerCase().includes(q) || (g.category || '').toLowerCase().includes(q)) {
          hits.push({ badge: t('navMap'), title: g.name, sub: g.category || g.boss || '', go: () => { selectedMapPinId = g.id; selectedGangMemberId = null; location.hash = '#map'; route(); } });
        }
        normalizeGangMembers(g).forEach(mb => {
          const carMatch = (mb.cars || []).find(c => (c.name || '').toLowerCase().includes(q) || (c.plate || '').toLowerCase().includes(q));
          if ((mb.name || '').toLowerCase().includes(q) || (mb.fingerprint || '').toLowerCase().includes(q) || carMatch) {
            hits.push({
              badge: g.name,
              title: mb.name + (mb.fingerprint ? ` (${mb.fingerprint})` : ''),
              sub: carMatch ? `🚗 ${carMatch.name} ${carMatch.plate || ''}` : (mb.role || t('navMap')),
              go: () => { selectedMapPinId = g.id; selectedGangMemberId = mb.id; location.hash = '#map'; route(); }
            });
          }
        });
      });
    }

    if (canSee('wanted')) {
      load('db_wanted').forEach(w => {
        if ((w.name || '').toLowerCase().includes(q) || (w.gang || '').toLowerCase().includes(q) || (w.vehicle || '').toLowerCase().includes(q) || (w.reason || '').toLowerCase().includes(q)) {
          hits.push({ badge: t('navWanted'), title: w.name, sub: `${w.vehicle || ''} ${w.reason || ''}`.trim(), go: () => { location.hash = '#wanted'; route(); } });
        }
      });
    }

    if (canSee('reports')) {
      load('reports').filter(r => r.featured || ownsReport(r, m)).forEach(r => {
        if ((r.type || '').toLowerCase().includes(q) || (r.investigator || '').toLowerCase().includes(q) || (r.people || '').toLowerCase().includes(q) || (r.details || '').toLowerCase().includes(q)) {
          hits.push({ badge: t('navReports'), title: `${r.type} — ${r.investigator}`, sub: (r.details || '').slice(0, 70), go: () => { location.hash = '#view/' + r.id; route(); } });
        }
      });
    }

    if (canSee('informants')) {
      load('db_informants').filter(inf => isAdmin() || inf.owner === m.u).forEach(inf => {
        if ((inf.code || '').toLowerCase().includes(q) || (inf.notes || '').toLowerCase().includes(q)) {
          hits.push({ badge: t('navInformants'), title: inf.code, sub: (inf.notes || '').slice(0, 70), go: () => { location.hash = '#informants'; route(); } });
        }
      });
    }

    if (canSee('warrants')) {
      load('db_warrants').forEach(w => {
        if ((w.suspect || '').toLowerCase().includes(q) || (w.charges || '').toLowerCase().includes(q) || (w.location || '').toLowerCase().includes(q)) {
          hits.push({ badge: t('navWarrants'), title: w.suspect, sub: w.charges || '', go: () => { location.hash = '#warrants'; route(); } });
        }
      });
    }

    if (canSee('surveillance')) {
      load('db_surveillance').filter(s => isAdmin() || s.owner === m.u).forEach(s => {
        if ((s.location || '').toLowerCase().includes(q) || (s.target || '').toLowerCase().includes(q) || (s.plate || '').toLowerCase().includes(q) || (s.notes || '').toLowerCase().includes(q)) {
          hits.push({ badge: t('navSurveillance'), title: `${s.target || s.location} ${s.plate ? '(' + s.plate + ')' : ''}`, sub: (s.notes || '').slice(0, 70), go: () => { location.hash = '#surveillance'; route(); } });
        }
      });
    }

    if (!hits.length) {
      resBox.innerHTML = `<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:.88rem;">${t('gsearchNoMatch')}</div>`;
      return;
    }
    resBox.innerHTML = hits.slice(0, 25).map((h, i) => `
      <button type="button" class="gsearch-hit" data-gshit="${i}">
        <div style="min-width:0;">
          <strong>${esc(h.title)}</strong>
          ${h.sub ? `<small>${esc(h.sub)}</small>` : ''}
        </div>
        <span class="tag">${esc(h.badge)}</span>
      </button>`).join('');
    resBox.querySelectorAll('[data-gshit]').forEach(btn => {
      btn.onclick = () => {
        const hit = hits[Number(btn.dataset.gshit)];
        close();
        if (hit) hit.go();
      };
    });
  };
}

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (me()) { e.preventDefault(); openGlobalSearch(); }
  } else if (e.key === 'Escape') {
    $('#globalSearchOverlay')?.remove();
    $('#imgLightbox')?.remove();
  }
});

// ---------- قسم قائمة المطلوبين (Most Wanted / BOLO) ----------
let editingWantedId = null;
let wantedDraftPhoto = '';
let wantedFilter = 'active';

function wantedPage() {
  const list = load('db_wanted');
  const editObj = editingWantedId ? list.find(x => x.id === editingWantedId) : null;
  const filtered = list.slice().reverse().filter(w =>
    wantedFilter === 'all' ? true : (wantedFilter === 'captured' ? w.status === 'captured' : w.status !== 'captured')
  );

  const threatBadge = th => {
    if (th === 'extreme') return `<span class="tag tag-red"><i class="fa-solid fa-triangle-exclamation"></i> ${t('threatExtreme')}</span>`;
    if (th === 'high') return `<span class="tag tag-amber">${t('threatHigh')}</span>`;
    return `<span class="tag">${t('threatLow')}</span>`;
  };

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs"><a class="crumb-link" href="#home">${t('navHome')}</a><span>/</span><span>${t('navWanted')}</span></div>
      <h2 class="page-title">${t('wantedTitle')}</h2>
    </div>
    <div class="header-actions">${secVisibilityToggleHtml('wanted')}</div>
  </div>

  <div class="workspace-grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);">
    <div class="panel-card" id="wantedFormCard">
      <div class="panel-header">
        <h3><i class="fa-solid fa-bullhorn"></i> ${editObj ? t('wantedEditTitle') : t('wantedAddTitle')}</h3>
      </div>
      <form id="wantedForm" class="styled-form">
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('wantedName')}</label>
            <input type="text" name="name" required value="${esc(editObj?.name || '')}" />
          </div>
          <div class="form-group">
            <label>${t('wantedThreat')}</label>
            <select name="threat">
              <option value="low" ${editObj?.threat === 'low' ? 'selected' : ''}>${t('threatLow')}</option>
              <option value="high" ${(!editObj || editObj.threat === 'high') ? 'selected' : ''}>${t('threatHigh')}</option>
              <option value="extreme" ${editObj?.threat === 'extreme' ? 'selected' : ''}>${t('threatExtreme')}</option>
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('wantedGang')}</label>
            <input type="text" name="gang" value="${esc(editObj?.gang || '')}" />
          </div>
          <div class="form-group">
            <label>${t('wantedVehicle')}</label>
            <input type="text" name="vehicle" value="${esc(editObj?.vehicle || '')}" />
          </div>
        </div>
        <div class="form-group">
          <label>${t('wantedReason')}</label>
          <textarea name="reason" required style="min-height:80px;">${esc(editObj?.reason || '')}</textarea>
        </div>
        <div class="form-group">
          <label>${t('wantedPhoto')}</label>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <label class="btn btn-outline btn-xs" for="wantedPhotoFile" style="cursor:pointer;">
              <i class="fa-solid fa-camera"></i> ${t('hierUploadAvatar')}
              <input type="file" id="wantedPhotoFile" accept="image/*" hidden />
            </label>
            ${(wantedDraftPhoto || editObj?.photo) ? `<img src="${esc(wantedDraftPhoto || editObj.photo)}" alt="" style="width:46px;height:46px;border-radius:10px;object-fit:cover;border:2px solid var(--accent);" />` : ''}
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> ${t('save')}</button>
          ${editObj ? `<button type="button" id="cancelWantedEditBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
        </div>
      </form>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-crosshairs"></i> ${t('navWanted')} (${filtered.length})</h3>
        <div class="header-actions">
          <button type="button" class="btn ${wantedFilter === 'active' ? 'btn-primary' : 'btn-outline'} btn-xs" data-wfilter="active">${t('wantedStatusActive')}</button>
          <button type="button" class="btn ${wantedFilter === 'captured' ? 'btn-primary' : 'btn-outline'} btn-xs" data-wfilter="captured">${t('wantedStatusCaptured')}</button>
          <button type="button" class="btn ${wantedFilter === 'all' ? 'btn-primary' : 'btn-outline'} btn-xs" data-wfilter="all">${t('allStatuses')}</button>
        </div>
      </div>
      ${filtered.length
        ? `<div class="cards-grid">${filtered.map(w => `
            <div class="wanted-card ${w.threat === 'extreme' ? 'is-extreme' : ''} ${w.status === 'captured' ? 'is-captured' : ''}">
              <div class="item-card-top">
                ${threatBadge(w.threat)}
                <span class="tag ${w.status === 'captured' ? 'tag-green' : 'tag-red'}">${w.status === 'captured' ? t('wantedStatusCaptured') : t('wantedStatusActive')}</span>
              </div>
              <div class="wanted-head">
                ${w.photo ? `<img src="${esc(w.photo)}" alt="${esc(w.name)}" class="wanted-avatar zoomable-img" data-zoomsrc="${esc(w.photo)}" />` : `<div class="wanted-avatar" style="display:grid;place-items:center;font-size:1.6rem;color:var(--text-muted);"><i class="fa-solid fa-user-secret"></i></div>`}
                <div style="min-width:0;">
                  <h3 style="margin:0;font-size:1.1rem;color:var(--fg-strong);">${esc(w.name)}</h3>
                  ${w.gang ? `<div style="font-size:.8rem;color:var(--accent-bright);font-weight:700;">${esc(w.gang)}</div>` : ''}
                  ${w.vehicle ? `<div style="font-size:.78rem;color:var(--text-muted);"><i class="fa-solid fa-car"></i> ${esc(w.vehicle)}</div>` : ''}
                </div>
              </div>
              <p style="margin:0;font-size:.88rem;color:var(--text-secondary);white-space:pre-wrap;">${esc(w.reason)}</p>
              <div class="item-actions">
                <button type="button" class="btn btn-discord btn-xs" data-copywanted="${w.id}"><i class="fa-brands fa-discord"></i></button>
                <button type="button" class="btn btn-primary btn-xs" data-togglewanted="${w.id}">
                  <i class="fa-solid ${w.status === 'captured' ? 'fa-rotate-left' : 'fa-handcuffs'}"></i>
                  <span>${w.status === 'captured' ? t('wantedReopen') : t('wantedMarkCaptured')}</span>
                </button>
                ${canEdit(w) ? `
                  <button type="button" class="btn btn-outline btn-xs" data-editwanted="${w.id}"><i class="fa-solid fa-pen"></i></button>
                  <button type="button" class="btn btn-danger btn-xs" data-delwanted="${w.id}"><i class="fa-solid fa-trash"></i></button>
                ` : ''}
              </div>
            </div>`).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-bullhorn"></i><span>${t('wantedEmpty')}</span></div>`}
    </div>
  </div>`;
}

function bindWanted() {
  bindSectionToggleButtons();
  document.querySelectorAll('[data-wfilter]').forEach(b => {
    b.onclick = () => { wantedFilter = b.dataset.wfilter; route(); };
  });
  const pf = $('#wantedPhotoFile');
  if (pf) {
    pf.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      wantedDraftPhoto = await readImg(f);
      e.target.value = '';
      route();
    };
  }
  const wf = $('#wantedForm');
  if (wf) {
    wf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const list = load('db_wanted');
      if (editingWantedId) {
        const tg = list.find(x => x.id === editingWantedId);
        if (tg) Object.assign(tg, f, wantedDraftPhoto ? { photo: wantedDraftPhoto } : {});
        editingWantedId = null;
      } else {
        list.push({ id: uid(), owner: me().u, ownerName: me().name, status: 'active', date: nowStr(), photo: wantedDraftPhoto || '', ...f });
      }
      wantedDraftPhoto = '';
      save('db_wanted', list);
      logActivity('المطلوبين', editingWantedId ? 'تعديل مطلوب' : 'إضافة مطلوب', `${f.name} (${f.reason.slice(0, 60)})`);
      toast(t('toastSaved'));
      route();
    };
  }
  if ($('#cancelWantedEditBtn')) $('#cancelWantedEditBtn').onclick = () => { editingWantedId = null; wantedDraftPhoto = ''; route(); };
  document.querySelectorAll('[data-editwanted]').forEach(b => {
    b.onclick = () => { editingWantedId = b.dataset.editwanted; wantedDraftPhoto = ''; route(); setTimeout(() => $('#wantedFormCard')?.scrollIntoView({ behavior: 'smooth' }), 60); };
  });
  document.querySelectorAll('[data-togglewanted]').forEach(b => {
    b.onclick = () => {
      const list = load('db_wanted');
      const tg = list.find(x => x.id === b.dataset.togglewanted);
      if (tg) { tg.status = tg.status === 'captured' ? 'active' : 'captured'; save('db_wanted', list); toast(t('toastSaved')); route(); }
    };
  });
  document.querySelectorAll('[data-delwanted]').forEach(b => {
    b.onclick = () => {
      if (!confirm(t('del') + '?')) return;
      createBackupSnapshot(t('backupPreDelete'));
      save('db_wanted', load('db_wanted').filter(x => x.id !== b.dataset.delwanted));
      toast(t('toastDeleted'));
      route();
    };
  });
  document.querySelectorAll('[data-copywanted]').forEach(b => {
    b.onclick = () => {
      const w = load('db_wanted').find(x => x.id === b.dataset.copywanted);
      if (!w) return;
      copyForDiscord([
        `**🚨 BOLO / مطلوب للعدالة — ${w.name}**`,
        `**الحالة:** ${w.status === 'captured' ? 'تم القبض ✅' : 'مطلوب حالياً 🔴'}`,
        w.gang ? `**العصابة:** ${w.gang}` : '',
        w.vehicle ? `**السيارة واللوحة:** ${w.vehicle}` : '',
        `**التهمة:** ${w.reason}`
      ].filter(Boolean).join('\n'));
    };
  });
}

// ---------- قسم سجل المخبرين (Informants Registry) ----------
let editingInfId = null;

function informantsPage() {
  const m = me();
  const list = load('db_informants').filter(x => isAdmin() || x.owner === m.u);
  const editObj = editingInfId ? list.find(x => x.id === editingInfId) : null;
  const specLabel = sp => ({ gangs: t('infSpecGangs'), weapons: t('infSpecWeapons'), drugs: t('infSpecDrugs') }[sp] || t('infSpecGeneral'));

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs"><a class="crumb-link" href="#home">${t('navHome')}</a><span>/</span><span>${t('navInformants')}</span></div>
      <h2 class="page-title">${t('informantsTitle')}</h2>
    </div>
    <div class="header-actions">
      <a class="btn btn-outline btn-sm" href="#funds"><i class="fa-solid fa-money-bill-transfer"></i> <span dir="ltr">${t('fundsTitle')}</span></a>
      ${secVisibilityToggleHtml('informants')}
    </div>
  </div>

  <div class="workspace-grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.35fr);">
    <div class="panel-card" id="infFormCard">
      <div class="panel-header">
        <h3><i class="fa-solid fa-user-secret"></i> ${editObj ? t('infEditTitle') : t('infAddTitle')}</h3>
      </div>
      <form id="infForm" class="styled-form">
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('infCode')}</label>
            <input type="text" name="code" required value="${esc(editObj?.code || '')}" placeholder="${t('infCodePh')}" />
          </div>
          <div class="form-group">
            <label>${t('infSpec')}</label>
            <select name="spec">
              <option value="gangs" ${editObj?.spec === 'gangs' ? 'selected' : ''}>${t('infSpecGangs')}</option>
              <option value="weapons" ${editObj?.spec === 'weapons' ? 'selected' : ''}>${t('infSpecWeapons')}</option>
              <option value="drugs" ${editObj?.spec === 'drugs' ? 'selected' : ''}>${t('infSpecDrugs')}</option>
              <option value="general" ${editObj?.spec === 'general' ? 'selected' : ''}>${t('infSpecGeneral')}</option>
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('infRating')}</label>
            <select name="rating">
              ${[5, 4, 3, 2, 1].map(n => `<option value="${n}" ${Number(editObj?.rating || 4) === n ? 'selected' : ''}>${'★'.repeat(n)}${'☆'.repeat(5 - n)} (${n}/5)</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>${t('infPaid')}</label>
            <input type="text" name="paid" dir="ltr" value="${esc(editObj?.paid || '0')}" placeholder="1500" />
          </div>
        </div>
        <div class="form-group">
          <label>${t('infNotes')}</label>
          <textarea name="notes" required>${esc(editObj?.notes || '')}</textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> ${t('save')}</button>
          ${editObj ? `<button type="button" id="cancelInfEditBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
        </div>
      </form>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-address-book"></i> ${t('navInformants')}</h3>
        <span class="panel-tag">${list.length}</span>
      </div>
      ${list.length
        ? `<div class="cards-grid">${list.slice().reverse().map(inf => {
            const rt = Math.max(1, Math.min(5, Number(inf.rating || 4)));
            return `
            <div class="item-card">
              <div class="item-card-top">
                <span class="tag">${esc(specLabel(inf.spec))}</span>
                <span class="star-rating">${'★'.repeat(rt)}${'☆'.repeat(5 - rt)}</span>
              </div>
              <h3>${esc(inf.code)}</h3>
              <div class="tk-log-meta">
                <span><i class="fa-solid fa-dollar-sign" style="color:var(--c-green);"></i> ${esc(inf.paid || '0')}</span> •
                <span>${esc(inf.ownerName || '')}</span>
              </div>
              <p>${esc(inf.notes)}</p>
              <div class="item-actions">
                <button type="button" class="btn btn-outline btn-xs" data-editinf="${inf.id}"><i class="fa-solid fa-pen"></i> ${t('edit')}</button>
                <button type="button" class="btn btn-danger btn-xs" data-delinf="${inf.id}"><i class="fa-solid fa-trash"></i> ${t('del')}</button>
              </div>
            </div>`;
          }).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-user-secret"></i><span>${t('infEmpty')}</span></div>`}
    </div>
  </div>`;
}

function bindInformants() {
  bindSectionToggleButtons();
  const infForm = $('#infForm');
  if (infForm) {
    infForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const all = load('db_informants');
      if (editingInfId) {
        const tg = all.find(x => x.id === editingInfId);
        if (tg) Object.assign(tg, f);
        editingInfId = null;
      } else {
        all.push({ id: uid(), owner: me().u, ownerName: me().name, date: nowStr(), ...f });
      }
      save('db_informants', all);
      logActivity('المخبرين', editingInfId ? 'تعديل مخبر' : 'إضافة مخبر', `${f.code}`);
      toast(t('toastSaved'));
      route();
    };
  }
  if ($('#cancelInfEditBtn')) $('#cancelInfEditBtn').onclick = () => { editingInfId = null; route(); };
  document.querySelectorAll('[data-editinf]').forEach(b => {
    b.onclick = () => { editingInfId = b.dataset.editinf; route(); setTimeout(() => $('#infFormCard')?.scrollIntoView({ behavior: 'smooth' }), 60); };
  });
  document.querySelectorAll('[data-delinf]').forEach(b => {
    b.onclick = () => {
      if (!confirm(t('del') + '?')) return;
      createBackupSnapshot(t('backupPreDelete'));
      save('db_informants', load('db_informants').filter(x => x.id !== b.dataset.delinf));
      toast(t('toastDeleted'));
      route();
    };
  });
}

// ---------- قسم مذكرات القبض والتفتيش (Warrants + PDF) ----------
let editingWarrantId = null;

function warrantDocHtml(w) {
  const typeTitle = w.type === 'search' ? t('warTypeSearch') : t('warTypeArrest');
  return `<div class="doc">
    <div class="doc-head">
      <img src="${LOGO}" alt="Detective Bureau" />
      <div class="doc-head-center">
        <h1>${esc(typeTitle)}</h1>
        <div class="doc-sub">${t('docSub')} • #${esc(w.code || '')}</div>
      </div>
      <img src="${LOGO}" alt="LSPD" />
    </div>
    <div class="meta">
      <div class="box"><h4>${t('warSuspect')}</h4><div style="font-size:1.45rem">${fancy(w.suspect)}</div></div>
      <div class="box"><h4>${t('date')}</h4><p>${esc(w.date || '')}</p></div>
      ${w.location ? `<div class="box"><h4>${t('warLocation')}</h4><p>${esc(w.location)}</p></div>` : ''}
      <div class="box"><h4>${t('investigator')}</h4><p>${esc(w.ownerName || '')}</p></div>
    </div>
    <div class="box"><h4>${t('warCharges')}</h4><p>${esc(w.charges)}</p></div>
    <div class="box"><h4>${t('warEvidence')}</h4><p>${esc(w.evidence)}</p></div>
    <div class="sign">
      <div class="sig fancy" style="font-size:2.2rem">${esc(w.approvedBy || w.ownerName || '')}</div>
      <small>${w.approvedBy ? t('warApprovedBy') : t('signature')}</small>
      <img class="lg" src="${LOGO}" alt="Detective Bureau" />
    </div>
  </div>`;
}

function exportWarrantPdf(id) {
  const w = load('db_warrants').find(x => x.id === id);
  if (!w) return;
  $('#printArea').innerHTML = warrantDocHtml(w);
  const old = document.title;
  document.title = 'warrant-' + (w.code || w.suspect);
  setTimeout(() => { window.print(); document.title = old; }, 200);
}

function warrantsPage() {
  const list = load('db_warrants');
  const editObj = editingWarrantId ? list.find(x => x.id === editingWarrantId) : null;
  const adminMode = isAdmin();
  const statusTag = st => {
    if (st === 'executed') return `<span class="tag tag-green"><i class="fa-solid fa-check-double"></i> ${t('warStatusExecuted')}</span>`;
    if (st === 'approved') return `<span class="tag"><i class="fa-solid fa-stamp"></i> ${t('warStatusApproved')}</span>`;
    return `<span class="tag tag-amber"><i class="fa-solid fa-clock"></i> ${t('warStatusPending')}</span>`;
  };

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs"><a class="crumb-link" href="#home">${t('navHome')}</a><span>/</span><span>${t('navWarrants')}</span></div>
      <h2 class="page-title">${t('warrantsTitle')}</h2>
    </div>
    <div class="header-actions">${secVisibilityToggleHtml('warrants')}</div>
  </div>

  <div class="workspace-grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.35fr);">
    <div class="panel-card" id="warFormCard">
      <div class="panel-header">
        <h3><i class="fa-solid fa-gavel"></i> ${editObj ? t('warEditTitle') : t('warAddTitle')}</h3>
      </div>
      <form id="warForm" class="styled-form">
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('warType')}</label>
            <select name="type">
              <option value="arrest" ${(!editObj || editObj.type === 'arrest') ? 'selected' : ''}>${t('warTypeArrest')}</option>
              <option value="search" ${editObj?.type === 'search' ? 'selected' : ''}>${t('warTypeSearch')}</option>
            </select>
          </div>
          <div class="form-group">
            <label>${t('warSuspect')}</label>
            <input type="text" name="suspect" required value="${esc(editObj?.suspect || '')}" />
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('warLocation')}</label>
            <input type="text" name="location" value="${esc(editObj?.location || '')}" />
          </div>
          <div class="form-group">
            <label>${t('warApprovedBy')}</label>
            <input type="text" name="approvedBy" value="${esc(editObj?.approvedBy || '')}" />
          </div>
        </div>
        <div class="form-group">
          <label>${t('warCharges')}</label>
          <input type="text" name="charges" required value="${esc(editObj?.charges || '')}" />
        </div>
        <div class="form-group">
          <label>${t('warEvidence')}</label>
          <textarea name="evidence" required>${esc(editObj?.evidence || '')}</textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> ${t('save')}</button>
          ${editObj ? `<button type="button" id="cancelWarEditBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
        </div>
      </form>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-file-signature"></i> ${t('navWarrants')}</h3>
        <span class="panel-tag">${list.length}</span>
      </div>
      ${list.length
        ? `<div class="cards-grid">${list.slice().reverse().map(w => `
            <div class="item-card">
              <div class="item-card-top">
                <span class="tag tag-muted" dir="ltr">${esc(w.code || '')}</span>
                ${statusTag(w.status)}
              </div>
              <h3>${esc(w.suspect)}</h3>
              <div class="tk-log-meta">
                <strong>${w.type === 'search' ? t('warTypeSearch') : t('warTypeArrest')}</strong> • ${esc(w.date || '')}
              </div>
              <p><strong>${t('warCharges')}:</strong> ${esc(w.charges)}</p>
              <p>${esc((w.evidence || '').slice(0, 120))}${(w.evidence || '').length > 120 ? '...' : ''}</p>
              <div class="item-actions">
                <button type="button" class="btn btn-primary btn-xs" data-printwar="${w.id}"><i class="fa-solid fa-file-pdf"></i> ${t('warPrintBtn')}</button>
                <button type="button" class="btn btn-discord btn-xs" data-copywar="${w.id}"><i class="fa-brands fa-discord"></i></button>
                ${adminMode && w.status === 'pending' ? `<button type="button" class="btn btn-outline btn-xs" data-approvewar="${w.id}"><i class="fa-solid fa-stamp"></i> ${t('warApproveBtn')}</button>` : ''}
                ${w.status !== 'executed' ? `<button type="button" class="btn btn-outline btn-xs" data-execwar="${w.id}"><i class="fa-solid fa-check-double"></i> ${t('warExecuteBtn')}</button>` : ''}
                ${canEdit(w) ? `
                  <button type="button" class="btn btn-outline btn-xs" data-editwar="${w.id}"><i class="fa-solid fa-pen"></i></button>
                  <button type="button" class="btn btn-danger btn-xs" data-delwar="${w.id}"><i class="fa-solid fa-trash"></i></button>
                ` : ''}
              </div>
            </div>`).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-gavel"></i><span>${t('warEmpty')}</span></div>`}
    </div>
  </div>`;
}

function bindWarrants() {
  bindSectionToggleButtons();
  const wf = $('#warForm');
  if (wf) {
    wf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const list = load('db_warrants');
      if (editingWarrantId) {
        const tg = list.find(x => x.id === editingWarrantId);
        if (tg) Object.assign(tg, f);
        editingWarrantId = null;
      } else {
        list.push({
          id: uid(),
          code: 'WR-' + String(list.length + 101),
          owner: me().u,
          ownerName: me().name,
          status: isAdmin() ? 'approved' : 'pending',
          date: nowStr(),
          ...f
        });
      }
      save('db_warrants', list);
      logActivity('المذكرات', editingWarrantId ? 'تعديل مذكرة' : 'إصدار مذكرة', `${f.suspect} — ${f.charges}`);
      toast(t('toastSaved'));
      route();
    };
  }
  if ($('#cancelWarEditBtn')) $('#cancelWarEditBtn').onclick = () => { editingWarrantId = null; route(); };
  document.querySelectorAll('[data-printwar]').forEach(b => { b.onclick = () => exportWarrantPdf(b.dataset.printwar); });
  document.querySelectorAll('[data-editwar]').forEach(b => { b.onclick = () => { editingWarrantId = b.dataset.editwar; route(); setTimeout(() => $('#warFormCard')?.scrollIntoView({ behavior: 'smooth' }), 60); }; });
  document.querySelectorAll('[data-approvewar]').forEach(b => {
    b.onclick = () => {
      const list = load('db_warrants');
      const tg = list.find(x => x.id === b.dataset.approvewar);
      if (tg) { tg.status = 'approved'; tg.approvedBy = tg.approvedBy || me().name; save('db_warrants', list); toast(t('toastSaved')); route(); }
    };
  });
  document.querySelectorAll('[data-execwar]').forEach(b => {
    b.onclick = () => {
      const list = load('db_warrants');
      const tg = list.find(x => x.id === b.dataset.execwar);
      if (tg) { tg.status = 'executed'; save('db_warrants', list); toast(t('toastSaved')); route(); }
    };
  });
  document.querySelectorAll('[data-delwar]').forEach(b => {
    b.onclick = () => {
      if (!confirm(t('del') + '?')) return;
      createBackupSnapshot(t('backupPreDelete'));
      save('db_warrants', load('db_warrants').filter(x => x.id !== b.dataset.delwar));
      toast(t('toastDeleted'));
      route();
    };
  });
  document.querySelectorAll('[data-copywar]').forEach(b => {
    b.onclick = () => {
      const w = load('db_warrants').find(x => x.id === b.dataset.copywar);
      if (!w) return;
      copyForDiscord([
        `**⚖️ ${w.type === 'search' ? 'مذكرة تفتيش ومداهمة' : 'مذكرة قبض رسمية'} (${w.code})**`,
        `**المستهدف:** ${w.suspect}`,
        w.location ? `**الموقع:** ${w.location}` : '',
        `**التهم:** ${w.charges}`,
        `**الأدلة:** ${w.evidence}`,
        `**المحقق:** ${w.ownerName}${w.approvedBy ? ` • **الاعتماد:** ${w.approvedBy}` : ''}`
      ].filter(Boolean).join('\n'));
    };
  });
}

// ---------- قسم مفكرة المراقبة الميدانية (Surveillance Log + تحويل لتقرير رسمي) ----------
let editingSurvId = null;
let survDraftPhoto = '';

function surveillancePage() {
  const m = me();
  const list = load('db_surveillance').filter(x => isAdmin() || x.owner === m.u);
  const editObj = editingSurvId ? list.find(x => x.id === editingSurvId) : null;

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs"><a class="crumb-link" href="#home">${t('navHome')}</a><span>/</span><span>${t('navSurveillance')}</span></div>
      <h2 class="page-title">${t('survTitle')}</h2>
    </div>
    <div class="header-actions">${secVisibilityToggleHtml('surveillance')}</div>
  </div>

  <div class="workspace-grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.35fr);">
    <div class="panel-card" id="survFormCard">
      <div class="panel-header">
        <h3><i class="fa-solid fa-binoculars"></i> ${editObj ? t('survEditTitle') : t('survAddTitle')}</h3>
      </div>
      <form id="survForm" class="styled-form">
        <div class="form-group">
          <label>${t('survLocation')}</label>
          <input type="text" name="location" required value="${esc(editObj?.location || '')}" placeholder="${t('survLocationPh')}" />
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('survTarget')}</label>
            <input type="text" name="target" value="${esc(editObj?.target || '')}" />
          </div>
          <div class="form-group">
            <label>${t('survPlate')}</label>
            <input type="text" name="plate" dir="ltr" value="${esc(editObj?.plate || '')}" />
          </div>
        </div>
        <div class="form-group">
          <label>${t('survNotes')}</label>
          <textarea name="notes" required>${esc(editObj?.notes || '')}</textarea>
        </div>
        <div class="form-group">
          <label>${t('survPhoto')}</label>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <label class="btn btn-outline btn-xs" for="survPhotoFile" style="cursor:pointer;">
              <i class="fa-solid fa-camera"></i> ${t('hierUploadAvatar')}
              <input type="file" id="survPhotoFile" accept="image/*" hidden />
            </label>
            ${(survDraftPhoto || editObj?.photo) ? `<img src="${esc(survDraftPhoto || editObj.photo)}" alt="" style="width:52px;height:40px;border-radius:8px;object-fit:cover;border:1px solid var(--accent);" />` : ''}
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> ${t('save')}</button>
          ${editObj ? `<button type="button" id="cancelSurvEditBtn" class="btn btn-outline">${t('cancel')}</button>` : ''}
        </div>
      </form>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-clipboard-list"></i> ${t('navSurveillance')}</h3>
        <span class="panel-tag">${list.length}</span>
      </div>
      ${list.length
        ? `<div class="cards-grid">${list.slice().reverse().map(s => `
            <div class="item-card">
              <div class="item-card-top">
                <span class="tag"><i class="fa-solid fa-location-dot"></i> ${esc(s.location)}</span>
                <span class="item-date">${esc(s.time || '')}</span>
              </div>
              ${s.target ? `<h3>${esc(s.target)}</h3>` : ''}
              ${s.plate ? `<div class="tk-log-meta"><i class="fa-solid fa-car"></i> <strong dir="ltr">${esc(s.plate)}</strong></div>` : ''}
              <p>${esc(s.notes)}</p>
              ${s.photo ? `<img src="${esc(s.photo)}" alt="" class="th zoomable-img" data-zoomsrc="${esc(s.photo)}" />` : ''}
              <div class="item-actions">
                <button type="button" class="btn btn-primary btn-xs" data-convertsurv="${s.id}"><i class="fa-solid fa-file-export"></i> ${t('survConvertBtn')}</button>
                <button type="button" class="btn btn-outline btn-xs" data-editsurv="${s.id}"><i class="fa-solid fa-pen"></i></button>
                <button type="button" class="btn btn-danger btn-xs" data-delsurv="${s.id}"><i class="fa-solid fa-trash"></i></button>
              </div>
            </div>`).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-binoculars"></i><span>${t('survEmpty')}</span></div>`}
    </div>
  </div>`;
}

function bindSurveillance() {
  bindSectionToggleButtons();
  const pf = $('#survPhotoFile');
  if (pf) {
    pf.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      survDraftPhoto = await readImg(f);
      e.target.value = '';
      route();
    };
  }
  const sf = $('#survForm');
  if (sf) {
    sf.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const all = load('db_surveillance');
      if (editingSurvId) {
        const tg = all.find(x => x.id === editingSurvId);
        if (tg) Object.assign(tg, f, survDraftPhoto ? { photo: survDraftPhoto } : {});
        editingSurvId = null;
      } else {
        all.push({ id: uid(), owner: me().u, ownerName: me().name, time: nowStr(), photo: survDraftPhoto || '', ...f });
      }
      survDraftPhoto = '';
      save('db_surveillance', all);
      logActivity('المراقبة', editingSurvId ? 'تعديل ملاحظة مراقبة' : 'تسجيل ملاحظة مراقبة', `${f.location}${f.target ? ' — ' + f.target : ''}`);
      toast(t('toastSaved'));
      route();
    };
  }
  if ($('#cancelSurvEditBtn')) $('#cancelSurvEditBtn').onclick = () => { editingSurvId = null; survDraftPhoto = ''; route(); };
  document.querySelectorAll('[data-editsurv]').forEach(b => {
    b.onclick = () => { editingSurvId = b.dataset.editsurv; survDraftPhoto = ''; route(); setTimeout(() => $('#survFormCard')?.scrollIntoView({ behavior: 'smooth' }), 60); };
  });
  document.querySelectorAll('[data-delsurv]').forEach(b => {
    b.onclick = () => {
      if (!confirm(t('del') + '?')) return;
      createBackupSnapshot(t('backupPreDelete'));
      save('db_surveillance', load('db_surveillance').filter(x => x.id !== b.dataset.delsurv));
      toast(t('toastDeleted'));
      route();
    };
  });
  document.querySelectorAll('[data-convertsurv]').forEach(b => {
    b.onclick = () => {
      const s = load('db_surveillance').find(x => x.id === b.dataset.convertsurv);
      if (!s) return;
      const R = load('reports');
      const rep = {
        id: uid(),
        owner: me().u,
        date: new Date().toLocaleDateString('ar-SA'),
        featured: false,
        investigator: me().name,
        type: 'مراقبة ميدانية — ' + s.location,
        people: s.target || '',
        details: [
          `الموقع: ${s.location}`,
          s.plate ? `السيارة / اللوحة: ${s.plate}` : '',
          `وقت الرصد: ${s.time}`,
          `التفاصيل:\n${s.notes}`
        ].filter(Boolean).join('\n'),
        detailsImgs: s.photo ? [s.photo] : [],
        result: 'قيد المتابعة والتحري',
        resultImgs: []
      };
      R.push(rep);
      save('reports', R);
      logActivity('المراقبة', 'تحويل ملاحظة مراقبة لتقرير رسمي', rep.type);
      toast(t('survConvertedToast'));
      location.hash = '#view/' + rep.id;
      route();
    };
  });
}

// ---------- صفحة لوقات الحسابات (روم خاص لكل حساب — للإدارة فقط) ----------
function logsPage() {
  if (!isAdmin()) return home();
  const users = load('users');
  const allLogs = load('db_activity_logs');
  const roomLogs = (selectedLogRoom === '__all__'
    ? allLogs
    : allLogs.filter(x => x.user === selectedLogRoom)
  ).slice().reverse();

  const activeUser = selectedLogRoom === '__all__' ? null : users.find(u => u.u === selectedLogRoom);
  const roomTitle = activeUser ? `# ${activeUser.name} (@${activeUser.u})` : `# ${t('logsAllRoom')}`;

  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs"><a class="crumb-link" href="#home">${t('navHome')}</a><span>/</span><span>${t('navLogs')}</span></div>
      <h2 class="page-title">${t('logsTitle')}</h2>
    </div>
    <div class="header-actions">
      <span class="tag"><i class="fa-solid fa-shield-halved"></i> ${t('logsAdminOnly')}</span>
    </div>
  </div>

  <div class="log-rooms-layout">
    <div class="panel-card" style="padding:14px;">
      <div class="panel-header" style="margin-bottom:12px;">
        <h3><i class="fa-solid fa-hashtag"></i> ${t('logsRoomsTitle')}</h3>
        <span class="panel-tag">${users.length}</span>
      </div>
      <div class="log-rooms-sidebar">
        <button type="button" class="log-room-btn ${selectedLogRoom === '__all__' ? 'active' : ''}" data-logroom="__all__">
          <div class="log-room-left">
            <span class="log-room-avatar"><i class="fa-solid fa-layer-group"></i></span>
            <div style="min-width:0;">
              <div class="log-room-name">${t('logsAllRoom')}</div>
            </div>
          </div>
          <span class="log-room-count">${allLogs.length}</span>
        </button>
        ${users.map(u => {
          const cnt = allLogs.filter(x => x.user === u.u).length;
          return `
          <button type="button" class="log-room-btn ${selectedLogRoom === u.u ? 'active' : ''}" data-logroom="${esc(u.u)}">
            <div class="log-room-left">
              <span class="log-room-avatar">${esc(initials(u.name))}</span>
              <div style="min-width:0;">
                <div class="log-room-name"># ${esc(u.name)}</div>
                <div class="log-room-user" dir="ltr">@${esc(u.u)}</div>
              </div>
            </div>
            <span class="log-room-count">${cnt}</span>
          </button>`;
        }).join('')}
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-scroll"></i> ${esc(roomTitle)}</h3>
        <div class="header-actions">
          <input type="search" id="roomLogsSearch" class="compact-input" style="max-width:210px;padding:6px 10px;font-size:.82rem;" placeholder="${t('logsSearchPh')}" />
          <button type="button" id="copyRoomLogsBtn" class="btn btn-discord btn-xs"><i class="fa-brands fa-discord"></i> ${t('copyDiscordBtn')}</button>
          ${roomLogs.length ? `<button type="button" id="clearRoomLogsBtn" class="btn btn-danger btn-xs"><i class="fa-solid fa-trash"></i> ${t('logsClearRoom')}</button>` : ''}
        </div>
      </div>
      <div id="roomLogsFeed" class="log-feed">
        ${renderLogEventsHtml(roomLogs)}
      </div>
    </div>
  </div>`;
}

function renderLogEventsHtml(logs) {
  if (!logs.length) {
    return `<div class="empty-state"><i class="fa-solid fa-scroll"></i><span>${t('logsEmpty')}</span></div>`;
  }
  return logs.map(ev => `
    <div class="log-event-card">
      <div class="log-event-main">
        <div class="log-event-title">
          <span class="tag">${esc(ev.section)}</span>
          <strong>${esc(ev.userName)}</strong>
          <span style="color:var(--text-muted);font-size:.84rem;">${t('logsDidAction')}:</span>
          <strong style="color:var(--accent-bright);">${esc(ev.action)}</strong>
        </div>
        ${ev.details ? `<div class="log-event-details">${esc(ev.details)}</div>` : ''}
      </div>
      <span class="item-date">${esc(ev.time)}</span>
    </div>`).join('');
}

function bindLogs() {
  document.querySelectorAll('[data-logroom]').forEach(btn => {
    btn.onclick = () => {
      selectedLogRoom = btn.dataset.logroom;
      route();
    };
  });

  const getActiveLogs = () => {
    const all = load('db_activity_logs');
    return (selectedLogRoom === '__all__' ? all : all.filter(x => x.user === selectedLogRoom)).slice().reverse();
  };

  const searchInp = $('#roomLogsSearch');
  if (searchInp) {
    searchInp.oninput = () => {
      const q = searchInp.value.trim().toLowerCase();
      const filtered = getActiveLogs().filter(ev =>
        !q ||
        (ev.userName || '').toLowerCase().includes(q) ||
        (ev.section || '').toLowerCase().includes(q) ||
        (ev.action || '').toLowerCase().includes(q) ||
        (ev.details || '').toLowerCase().includes(q)
      );
      $('#roomLogsFeed').innerHTML = renderLogEventsHtml(filtered);
    };
  }

  if ($('#copyRoomLogsBtn')) {
    $('#copyRoomLogsBtn').onclick = () => {
      const logs = getActiveLogs().slice(0, 25);
      if (!logs.length) return;
      const txt = logs.map(ev => `• [${ev.time}] **${ev.userName}** (${ev.section}) — ${ev.action}${ev.details ? `: ${ev.details}` : ''}`).join('\n');
      copyForDiscord(`**📜 سجل اللوقات (${selectedLogRoom === '__all__' ? 'الكل' : selectedLogRoom})**\n${txt}`);
    };
  }

  if ($('#clearRoomLogsBtn')) {
    $('#clearRoomLogsBtn').onclick = () => {
      if (!confirm(t('logsConfirmClear'))) return;
      const all = load('db_activity_logs');
      const remaining = selectedLogRoom === '__all__' ? [] : all.filter(x => x.user !== selectedLogRoom);
      save('db_activity_logs', remaining);
      toast(t('toastDeleted'));
      route();
    };
  }
}

// ---------- تسجيل الدخول ----------
function login() {
  return `
  <div class="login-section-wrap">
    <div class="login-card">
      <div class="login-logo-wrap">
        <img src="${LOGO}" alt="Detective Bureau" class="login-logo-img" />
      </div>
      <h2 class="login-title">${t('loginTitle')}</h2>
      <p class="login-sub">${t('loginSub')}</p>
      <form id="lf" class="styled-form">
        <div class="form-group">
          <label>${t('username')}</label>
          <input type="text" name="u" dir="ltr" required autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" />
        </div>
        <div class="form-group">
          <label>${t('password')}</label>
          <input type="password" name="p" dir="ltr" required autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" />
        </div>
        <div id="err" class="login-error"></div>
        <button type="submit" class="btn btn-primary btn-full">${t('enter')}</button>
      </form>
    </div>
  </div>`;
}
function bindLogin() {
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    await syncFromCloud();
    const f = Object.fromEntries(new FormData(e.target));
    const uname = (f.u || '').trim().toLowerCase();
    const passRaw = String(f.p || '');
    const passTrim = passRaw.trim();
    const u = load('users').find(x => (x.u || '').trim().toLowerCase() === uname);
    const errEl = $('#err');
    const hRaw = await hash(passRaw);
    const hTrim = passTrim !== passRaw ? await hash(passTrim) : hRaw;
    if (!u || (u.h !== hRaw && u.h !== hTrim)) {
      errEl.textContent = t('loginErr');
      errEl.classList.add('show');
      return;
    }
    localStorage.setItem('db_me', u.u);
    sessionStorage.setItem('me', u.u);
    logActivity('الحساب', 'تسجيل دخول', `@${u.u}`, u);
    toast(t('toastLoggedIn'));
    location.hash = '#home';
    route();
  };
}

// ---------- التقارير (كل محقق يرى تقاريره فقط، والإدارة ترى الكل) ----------
function reports() {
  const m = me();
  const R = load('reports').filter(r => ownsReport(r, m));
  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('navReports')}</span>
      </div>
      <h2 class="page-title">${isAdmin() ? t('reportsTitle') : t('myReportsTitle')}</h2>
    </div>
    <div class="header-actions">
      <input type="search" id="reportSearchInput" class="compact-input search-bar" placeholder="${t('searchReportsPh')}" />
      <a class="btn btn-primary btn-sm" href="#new">
        <i class="fa-solid fa-plus" aria-hidden="true"></i>
        <span>${t('newReportBtn')}</span>
      </a>
    </div>
  </div>
  <div class="panel-card">
    <div id="reportsListWrap">
      ${R.length
        ? `<div class="cards-grid">${R.slice().reverse().map(r => reportCard(r)).join('')}</div>`
        : `<div class="empty-state"><i class="fa-solid fa-file-lines" aria-hidden="true"></i><span>${t('noReports')}</span></div>`}
    </div>
  </div>`;
}
function bindReportsSearch() {
  const inp = $('#reportSearchInput');
  if (!inp) return;
  const m = me();
  inp.oninput = () => {
    const q = inp.value.trim().toLowerCase();
    const R = load('reports').filter(r => ownsReport(r, m)).reverse().filter(r =>
      !q ||
      (r.type || '').toLowerCase().includes(q) ||
      (r.investigator || '').toLowerCase().includes(q) ||
      (r.details || '').toLowerCase().includes(q) ||
      (r.people || '').toLowerCase().includes(q)
    );
    $('#reportsListWrap').innerHTML = R.length
      ? `<div class="cards-grid">${R.map(r => reportCard(r)).join('')}</div>`
      : `<div class="empty-state"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><span>${t('noReports')}</span></div>`;
    bindDeleteButtons();
  };
}

let draft, editing, creatingFeatured = false;
function reportForm(id, featuredFlag = false) {
  editing = id ? load('reports').find(r => r.id === id) : null;
  creatingFeatured = !editing && featuredFlag && isAdmin();
  const r = editing || {};
  draft = { detailsImgs: [...(r.detailsImgs || [])], resultImgs: [...(r.resultImgs || [])] };
  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <a class="crumb-link" href="#reports">${t('navReports')}</a>
        <span>/</span>
        <span>${editing ? t('editReport') : t('newReport')}</span>
      </div>
      <h2 class="page-title">${editing ? t('editReport') : t('newReport')}</h2>
    </div>
  </div>
  <div class="panel-card">
    <form id="rf" class="styled-form">
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('investigator')}</label>
          <input type="text" name="investigator" required value="${esc(r.investigator ?? me().name)}" />
        </div>
        <div class="form-group">
          <label>${t('reportType')}</label>
          <input type="text" name="type" required value="${esc(r.type)}" placeholder="${t('reportTypePh')}" />
        </div>
      </div>
      <div class="form-group">
        <label>${t('relatedPeople')}</label>
        <input type="text" name="people" value="${esc(r.people)}" />
      </div>
      <div class="form-group">
        <label>${t('details')}</label>
        <textarea name="details" required>${esc(r.details)}</textarea>
      </div>
      <div class="form-group">
        <label>${t('detailsImgs')}</label>
        ${imgHtml('d')}
      </div>
      <div class="form-group">
        <label>${t('result')}</label>
        <textarea name="result" required>${esc(r.result)}</textarea>
      </div>
      <div class="form-group">
        <label>${t('resultImgs')}</label>
        ${imgHtml('r')}
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">
          <i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>
          <span>${t('saveReport')}</span>
        </button>
        <a class="btn btn-outline" href="#reports">${t('cancel')}</a>
      </div>
    </form>
  </div>`;
}
function bindReport() {
  imgField('d', draft.detailsImgs);
  imgField('r', draft.resultImgs);
  $('#rf').onsubmit = e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const R = load('reports');
    let rep;
    if (editing) {
      rep = R.find(x => x.id === editing.id);
      Object.assign(rep, f, draft);
    } else {
      rep = { id: uid(), owner: me().u, date: new Date().toLocaleDateString('ar-SA'), featured: creatingFeatured, ...f, ...draft };
      R.push(rep);
    }
    save('reports', R);
    logActivity('التقارير', editing ? 'تعديل تقرير تحقيق' : 'إضافة تقرير تحقيق', `${rep.type} — ${rep.investigator}`);
    toast(t('toastSaved'));
    location.hash = '#view/' + rep.id;
  };
}

// ---------- عرض التقرير وتصدير PDF ----------
function docHtml(r) {
  const people = (r.people || '').split(/[,،]/).map(s => s.trim()).filter(Boolean);
  const imgs = a => a?.length ? `<div class="imgs">${a.map(s => `<img src="${s}" alt="">`).join('')}</div>` : '';
  return `<div class="doc">
    <div class="doc-head">
      <img src="${LOGO}" alt="Detective Bureau" />
      <div class="doc-head-center">
        <h1>${t('docTitle')}</h1>
        <div class="doc-sub">${t('docSub')}</div>
      </div>
      <img src="${LOGO}" alt="LSPD" />
    </div>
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
      <img class="lg" src="${LOGO}" alt="Detective Bureau" />
    </div>
  </div>`;
}
function view(id) {
  const r = load('reports').find(x => x.id === id);
  if (!r) return `<div class="empty-state"><i class="fa-solid fa-file-circle-xmark" aria-hidden="true"></i><span>${t('reportNotFound')}</span></div>`;
  const m = me();
  if (!r.featured && !ownsReport(r, m)) {
    return `<div class="empty-state"><i class="fa-solid fa-lock" aria-hidden="true"></i><span>${t('noAccessReport')}</span></div>`;
  }
  window._cur = r;
  return `
  <div class="page-header noprint">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('docTitle')}</span>
      </div>
      <h2 class="page-title">${esc(r.type)}</h2>
    </div>
    <div class="header-actions">
      <button type="button" class="btn btn-discord btn-sm" id="copyReportDiscordBtn">
        <i class="fa-brands fa-discord" aria-hidden="true"></i>
        <span>${t('copyDiscordBtn')}</span>
      </button>
      <button type="button" class="btn btn-primary btn-sm" onclick="exportPdf()">
        <i class="fa-solid fa-file-pdf" aria-hidden="true"></i>
        <span>${t('exportPdf')}</span>
      </button>
      ${canEdit(r) ? `<a class="btn btn-outline btn-sm" href="#edit/${r.id}"><i class="fa-solid fa-pen" aria-hidden="true"></i> ${t('edit')}</a>` : ''}
      <a class="btn btn-outline btn-sm" href="#home">${t('back')}</a>
    </div>
  </div>
  ${docHtml(r)}`;
}
function exportPdf() {
  $('#printArea').innerHTML = docHtml(window._cur);
  const old = document.title;
  document.title = 'report-' + window._cur.type;
  setTimeout(() => {
    window.print();
    document.title = old;
  }, 200);
}

// ---------- الإدارة ----------
function admin() {
  const U = load('users');
  const R = load('reports');
  const C = load('db_cases');
  const TK = load('db_tickets');
  return `
  <div class="page-header">
    <div>
      <div class="breadcrumbs">
        <a class="crumb-link" href="#home">${t('navHome')}</a>
        <span>/</span>
        <span>${t('navAdmin')}</span>
      </div>
      <h2 class="page-title">${t('adminTitle')}</h2>
    </div>
  </div>

  <div class="welcome-stats-strip" style="margin-bottom:20px;">
    <div class="stat-mini-card">
      <span class="stat-mini-label"><i class="fa-solid fa-file-lines" aria-hidden="true"></i> ${t('statReport')}</span>
      <strong class="stat-mini-val">${R.length}</strong>
    </div>
    <div class="stat-mini-card">
      <span class="stat-mini-label"><i class="fa-solid fa-briefcase" aria-hidden="true"></i> ${t('statCases')}</span>
      <strong class="stat-mini-val">${C.length}</strong>
    </div>
    <div class="stat-mini-card">
      <span class="stat-mini-label"><i class="fa-solid fa-ticket" aria-hidden="true"></i> ${t('navTickets')}</span>
      <strong class="stat-mini-val">${TK.length}</strong>
    </div>
    <div class="stat-mini-card">
      <span class="stat-mini-label"><i class="fa-solid fa-users-gear" aria-hidden="true"></i> ${t('statAccount')}</span>
      <strong class="stat-mini-val">${U.length}</strong>
    </div>
  </div>

  <div class="workspace-grid">
    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-user-plus" aria-hidden="true"></i> ${t('addAccountTitle')}</h3>
      </div>
      <form id="uf" class="styled-form">
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('username')}</label>
            <input type="text" name="u" dir="ltr" required autocapitalize="off" autocorrect="off" spellcheck="false" />
          </div>
          <div class="form-group">
            <label>${t('characterName')}</label>
            <input type="text" name="name" id="newAccCharName" required placeholder="${t('characterNamePh')}" />
          </div>
        </div>
        <div class="form-group">
          <label>${t('linkHierarchy')}</label>
          <select name="linkedHierarchyId" id="newAccLinkHierarchy" dir="ltr">
            <option value="">${t('linkHierarchyNone')}</option>
            ${getHierarchy().map(h => `<option value="${esc(h.id)}" data-hname="${esc(h.name)}">${esc(h.rank)} — ${esc(h.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>${t('password')}</label>
            <input type="text" name="p" dir="ltr" required autocapitalize="off" autocorrect="off" spellcheck="false" />
          </div>
          <div class="form-group">
            <label>${t('role')}</label>
            <select name="role">
              <option value="user">${t('roleUser')}</option>
              <option value="admin">${t('roleAdmin')}</option>
            </select>
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary btn-full">
            <i class="fa-solid fa-plus" aria-hidden="true"></i>
            <span>${t('addAccount')}</span>
          </button>
        </div>
      </form>
    </div>

    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-users" aria-hidden="true"></i> ${t('currentAccounts')}</h3>
        <span class="panel-tag">${U.length}</span>
      </div>
      <input type="search" id="accSearchInput" class="compact-input" placeholder="${t('searchAccountsPh')}" style="margin-bottom:14px;" />
      <div class="cards-grid" id="accountsGrid">
        ${renderAccountsCards(U)}
      </div>
    </div>
  </div>

  <div class="panel-card" style="margin-top:20px;">
    <div class="panel-header">
      <h3><i class="fa-solid fa-eye" aria-hidden="true"></i> ${t('secVisTitle')}</h3>
    </div>
    <p style="margin:0 0 14px;color:var(--text-secondary);font-size:.9rem;">${t('secVisDesc')}</p>
    <div class="sec-vis-grid">
      ${MANAGED_SECTIONS.map(sec => {
        const vis = isSectionVisible(sec.key);
        return `
        <div class="sec-vis-row">
          <div>
            <strong>${esc(t(sec.labelKey))}</strong>
            <div><span class="tag ${vis ? 'tag-green' : 'tag-red'}" style="margin-top:4px;">${vis ? t('secVisibleTag') : t('secHiddenTag')}</span></div>
          </div>
          <button type="button" class="btn ${vis ? 'btn-danger' : 'btn-primary'} btn-xs" data-togglesec="${sec.key}">
            <i class="fa-solid ${vis ? 'fa-eye-slash' : 'fa-eye'}"></i>
          </button>
        </div>`;
      }).join('')}
    </div>
  </div>

  <div class="panel-card" style="margin-top:20px;">
    <div class="panel-header">
      <h3><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> ${t('backupTitle')}</h3>
      <span class="panel-tag">${getBackups().length} / ${MAX_BACKUPS}</span>
    </div>
    <p style="margin:0 0 14px;color:var(--text-secondary);font-size:.9rem;">${t('backupDesc')}</p>
    <div class="header-actions" style="margin-bottom:16px;">
      <button type="button" class="btn btn-primary btn-sm" id="createSnapshotBtn">
        <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
        <span>${t('backupCreateBtn')}</span>
      </button>
      <button type="button" class="btn btn-outline btn-sm" id="exportBackupBtn">
        <i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>
        <span>${t('backupExportBtn')}</span>
      </button>
      <label class="btn btn-outline btn-sm" for="importBackupFile" style="cursor:pointer;">
        <i class="fa-solid fa-folder-open" aria-hidden="true"></i>
        <span>${t('backupImportBtn')}</span>
        <input type="file" id="importBackupFile" accept="application/json" hidden />
      </label>
    </div>
    <div id="backupListWrap">
      ${renderBackupList()}
    </div>
  </div>`;
}

function renderBackupList() {
  const list = getBackups();
  if (!list.length) {
    return `<div class="empty-state"><i class="fa-solid fa-clock-rotate-left"></i><span>${t('backupEmpty')}</span></div>`;
  }
  return `<div class="tk-log-list">${list.map(b => `
    <div class="tk-log-row">
      <div class="tk-log-main">
        <strong>${esc(b.reason)}</strong>
        <span class="tk-log-meta">
          ${esc(b.time)} •
          ${t('statReport')}: ${b.counts?.reports ?? 0} •
          ${t('statCases')}: ${b.counts?.cases ?? 0} •
          ${t('navTickets')}: ${b.counts?.tickets ?? 0} •
          ${t('statAccount')}: ${b.counts?.users ?? 0}
        </span>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-primary btn-xs" data-restorebk="${b.id}">
          <i class="fa-solid fa-rotate-left"></i> ${t('backupRestoreBtn')}
        </button>
        <button type="button" class="btn btn-danger btn-xs" data-delbk="${b.id}" title="${t('del')}">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    </div>`).join('')}</div>`;
}

function renderAccountsCards(list) {
  const H = getHierarchy();
  return list.map(u => {
    const linked = H.find(h => h.id === u.linkedHierarchyId);
    return `
    <div class="item-card">
      <div class="item-card-top">
        <span class="tag ${u.role === 'admin' ? '' : 'tag-muted'}">
          ${u.role === 'admin' ? t('roleAdminShort') : t('roleUserShort')}
        </span>
        ${linked ? `<span class="tag tag-green" dir="ltr">${esc(linked.rank)}</span>` : ''}
      </div>
      <h3>${fancy(u.name)}</h3>
      <p>${t('userLabel')}: <strong dir="ltr">${esc(u.u)}</strong></p>
      <div class="form-group" style="margin-top:4px;">
        <select class="compact-input" data-linkh="${esc(u.u)}" dir="ltr" style="padding:6px 8px;font-size:.8rem;">
          <option value="">${t('linkHierarchyNone')}</option>
          ${H.map(h => `<option value="${esc(h.id)}" ${u.linkedHierarchyId === h.id ? 'selected' : ''}>${esc(h.rank)} — ${esc(h.name)}</option>`).join('')}
        </select>
      </div>
      <div class="item-actions">
        <a class="btn btn-outline btn-xs" href="#profile/${encodeURIComponent(u.u)}">
          <i class="fa-solid fa-id-card" aria-hidden="true"></i>
          <span>${t('viewProfile')}</span>
        </a>
        <button type="button" class="btn btn-outline btn-xs" data-pw="${esc(u.u)}">
          <i class="fa-solid fa-key" aria-hidden="true"></i>
          <span>${t('changePw')}</span>
        </button>
        ${u.u !== me().u ? `
          <button type="button" class="btn btn-danger btn-xs" data-du="${esc(u.u)}">
            <i class="fa-solid fa-trash" aria-hidden="true"></i>
            <span>${t('del')}</span>
          </button>` : ''}
      </div>
    </div>`;
  }).join('');
}

function bindAdminActions() {
  document.querySelectorAll('[data-pw]').forEach(b => {
    b.onclick = async () => {
      const p = prompt(t('newPwPrompt'));
      if (!p || !p.trim()) return;
      await syncFromCloud();
      const U = load('users');
      const target = U.find(x => x.u === b.dataset.pw);
      if (!target) return;
      target.h = await hash(p.trim());
      await save('users', U);
      toast(t('pwChanged'));
    };
  });
  document.querySelectorAll('[data-du]').forEach(b => {
    b.onclick = () => {
      if (confirm(t('confirmDelAccount'))) {
        createBackupSnapshot(t('backupPreDelete'));
        save('users', load('users').filter(x => x.u !== b.dataset.du));
        toast(t('toastDeleted'));
        route();
      }
    };
  });
  document.querySelectorAll('[data-linkh]').forEach(sel => {
    sel.onchange = () => {
      const U = load('users');
      const target = U.find(x => x.u === sel.dataset.linkh);
      if (!target) return;
      target.linkedHierarchyId = sel.value || '';
      if (sel.value) {
        const h = getHierarchy().find(x => x.id === sel.value);
        if (h) target.name = h.name;
      }
      save('users', U);
      toast(t('toastSaved'));
      route();
    };
  });
}

function bindBackupActions() {
  const snapBtn = $('#createSnapshotBtn');
  if (snapBtn) {
    snapBtn.onclick = () => {
      createBackupSnapshot(t('backupManualReason'));
      toast(t('backupCreated'));
      route();
    };
  }
  const expBtn = $('#exportBackupBtn');
  if (expBtn) expBtn.onclick = exportBackupJson;

  const impFile = $('#importBackupFile');
  if (impFile) {
    impFile.onchange = e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const parsed = JSON.parse(r.result);
          const data = parsed.data || parsed;
          if (confirm(t('backupConfirmRestore'))) restoreBackupData(data);
        } catch {
          alert(t('backupInvalidFile'));
        }
      };
      r.readAsText(file);
      e.target.value = '';
    };
  }

  document.querySelectorAll('[data-restorebk]').forEach(b => {
    b.onclick = () => {
      const snap = getBackups().find(x => x.id === b.dataset.restorebk);
      if (snap && confirm(t('backupConfirmRestore'))) {
        restoreBackupData(snap.data);
      }
    };
  });

  document.querySelectorAll('[data-delbk]').forEach(b => {
    b.onclick = () => {
      const list = getBackups().filter(x => x.id !== b.dataset.delbk);
      localStorage.setItem(BACKUP_STORAGE_KEY, JSON.stringify(list));
      toast(t('toastDeleted'));
      route();
    };
  });
}

function bindAdmin() {
  const linkSel = $('#newAccLinkHierarchy');
  const charInp = $('#newAccCharName');
  if (linkSel && charInp) {
    linkSel.onchange = () => {
      const opt = linkSel.options[linkSel.selectedIndex];
      const hname = opt?.dataset?.hname || '';
      if (hname) charInp.value = hname;
    };
  }
  $('#uf').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      await syncFromCloud();
      const f = Object.fromEntries(new FormData(e.target));
      const U = load('users');
      f.u = (f.u || '').trim();
      const unameLower = f.u.toLowerCase();
      if (U.some(x => (x.u || '').trim().toLowerCase() === unameLower)) {
        alert(t('userExists'));
        return;
      }
      U.push({
        u: f.u,
        name: (f.name || '').trim(),
        role: f.role,
        linkedHierarchyId: f.linkedHierarchyId || '',
        h: await hash((f.p || '').trim())
      });
      await save('users', U);
      logActivity('الإدارة', 'إنشاء حساب جديد', `${f.name.trim()} (@${f.u})`);
      toast(t('toastAccountAdded'));
      route();
    } finally {
      if (btn) btn.disabled = false;
    }
  };
  const accSearch = $('#accSearchInput');
  if (accSearch) {
    accSearch.oninput = () => {
      const q = accSearch.value.trim().toLowerCase();
      const filtered = load('users').filter(u =>
        !q || u.u.toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q)
      );
      $('#accountsGrid').innerHTML = renderAccountsCards(filtered);
      bindAdminActions();
    };
  }
  bindAdminActions();
  bindBackupActions();
  bindSectionToggleButtons();
}

function bindDeleteButtons() {
  const app = $('#app');
  app.querySelectorAll('[data-del]').forEach(b => {
    b.onclick = () => {
      const r = load('reports').find(x => x.id === b.dataset.del);
      if (r && canEdit(r) && confirm(t('confirmDelReport'))) {
        createBackupSnapshot(t('backupPreDelete'));
        save('reports', load('reports').filter(x => x.id !== r.id));
        toast(t('toastDeleted'));
        route();
      }
    };
  });
}

// ---------- التوجيه (Router — جميع الأقسام للمسجلين فقط + احترام إخفاء الإدارة) ----------
function route() {
  applyLang();
  const h = location.hash.slice(1) || 'home';
  const [p, ...rest] = h.split('/');
  const arg = rest.join('/');
  let page = p;

  // لا يظهر أي قسم قبل تسجيل الدخول
  if (!me()) {
    page = 'login';
  } else {
    if ((p === 'admin' || p === 'logs') && !isAdmin()) page = 'home';
  }

  renderChrome(page);

  const sectionHiddenCheck = key => (!isAdmin() && !isSectionVisible(key));
  const hiddenCard = title => `
    <div class="panel-card" style="text-align:center;padding:56px 24px;">
      <i class="fa-solid fa-eye-slash" style="font-size:2.6rem;color:var(--accent-bright);margin-bottom:12px;"></i>
      <h2 style="margin:0 0 8px;">${esc(title)}</h2>
      <p style="color:var(--text-secondary);margin:0;">${t('secHiddenMsg')}</p>
    </div>`;

  const pages = {
    home,
    login,
    profile: () => sectionHiddenCheck('profile') ? hiddenCard(t('profileTitle')) : profilePage(arg),
    reports: () => sectionHiddenCheck('reports') ? hiddenCard(t('reportsTitle')) : reports(),
    tickets: () => sectionHiddenCheck('tickets') ? hiddenCard(t('ticketsTitle')) : ticketsPage(),
    hierarchy: () => sectionHiddenCheck('hierarchy') ? hiddenCard(t('hierTitleOnly')) : hierarchyPage(),
    map: () => sectionHiddenCheck('map') ? hiddenCard(t('mapTitle')) : mapPage(),
    protocol: () => sectionHiddenCheck('protocol') ? hiddenCard(t('protocolTitle')) : protocolPage(),
    funds: () => sectionHiddenCheck('funds') ? hiddenCard(t('fundsTitle')) : fundsPage(),
    workflow: () => sectionHiddenCheck('workflow') ? hiddenCard(t('workflowTitle')) : workflowPage(),
    wanted: () => sectionHiddenCheck('wanted') ? hiddenCard(t('wantedTitle')) : wantedPage(),
    informants: () => sectionHiddenCheck('informants') ? hiddenCard(t('informantsTitle')) : informantsPage(),
    warrants: () => sectionHiddenCheck('warrants') ? hiddenCard(t('warrantsTitle')) : warrantsPage(),
    surveillance: () => sectionHiddenCheck('surveillance') ? hiddenCard(t('survTitle')) : surveillancePage(),
    logs: logsPage,
    admin,
    new: () => sectionHiddenCheck('reports') ? hiddenCard(t('reportsTitle')) : reportForm(),
    newHome: () => isAdmin() ? reportForm(null, true) : home(),
    edit: () => {
      const r = load('reports').find(x => x.id === arg);
      return r && canEdit(r) ? reportForm(arg) : home();
    },
    view: () => view(arg)
  };

  const app = $('#app');
  app.innerHTML = (pages[page] || (me() ? home : login))();

  if (page === 'home') bindHome();
  if (page === 'login') bindLogin();
  if (page === 'profile' && !sectionHiddenCheck('profile')) bindProfile(arg);
  if (page === 'reports' && !sectionHiddenCheck('reports')) bindReportsSearch();
  if (page === 'tickets' && !sectionHiddenCheck('tickets')) bindTickets();
  if (page === 'hierarchy' && !sectionHiddenCheck('hierarchy')) bindHierarchy();
  if (page === 'map' && !sectionHiddenCheck('map')) bindMap();
  if (page === 'protocol' && !sectionHiddenCheck('protocol')) bindProtocol();
  if (page === 'funds' && !sectionHiddenCheck('funds')) bindFunds();
  if (page === 'workflow' && !sectionHiddenCheck('workflow')) bindSectionToggleButtons();
  if (page === 'wanted' && !sectionHiddenCheck('wanted')) bindWanted();
  if (page === 'informants' && !sectionHiddenCheck('informants')) bindInformants();
  if (page === 'warrants' && !sectionHiddenCheck('warrants')) bindWarrants();
  if (page === 'surveillance' && !sectionHiddenCheck('surveillance')) bindSurveillance();
  if (page === 'logs' && isAdmin()) bindLogs();
  if (page === 'view' && $('#copyReportDiscordBtn') && window._cur) {
    $('#copyReportDiscordBtn').onclick = () => {
      const r = window._cur;
      copyForDiscord([
        `**📋 تقرير تحقيق — ${r.type}**`,
        `**المحقق:** ${r.investigator}`,
        r.people ? `**الأشخاص المرتبطون:** ${r.people}` : '',
        `**التاريخ:** ${r.date || ''}`,
        `**التفاصيل:**\n${r.details}`,
        `**النتيجة:**\n${r.result}`
      ].filter(Boolean).join('\n'));
    };
  }
  if (page === 'new' || page === 'newHome' || page === 'edit') bindReport();
  if (page === 'admin') bindAdmin();
  bindDeleteButtons();
  bindZoomableImages();
  scrollTo(0, 0);
}

addEventListener('hashchange', route);
syncFromCloud().then(initUsers).then(route);

// مزامنة تلقائية في الخلفية عند العودة للصفحة أو كل 25 ثانية (بدون مقاطعة الكتابة في النماذج)
function isTypingInForm() {
  const el = document.activeElement;
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
}
window.addEventListener('focus', () => {
  syncFromCloud().then(ok => { if (ok && !isTypingInForm()) route(); });
});
setInterval(() => {
  if (document.visibilityState === 'visible' && !isTypingInForm()) {
    syncFromCloud().then(ok => { if (ok && !isTypingInForm()) route(); });
  }
}, 25000);
