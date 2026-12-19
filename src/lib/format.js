export const APP_NAME = 'LQA Recorder';

const pad = (n) => String(n).padStart(2, '0');

// Estimated bytes per hour of recording at each quality level (video + audio bitrates combined)
export const BYTES_PER_HOUR = { class: ((250_000 + 48_000) * 3600) / 8, smooth: ((1_000_000 + 64_000) * 3600) / 8 };

export const mb = (b) => (b == null ? '—' : b >= 1e12 ? +(b / 1e12).toFixed(2) + ' TB' : b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(1) + ' MB');

// 1:05:09 or 5:09
export const hms = (s) => {
  if (s == null) return '—';
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + pad(m) : m) + ':' + pad(x);
};

// "1 h 05 min" or "25 min"
export const hm = (sec) => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)} min`; };

// "just now", "12 min ago", "3 h ago", "4 days ago"
export const ago = (iso) => {
  if (!iso) return 'never';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 5400) return Math.round(s / 60) + ' min ago';
  if (s < 172800) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
};

// 2026-12-11 → 11-12-2026 (folders use DD-MM-YYYY, queries use YYYY-MM-DD)
export const dmy = (key = '') => key.split('-').reverse().join('-');
export const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// Strip characters that are unsafe for folder names, used when typing the cabin label on the Chromebook
export const sanitizeCabinLabel = (label) =>
  String(label || '').trim().replace(/[^\w\s()-]/g, '').slice(0, 80);

// Extract the numeric part of a cabin identifier for the badge ("Cabin_08_Morning" → "08")
export const cabinNumber = (cabin = '') => {
  const match = String(cabin).match(/\d+/);
  return match ? match[0].padStart(2, '0') : '';
};

// Human-readable label for display ("Cabin_08_Morning" → "Cabin 08 (Morning)")
export const cabinLabel = (cabin = '') => {
  if (!cabin) return '';
  const str = String(cabin);
  if (str.startsWith('Cabin_')) {
    const parts = str.replace('Cabin_', '').split('_');
    const num = parts[0];
    const suffix = parts.slice(1).join(' ');
    return suffix ? `Cabin ${num} (${suffix})` : `Cabin ${num}`;
  }
  return str;
};

// Initials for an avatar ("Ahmed Khan" → "AK")
export const initials = (name = '') =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

// Consistent colour per person name
const TONES = ['emerald', 'sky', 'violet', 'amber', 'rose', 'teal'];
export function tone(str = '') {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

// True when `path` lives on the given drive letter (e.g. E:\EDUCATION_SERVER on E:\)
export const onDrive = (path = '', drive = '') => path.toUpperCase().startsWith(drive.toUpperCase());
