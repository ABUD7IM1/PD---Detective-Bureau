const $ = s => document.querySelector(s);
const load = k => JSON.parse(localStorage.getItem(k) || '[]');
const BACKUP_KEYS = ['users', 'reports', 'db_cases', 'db_tickets', 'db_hierarchy', 'db_ranks', 'db_map', 'db_settings'];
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
const CLOUD_KEYS = ['users', 'reports', 'db_cases', 'db_tickets', 'db_hierarchy', 'db_ranks', 'db_map', 'db_settings'];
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

// ---------- الصور العسكرية الجاهزة (عيال وبنات) + رفع صورة خاصة ----------
function svgUri(svg) {
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg.trim());
}

const POLICE_AVATARS = [
  {
    id: 'm1',
    label: 'ضابط عسكري',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#1e293b"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#1d3557"/>
      <path d="M52 84l8 16 8-16z" fill="#e2e8f0"/>
      <path d="M58 92h4l2 18h-8z" fill="#0f172a"/>
      <circle cx="76" cy="100" r="5" fill="#fbbf24"/>
      <rect x="48" y="68" width="24" height="18" rx="8" fill="#f1c29b"/>
      <circle cx="60" cy="54" r="21" fill="#f5cba7"/>
      <path d="M36 44c2-15 12-23 24-23s22 8 24 23z" fill="#0f172a"/>
      <rect x="34" y="40" width="52" height="7" rx="3.5" fill="#1e3a8a"/>
      <circle cx="60" cy="31" r="4.5" fill="#fbbf24"/>
      <circle cx="52" cy="54" r="2.6" fill="#0f172a"/><circle cx="68" cy="54" r="2.6" fill="#0f172a"/>
      <path d="M53 64q7 5 14 0" fill="none" stroke="#7c2d12" stroke-width="2.5" stroke-linecap="round"/>
    </svg>`)
  },
  {
    id: 'm2',
    label: 'محقق ملتحي',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#172554"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#1e293b"/>
      <path d="M50 84l10 18 10-18z" fill="#cbd5e1"/>
      <circle cx="78" cy="101" r="5" fill="#f59e0b"/>
      <rect x="49" y="68" width="22" height="18" rx="8" fill="#e6b08a"/>
      <circle cx="60" cy="54" r="21" fill="#edb993"/>
      <path d="M39 51c0-14 9-22 21-22s21 8 21 22c-3-8-10-12-21-12s-18 4-21 12z" fill="#1e1b18"/>
      <path d="M41 58c1 12 9 19 19 19s18-7 19-19c-4 5-10 7-19 7s-15-2-19-7z" fill="#1e1b18"/>
      <circle cx="52" cy="53" r="2.6" fill="#0f172a"/><circle cx="68" cy="53" r="2.6" fill="#0f172a"/>
      <path d="M54 63q6 4 12 0" fill="none" stroke="#f8fafc" stroke-width="2.3" stroke-linecap="round"/>
    </svg>`)
  },
  {
    id: 'm3',
    label: 'قائد تكتيكي',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#0f172a"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#0f172a"/>
      <rect x="38" y="90" width="44" height="30" rx="6" fill="#1e293b"/>
      <circle cx="76" cy="99" r="5" fill="#38bdf8"/>
      <rect x="49" y="68" width="22" height="18" rx="8" fill="#f1c29b"/>
      <circle cx="60" cy="54" r="21" fill="#f5cba7"/>
      <path d="M38 45c2-14 11-22 22-22s20 8 22 22z" fill="#334155"/>
      <rect x="35" y="42" width="50" height="6" rx="3" fill="#0f172a"/>
      <path d="M38 52h-4v10h4M82 52h4v10h-4" stroke="#64748b" stroke-width="3" fill="none"/>
      <rect x="45" y="49" width="13" height="8" rx="3" fill="#0f172a"/>
      <rect x="62" y="49" width="13" height="8" rx="3" fill="#0f172a"/>
      <line x1="58" y1="53" x2="62" y2="53" stroke="#0f172a" stroke-width="2"/>
      <path d="M53 65q7 4 14 0" fill="none" stroke="#7c2d12" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`)
  },
  {
    id: 'm4',
    label: 'رئيس شرطة',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#272013"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#111827"/>
      <path d="M51 84l9 18 9-18z" fill="#ffffff"/>
      <path d="M58 93h4l2 18h-8z" fill="#d97706"/>
      <polygon points="77,94 79,99 84,99 80,102 81,107 77,104 73,107 74,102 70,99 75,99" fill="#fbbf24"/>
      <rect x="49" y="68" width="22" height="18" rx="8" fill="#e6b08a"/>
      <circle cx="60" cy="54" r="21" fill="#f1c29b"/>
      <path d="M35 43c3-15 13-24 25-24s22 9 25 24z" fill="#111827"/>
      <rect x="33" y="40" width="54" height="6" rx="3" fill="#fbbf24"/>
      <polygon points="60,25 62,30 67,30 63,33 64,38 60,35 56,38 57,33 53,30 58,30" fill="#fbbf24"/>
      <circle cx="52" cy="54" r="2.6" fill="#0f172a"/><circle cx="68" cy="54" r="2.6" fill="#0f172a"/>
      <path d="M53 64q7 4 14 0" fill="none" stroke="#7c2d12" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`)
  },
  {
    id: 'f1',
    label: 'ضابطة محجبة',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#1e293b"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#1d3557"/>
      <circle cx="77" cy="100" r="5" fill="#fbbf24"/>
      <path d="M34 62c0-20 11-34 26-34s26 14 26 34c0 14-5 24-12 29H46c-7-5-12-15-12-29z" fill="#0f172a"/>
      <circle cx="60" cy="55" r="19" fill="#f5cba7"/>
      <path d="M40 42c4-11 11-16 20-16s16 5 20 16z" fill="#1e3a8a"/>
      <circle cx="60" cy="34" r="4" fill="#fbbf24"/>
      <circle cx="53" cy="55" r="2.5" fill="#0f172a"/><circle cx="67" cy="55" r="2.5" fill="#0f172a"/>
      <path d="M54 64q6 4 12 0" fill="none" stroke="#9a3412" stroke-width="2.3" stroke-linecap="round"/>
    </svg>`)
  },
  {
    id: 'f2',
    label: 'ضابطة عسكرية',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#172554"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#1e3a8a"/>
      <path d="M52 84l8 15 8-15z" fill="#e2e8f0"/>
      <circle cx="77" cy="100" r="5" fill="#fbbf24"/>
      <path d="M36 55c0-18 10-28 24-28s24 10 24 28v22H36z" fill="#271c19"/>
      <circle cx="60" cy="55" r="19" fill="#f5cba7"/>
      <path d="M36 42c3-14 12-21 24-21s21 7 24 21z" fill="#0f172a"/>
      <rect x="35" y="39" width="50" height="6" rx="3" fill="#2563eb"/>
      <circle cx="60" cy="31" r="4" fill="#fbbf24"/>
      <circle cx="53" cy="55" r="2.5" fill="#0f172a"/><circle cx="67" cy="55" r="2.5" fill="#0f172a"/>
      <path d="M54 64q6 4 12 0" fill="none" stroke="#9a3412" stroke-width="2.3" stroke-linecap="round"/>
    </svg>`)
  },
  {
    id: 'f3',
    label: 'محققة ميدانية',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#0f172a"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#1e293b"/>
      <circle cx="77" cy="100" r="5" fill="#38bdf8"/>
      <circle cx="84" cy="46" r="11" fill="#3b261d"/>
      <path d="M38 54c0-16 10-26 22-26s22 10 22 26v18H38z" fill="#3b261d"/>
      <circle cx="60" cy="55" r="19" fill="#f5cba7"/>
      <path d="M41 49c4-11 11-16 19-16s15 5 19 16c-5-5-12-7-19-7s-14 2-19 7z" fill="#3b261d"/>
      <circle cx="53" cy="56" r="2.5" fill="#0f172a"/><circle cx="67" cy="56" r="2.5" fill="#0f172a"/>
      <path d="M54 65q6 4 12 0" fill="none" stroke="#9a3412" stroke-width="2.3" stroke-linecap="round"/>
    </svg>`)
  },
  {
    id: 'f4',
    label: 'قائدة عسكرية',
    src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="60" fill="#272013"/>
      <path d="M22 120c4-24 18-36 38-36s34 12 38 36z" fill="#111827"/>
      <path d="M52 84l8 16 8-16z" fill="#ffffff"/>
      <polygon points="77,94 79,99 84,99 80,102 81,107 77,104 73,107 74,102 70,99 75,99" fill="#fbbf24"/>
      <path d="M35 60c0-19 11-31 25-31s25 12 25 31c0 12-4 21-10 26H45c-6-5-10-14-10-26z" fill="#1f2937"/>
      <circle cx="60" cy="55" r="19" fill="#f1c29b"/>
      <rect x="35" y="38" width="50" height="6" rx="3" fill="#fbbf24"/>
      <circle cx="53" cy="55" r="2.5" fill="#0f172a"/><circle cx="67" cy="55" r="2.5" fill="#0f172a"/>
      <path d="M54 64q6 4 12 0" fill="none" stroke="#9a3412" stroke-width="2.3" stroke-linecap="round"/>
    </svg>`)
  }
];

