// Small UI helpers shared by pages
export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

const TONES = ['emerald', 'sky', 'violet', 'amber', 'rose', 'teal'];
export function tone(str = '') {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}
