// Formatting shared by every page (sizes, durations, dates, cabins, names).
export const APP_NAME = 'LQA Recorder'; // the product's name, as shown in every screen

const pad = (n) => String(n).padStart(2, '0');

// Bytes per hour of recording, by quality (video + sound bitrates): used for drive estimates
export const BYTES_PER_HOUR = { class: ((250_000 + 48_000) * 3600) / 8, smooth: ((1_000_000 + 64_000) * 3600) / 8 };

export const mb = (b) => (b == null ? '—' : b >= 1e12 ? +(b / 1e12).toFixed(2) + ' TB' : b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(1) + ' MB');

// 1:05:09 or 5:09 (a video's length)
export const hms = (s) => {
  if (s == null) return '—';
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + pad(m) : m) + ':' + pad(x);
};
// 1 h 05 min or 25 min (time recorded in a day)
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

// 2026-12-11 → 11-12-2026 (the academy's day-month-year, as in the folders)
export const dmy = (key = '') => key.split('-').reverse().join('-');
export const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// Cabin_03 → "Cabin 03" (label) and "03" (number in its badge)
export const cabinLabel = (cabin = '') => cabin.replace('_', ' ');
export const cabinNumber = (cabin = '') => cabin.replace(/\D/g, '');

// A person's initials and a colour that stays the same for the same name
export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const TONES = ['emerald', 'sky', 'violet', 'amber', 'rose', 'teal'];
export function tone(str = '') {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

// Drive letters: does `path` (E:\EDUCATION_SERVER) live on drive `drive` (E:\)?
export const onDrive = (path = '', drive = '') => path.toUpperCase().startsWith(drive.toUpperCase());