function getAvatarSrc(avatar) {
  if (!avatar) return POLICE_AVATARS[0].src;
  if (avatar.startsWith('data:') || avatar.startsWith('http') || avatar.startsWith('assets/')) return avatar;
  const found = POLICE_AVATARS.find(a => a.id === avatar);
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

// ---------- إعدادات الموقع (فتح/إغلاق الخريطة) ----------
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
const isMapOpen = () => getSetting('mapOpen', true) !== false;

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

  const railLink = (hash, pageKey, icon, label) => {
    const isActive = activePage === pageKey ||
      (pageKey === 'reports' && (activePage === 'new' || activePage === 'edit' || activePage === 'view')) ||
      (pageKey === 'tickets' && activePage === 'ticket');
    return `<a href="#${hash}" class="rail-btn ${isActive ? 'active' : ''}" data-p="${pageKey}">
      <span><i class="fa-solid ${icon}" aria-hidden="true"></i></span>
      <em>${label}</em>
    </a>`;
  };

  if (mainGroup) {
    mainGroup.innerHTML =
      railLink('home', 'home', 'fa-house', t('navHome')) +
      (m ? railLink('profile', 'profile', 'fa-user-shield', t('navProfile')) : '') +
      (m ? railLink('reports', 'reports', 'fa-file-lines', t('navReports')) : '') +
      (m ? railLink('new', 'new', 'fa-file-circle-plus', t('navNewReport')) : '') +
      (m ? railLink('tickets', 'tickets', 'fa-ticket', t('navTickets')) : '') +
      railLink('hierarchy', 'hierarchy', 'fa-sitemap', t('navHierarchy')) +
      (isMapOpen() || isAdmin() ? railLink('map', 'map', 'fa-map-location-dot', t('navMap')) : '') +
      (m && m.role === 'admin' ? railLink('admin', 'admin', 'fa-gear', t('navAdmin')) : '');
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

  const actionsHtml = m
    ? `
      <a class="btn btn-primary" href="#profile"><i class="fa-solid fa-user-shield" aria-hidden="true"></i><span>${t('profileTitle')}</span></a>
      <a class="btn btn-outline" href="#new"><i class="fa-solid fa-file-circle-plus" aria-hidden="true"></i><span>${t('newReportBtn')}</span></a>
      <a class="btn btn-outline" href="#tickets"><i class="fa-solid fa-ticket" aria-hidden="true"></i><span>${t('ticketsTitle')}</span></a>
      <a class="btn btn-outline" href="#hierarchy"><i class="fa-solid fa-sitemap" aria-hidden="true"></i><span>${t('hierarchyTitle')}</span></a>
      ${adminMode ? `<a class="btn btn-outline" href="#admin"><i class="fa-solid fa-gear" aria-hidden="true"></i><span>${t('adminTitle')}</span></a>` : ''}
    `
    : `
      <a class="btn btn-primary" href="#login"><i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i><span>${t('navLoginFull')}</span></a>
      <a class="btn btn-outline" href="#hierarchy"><i class="fa-solid fa-sitemap" aria-hidden="true"></i><span>${t('hierarchyTitle')}</span></a>
      <a class="btn btn-outline" href="#home" onclick="document.getElementById('homeReportsPanel')?.scrollIntoView({behavior:'smooth'});return false;"><i class="fa-solid fa-folder-open" aria-hidden="true"></i><span>${t('recentInvestigations')}</span></a>
    `;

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
  if (!adminMode && activeTicketsTab === 'logs') activeTicketsTab = 'list';

  const recipients = getTicketRecipients();
  const allTickets = load('db_tickets');
  // الإدارة ترى كل التذاكر، والمحقق لا يرى إلا تذاكره فقط (صاحب التذكرة فقط)
  const visibleTickets = adminMode
    ? allTickets
    : allTickets.filter(tk => tk.owner === m.u);

  const selected = selectedTicketId ? visibleTickets.find(x => x.id === selectedTicketId) : null;

  // لوقات التذاكر للإدارة فقط
  const allLogs = [];
  if (adminMode) {
    visibleTickets.forEach(tk => {
      (tk.logs || []).forEach(lg => {
        allLogs.push({
          ticketId: tk.code,
          ticketSubject: tk.subject,
          recipient: tk.recipient,
          status: tk.status,
          ...lg
        });
      });
    });
    allLogs.reverse();
  }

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

  ${adminMode ? `
  <div class="pf-tabs" role="tablist">
    <button type="button" class="pf-tab ${activeTicketsTab === 'list' ? 'active' : ''}" data-tktab="list">
      <i class="fa-solid fa-ticket" aria-hidden="true"></i>
      <span>${t('ticketsTabActive')} (${visibleTickets.length})</span>
    </button>
    <button type="button" class="pf-tab ${activeTicketsTab === 'logs' ? 'active' : ''}" data-tktab="logs">
      <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
      <span>${t('ticketsTabLogs')} (${allLogs.length})</span>
    </button>
  </div>` : ''}

  ${activeTicketsTab === 'list' ? `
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
            ${selected.status !== 'closed'
              ? `<button type="button" class="btn btn-outline btn-xs" id="tkReviewBtn">${t('ticketStatusReview')}</button>
                 <button type="button" class="btn btn-danger btn-xs" id="tkCloseBtn"><i class="fa-solid fa-lock"></i> ${t('ticketClose')}</button>`
              : `<button type="button" class="btn btn-primary btn-xs" id="tkReopenBtn"><i class="fa-solid fa-lock-open"></i> ${t('ticketReopen')}</button>`}
          </div>
        </div>

        <div class="tk-thread">
          ${(selected.messages || []).map(msg => `
            <div class="tk-msg ${msg.isAdmin ? 'is-staff' : ''}">
              <div class="tk-msg-head">
                <strong>${esc(msg.sender)}</strong>
                <span class="item-date">${esc(msg.time)}</span>
              </div>
              <p class="tk-msg-body">${esc(msg.text)}</p>
            </div>`).join('')}
        </div>

        ${selected.status !== 'closed' ? `
          <form id="tkReplyForm" class="styled-form" style="margin-top:10px;">
            <div class="form-group">
              <textarea name="reply" required placeholder="${t('ticketReplyPh')}" style="min-height:80px;"></textarea>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-reply"></i> ${t('ticketSendReply')}</button>
            </div>
          </form>` : ''}

        ${adminMode ? `
        <div style="margin-top:22px;padding-top:14px;border-top:1px dashed var(--border-subtle);">
          <h4 style="margin:0 0 10px;color:var(--accent-bright);font-size:.95rem;">
            <i class="fa-solid fa-clock-rotate-left"></i> ${t('ticketViewLogs')}
          </h4>
          <div class="tk-log-list">
            ${(selected.logs || []).slice().reverse().map(lg => `
              <div class="tk-log-row">
                <div class="tk-log-main">
                  <strong>${esc(lg.action)}</strong>
                  <span class="tk-log-meta">${esc(lg.actor)} ${lg.note ? '— ' + esc(lg.note) : ''}</span>
                </div>
                <span class="item-date">${esc(lg.time)}</span>
              </div>`).join('')}
          </div>
        </div>` : ''}
      </div>` : ''}
  ` : `
    <div class="panel-card">
      <div class="panel-header">
        <h3><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> ${t('ticketLogsArchive')}</h3>
        <input type="search" id="tkLogsSearch" class="compact-input search-bar" placeholder="${t('ticketLogsSearchPh')}" />
      </div>
      <div id="tkLogsContainer">
        ${renderTicketLogsRows(allLogs)}
      </div>
    </div>
  `}`;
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
        createdAt: time,
        messages: [{ sender: m.name, isAdmin: isAdmin(), time, text: f.body.trim() }],
        logs: [{ time, actor: m.name, action: t('logOpened'), note: f.recipient }]
      };
      list.push(tk);
      save('db_tickets', list);
      selectedTicketId = tk.id;
      toast(t('toastTicketCreated'));
      route();
    };
  }

  document.querySelectorAll('[data-opentk]').forEach(el => {
    el.onclick = () => {
      selectedTicketId = el.dataset.opentk;
      route();
      setTimeout(() => $('#ticketDetailPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    };
  });

  const rf = $('#tkReplyForm');
  if (rf && selectedTicketId) {
    rf.onsubmit = e => {
      e.preventDefault();
      const txt = new FormData(e.target).get('reply').trim();
      if (!txt) return;
      const list = load('db_tickets');
      const tk = list.find(x => x.id === selectedTicketId);
      if (!tk) return;
      const time = nowStr();
      tk.messages.push({ sender: m.name, isAdmin: isAdmin(), time, text: txt });
      tk.logs.push({ time, actor: m.name, action: t('logReply'), note: txt.slice(0, 70) });
      save('db_tickets', list);
      toast(t('toastReplyAdded'));
      route();
    };
  }

  const updateTkStatus = (newStatus, logKey) => {
    const list = load('db_tickets');
    const tk = list.find(x => x.id === selectedTicketId);
    if (!tk) return;
    tk.status = newStatus;
    tk.logs.push({ time: nowStr(), actor: m.name, action: t(logKey), note: '' });
    save('db_tickets', list);
    toast(t('toastSaved'));
    route();
  };

  if ($('#tkCloseBtn')) $('#tkCloseBtn').onclick = () => updateTkStatus('closed', 'logClosed');
  if ($('#tkReopenBtn')) $('#tkReopenBtn').onclick = () => updateTkStatus('open', 'logReopened');
  if ($('#tkReviewBtn')) $('#tkReviewBtn').onclick = () => updateTkStatus('review', 'logReview');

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

// ---------- قسم الخريطة التفاعلية (قابل للفتح والإغلاق من الإدارة) ----------
let selectedMapPinId = null;
let selectedMapAvatar = 'm1';
let draftPinCoords = { x: 50, y: 50 };

function mapPage() {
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

  const pins = load('db_map');
  const activePin = selectedMapPinId ? pins.find(p => p.id === selectedMapPinId) : null;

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

  <div class="panel-card" style="padding:14px;margin-bottom:20px;">
    <div class="map-canvas" id="investigationMapCanvas">
      <div class="map-radar-ring" style="width:200px;height:200px;"></div>
      <div class="map-radar-ring" style="width:380px;height:380px;"></div>
      <div class="map-radar-ring" style="width:560px;height:560px;"></div>
      <span class="map-coords" dir="ltr">LSPD • TACTICAL BOARD (${pins.length})</span>
      ${pins.length
        ? pins.map(pin => `
            <button type="button" class="map-pin" data-openpin="${pin.id}" style="left:${pin.x ?? 50}%;top:${pin.y ?? 50}%;">
              <div class="map-pin-img-wrap">
                <img src="${esc(getAvatarSrc(pin.avatar))}" alt="${esc(pin.name)}" />
                <span class="map-pin-count">${(pin.names?.length || 0) + (pin.items?.length || 0)}</span>
              </div>
              <span class="map-pin-label">${esc(pin.name)}</span>
              ${pin.category ? `<span class="map-pin-cat">${esc(pin.category)}</span>` : ''}
            </button>`).join('')
        : `<div style="position:absolute;inset:0;display:grid;place-items:center;color:var(--text-muted);padding:20px;text-align:center;">${t('mapEmpty')}</div>`}
    </div>
    ${adminMode ? `<div style="margin-top:8px;font-size:.8rem;color:var(--text-muted);"><i class="fa-solid fa-crosshairs" style="color:var(--accent-bright);"></i> ${t('mapPinHint')} (<span id="mapCoordPreview" dir="ltr">X: ${draftPinCoords.x}% , Y: ${draftPinCoords.y}%</span>)</div>` : ''}
  </div>

  ${adminMode ? `
  <div class="panel-card">
    <div class="panel-header">
      <h3><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${t('mapAddPinTitle')}</h3>
    </div>
    <form id="mapPinForm" class="styled-form">
      <div class="form-row-2">
        <div class="form-group">
          <label>${t('mapPinName')}</label>
          <input type="text" name="name" required placeholder="${t('mapPinNamePh')}" />
        </div>
        <div class="form-group">
          <label>${t('mapPinCat')}</label>
          <input type="text" name="category" placeholder="${t('mapPinCatPh')}" />
        </div>
      </div>
      <div class="form-group">
        <label>${t('hierAvatarLabel')}</label>
        <div class="avatar-picker-grid" id="mapAvatarGrid">
          ${POLICE_AVATARS.map(av => `
            <button type="button" class="avatar-opt ${selectedMapAvatar === av.id ? 'selected' : ''}" data-pickmapav="${av.id}">
              <img src="${av.src}" alt="${esc(av.label)}" />
              <span>${esc(av.label)}</span>
            </button>`).join('')}
        </div>
        <div style="margin-top:8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <label class="btn btn-outline btn-xs" for="mapCustomAvatarFile" style="cursor:pointer;">
            <i class="fa-solid fa-upload"></i> ${t('hierUploadAvatar')}
            <input type="file" id="mapCustomAvatarFile" accept="image/*" hidden />
          </label>
          <img id="mapAvatarPreview" src="${esc(getAvatarSrc(selectedMapAvatar))}" alt="" style="width:42px;height:42px;border-radius:50%;object-fit:cover;border:2px solid var(--accent);" />
        </div>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">
          <i class="fa-solid fa-plus"></i> ${t('mapAddPinBtn')}
        </button>
      </div>
    </form>
  </div>` : ''}

  ${activePin ? `
  <div class="map-modal-overlay" id="mapModalOverlay">
    <div class="map-modal-box">
      <div class="map-modal-head">
        <img src="${esc(getAvatarSrc(activePin.avatar))}" alt="${esc(activePin.name)}" />
        <div style="flex:1;min-width:0;">
          <h3 style="margin:0;font-size:1.35rem;color:var(--fg-strong);">${esc(activePin.name)}</h3>
          ${activePin.category ? `<span class="tag" style="margin-top:6px;">${esc(activePin.category)}</span>` : ''}
        </div>
        <button type="button" id="closeMapModalBtn" class="btn btn-outline btn-xs">${t('mapCloseModal')}</button>
      </div>

      <div>
        <h4 style="margin:0 0 10px;color:var(--accent-bright);"><i class="fa-solid fa-users"></i> ${t('mapRelatedNames')}</h4>
        ${(activePin.names || []).length
          ? `<div class="map-chips">${activePin.names.map((nm, idx) => `
              <span class="map-chip">
                <span>${esc(nm)}</span>
                ${adminMode ? `<button type="button" data-delpinname="${idx}">×</button>` : ''}
              </span>`).join('')}</div>`
          : `<div style="font-size:.86rem;color:var(--text-muted);">${t('mapNoItems')}</div>`}
        ${adminMode ? `
          <form id="addPinNameForm" class="header-actions" style="margin-top:10px;">
            <input type="text" name="val" class="compact-input" style="flex:1;" required placeholder="${t('mapAddNamePh')}" />
            <button type="submit" class="btn btn-primary btn-xs">${t('mapAddBtn')}</button>
          </form>` : ''}
      </div>

      <div>
        <h4 style="margin:0 0 10px;color:var(--accent-bright);"><i class="fa-solid fa-box-archive"></i> ${t('mapRelatedItems')}</h4>
        ${(activePin.items || []).length
          ? `<div class="tk-log-list">${activePin.items.map((it, idx) => `
              <div class="tk-log-row">
                <span>${esc(it)}</span>
                ${adminMode ? `<button type="button" class="btn btn-danger btn-xs" data-delpinitem="${idx}"><i class="fa-solid fa-trash"></i></button>` : ''}
              </div>`).join('')}</div>`
          : `<div style="font-size:.86rem;color:var(--text-muted);">${t('mapNoItems')}</div>`}
        ${adminMode ? `
          <form id="addPinItemForm" class="header-actions" style="margin-top:10px;">
            <input type="text" name="val" class="compact-input" style="flex:1;" required placeholder="${t('mapAddItemPh')}" />
            <button type="submit" class="btn btn-primary btn-xs">${t('mapAddBtn')}</button>
          </form>` : ''}
      </div>

      ${adminMode ? `
        <div style="padding-top:12px;border-top:1px dashed var(--border-subtle);display:flex;justify-content:flex-end;">
          <button type="button" id="delMapPinBtn" class="btn btn-danger btn-xs">
            <i class="fa-solid fa-trash"></i> ${t('del')}
          </button>
        </div>` : ''}
    </div>
  </div>` : ''}`;
}

function bindMap() {
  const toggleBtn = $('#toggleMapOpenBtn');
  if (toggleBtn) {
    toggleBtn.onclick = () => {
      setSetting('mapOpen', !isMapOpen());
      toast(t('toastSaved'));
      route();
    };
  }

  const canvas = $('#investigationMapCanvas');
  if (canvas && isAdmin()) {
    canvas.onclick = e => {
      if (e.target.closest('[data-openpin]')) return;
      const rect = canvas.getBoundingClientRect();
      draftPinCoords = {
        x: Math.max(8, Math.min(92, Math.round(((e.clientX - rect.left) / rect.width) * 100))),
        y: Math.max(12, Math.min(88, Math.round(((e.clientY - rect.top) / rect.height) * 100)))
      };
      const lbl = $('#mapCoordPreview');
      if (lbl) lbl.textContent = `X: ${draftPinCoords.x}% , Y: ${draftPinCoords.y}%`;
    };
  }

  document.querySelectorAll('[data-openpin]').forEach(btn => {
    btn.onclick = () => {
      selectedMapPinId = btn.dataset.openpin;
      route();
    };
  });

  document.querySelectorAll('[data-pickmapav]').forEach(btn => {
    btn.onclick = () => {
      selectedMapAvatar = btn.dataset.pickmapav;
      document.querySelectorAll('#mapAvatarGrid .avatar-opt').forEach(b => b.classList.toggle('selected', b.dataset.pickmapav === selectedMapAvatar));
      const pv = $('#mapAvatarPreview');
      if (pv) pv.src = getAvatarSrc(selectedMapAvatar);
    };
  });

  const customMapAv = $('#mapCustomAvatarFile');
  if (customMapAv) {
    customMapAv.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      selectedMapAvatar = await readAvatarImg(f);
      document.querySelectorAll('#mapAvatarGrid .avatar-opt').forEach(b => b.classList.remove('selected'));
      const pv = $('#mapAvatarPreview');
      if (pv) pv.src = selectedMapAvatar;
      e.target.value = '';
    };
  }

  const pinForm = $('#mapPinForm');
  if (pinForm) {
    pinForm.onsubmit = e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const pins = load('db_map');
      const offset = (pins.length % 5) * 14;
      const pin = {
        id: uid(),
        name: (f.name || '').trim(),
        category: (f.category || '').trim(),
        avatar: selectedMapAvatar || 'm1',
        x: draftPinCoords.x || (20 + offset),
        y: draftPinCoords.y || (30 + (pins.length % 3) * 20),
        names: [],
        items: []
      };
      pins.push(pin);
      save('db_map', pins);
      selectedMapPinId = pin.id;
      draftPinCoords = { x: Math.min(85, 22 + ((pins.length * 17) % 60)), y: Math.min(82, 24 + ((pins.length * 23) % 52)) };
      toast(t('toastSaved'));
      route();
    };
  }

  const closeModal = () => { selectedMapPinId = null; route(); };
  if ($('#closeMapModalBtn')) $('#closeMapModalBtn').onclick = closeModal;
  if ($('#mapModalOverlay')) {
    $('#mapModalOverlay').onclick = e => {
      if (e.target.id === 'mapModalOverlay') closeModal();
    };
  }

  const addNameForm = $('#addPinNameForm');
  if (addNameForm && selectedMapPinId) {
    addNameForm.onsubmit = e => {
      e.preventDefault();
      const val = new FormData(e.target).get('val').trim();
      if (!val) return;
      const pins = load('db_map');
      const pin = pins.find(p => p.id === selectedMapPinId);
      if (!pin) return;
      pin.names = pin.names || [];
      pin.names.push(val);
      save('db_map', pins);
      route();
    };
  }

  const addItemForm = $('#addPinItemForm');
  if (addItemForm && selectedMapPinId) {
    addItemForm.onsubmit = e => {
      e.preventDefault();
      const val = new FormData(e.target).get('val').trim();
      if (!val) return;
      const pins = load('db_map');
      const pin = pins.find(p => p.id === selectedMapPinId);
      if (!pin) return;
      pin.items = pin.items || [];
      pin.items.push(val);
      save('db_map', pins);
      route();
    };
  }

  document.querySelectorAll('[data-delpinname]').forEach(b => {
    b.onclick = () => {
      const pins = load('db_map');
      const pin = pins.find(p => p.id === selectedMapPinId);
      if (!pin) return;
      pin.names.splice(Number(b.dataset.delpinname), 1);
      save('db_map', pins);
      route();
    };
  });

  document.querySelectorAll('[data-delpinitem]').forEach(b => {
    b.onclick = () => {
      const pins = load('db_map');
      const pin = pins.find(p => p.id === selectedMapPinId);
      if (!pin) return;
      pin.items.splice(Number(b.dataset.delpinitem), 1);
      save('db_map', pins);
      route();
    };
  });

  const delPinBtn = $('#delMapPinBtn');
  if (delPinBtn && selectedMapPinId) {
    delPinBtn.onclick = () => {
      if (confirm(t('mapDelPinConfirm'))) {
        createBackupSnapshot(t('backupPreDelete'));
        save('db_map', load('db_map').filter(p => p.id !== selectedMapPinId));
        selectedMapPinId = null;
        toast(t('toastDeleted'));
        route();
      }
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

// ---------- التوجيه (Router) ----------
function route() {
  applyLang();
  const h = location.hash.slice(1) || 'home';
  const [p, ...rest] = h.split('/');
  const arg = rest.join('/');
  const open = ['home', 'login', 'view', 'hierarchy', 'profile', 'map'];
  let page = p;
  if (!open.includes(p) && !me()) page = 'login';
  if (p === 'profile' && !arg && !me()) page = 'login';
  if (p === 'tickets' && !me()) page = 'login';
  if (p === 'admin' && !isAdmin()) page = 'home';

  renderChrome(page);

  const pages = {
    home,
    login,
    profile: () => profilePage(arg),
    reports,
    tickets: ticketsPage,
    hierarchy: hierarchyPage,
    map: mapPage,
    admin,
    new: () => reportForm(),
    newHome: () => isAdmin() ? reportForm(null, true) : home(),
    edit: () => {
      const r = load('reports').find(x => x.id === arg);
      return r && canEdit(r) ? reportForm(arg) : home();
    },
    view: () => view(arg)
  };

  const app = $('#app');
  app.innerHTML = (pages[page] || home)();

  if (page === 'home') bindHome();
  if (page === 'login') bindLogin();
  if (page === 'profile') bindProfile(arg);
  if (page === 'reports') bindReportsSearch();
  if (page === 'tickets') bindTickets();
  if (page === 'hierarchy') bindHierarchy();
  if (page === 'map') bindMap();
  if (page === 'new' || page === 'newHome' || page === 'edit') bindReport();
  if (page === 'admin') bindAdmin();
  bindDeleteButtons();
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
