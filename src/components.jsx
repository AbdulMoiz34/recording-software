import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';
import { mb } from './format.js';

// A list of words typed one by one (subjects, classes…)
export function TagInput({ value, onChange, placeholder, suggestions = [] }) {
  const [text, setText] = useState('');
  const add = (v) => {
    const parts = String(v).split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
    const next = [...value];
    for (const p of parts) if (!next.some((x) => x.toLowerCase() === p.toLowerCase())) next.push(p);
    onChange(next);
    setText('');
  };
  const missing = suggestions.filter((s) => !value.some((x) => x.toLowerCase() === s.toLowerCase()));
  return (
    <div className="tags">
      <div className="tag-box">
        {value.map((v) => (
          <span key={v} className="tag-item">{v}<button type="button" aria-label={'Remove ' + v} onClick={() => onChange(value.filter((x) => x !== v))}><Icon name="x" size={12} /></button></span>
        ))}
        <input value={text} placeholder={value.length ? 'Add…' : placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ',') && text.trim()) { e.preventDefault(); add(text); }
            if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)} />
      </div>
      {missing.length > 0 && (
        <div className="suggest"><span>Suggestions:</span>{missing.map((s) => <button type="button" key={s} className="chip sm" onClick={() => add(s)}>+ {s}</button>)}</div>
      )}
    </div>
  );
}

export function Modal({ children, onClose, wide }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose?.();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  return createPortal(
    <div className="modal" onClick={onClose}>
      <div className={'modal-box padded' + (wide ? ' wide' : '')} onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>,
    document.body,
  );
}

// Teacher codes: shown once, can be printed as small cards to hand out
export function CodesList({ items, schoolName, url }) {
  function print() {
    const w = window.open('', '_blank', 'width=800,height=900');
    if (!w) return;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Teacher codes</title><style>
      body{font-family:Segoe UI,Arial,sans-serif;margin:24px;color:#0e1b26}
      h1{font-size:18px;margin:0 0 4px}p{margin:0 0 18px;color:#555;font-size:13px}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      .c{border:1.5px dashed #9aa5b1;border-radius:10px;padding:14px 16px;break-inside:avoid}
      .s{font-size:11px;color:#0f766e;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
      .n{font-size:16px;font-weight:700;margin:4px 0}.p{font:700 28px Consolas,monospace;letter-spacing:.3em}
      .u{font-size:11px;color:#555;margin-top:6px}
    </style></head><body><h1>Taleem Lens · teacher codes</h1><p>${esc(schoolName)} — cut along the dotted lines and give each teacher their card. Keep codes private.</p>
    <div class="grid">${items.map((t) => `<div class="c"><div class="s">${esc(schoolName)}</div><div class="n">${esc(t.name)}</div><div>Your code</div><div class="p">${esc(t.pin)}</div>${url ? `<div class="u">Open: ${esc(url)}</div>` : ''}</div>`).join('')}</div>
    <script>window.onload=()=>window.print()</script></body></html>`);
    w.document.close();
  }
  return (
    <div className="codes">
      <table className="codes-table">
        <thead><tr><th>Teacher</th><th>ID</th><th>Code</th></tr></thead>
        <tbody>{items.map((t) => <tr key={t.id}><td><b>{t.name}</b></td><td className="muted">{t.id}</td><td><span className="pin">{t.pin}</span></td></tr>)}</tbody>
      </table>
      <div className="codes-foot">
        <p className="muted small"><Icon name="shield" size={14} />Codes are shown only now. Print them or write them down. A forgotten code can be reset in Settings.</p>
        <button className="btn ghost" onClick={print}><Icon name="file" size={16} />Print code cards</button>
      </div>
    </div>
  );
}

export function DriveCard({ d, selected, onClick }) {
  const usedPct = d.total ? ((d.total - d.free) / d.total) * 100 : 0;
  return (
    <button type="button" className={'drive' + (selected ? ' on' : '')} onClick={onClick}>
      <Icon name="drive" size={22} />
      <span className="drive-txt"><b>{d.path.replace('\\', '')}</b><small>{mb(d.free)} free of {mb(d.total)}</small>
        <span className="meter"><span style={{ width: usedPct + '%' }} /></span></span>
      {selected && <Icon name="checkCircle" size={18} className="drive-check" />}
    </button>
  );
}

export function Spinner() { return <span className="spinner" aria-hidden="true" />; }
