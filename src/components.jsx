// Building blocks shared by every page.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon, { LogoFull } from './icons.jsx';
import { mb, onDrive } from './format.js';

// Escape closes the window that is open
export function useEscape(onClose) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose?.();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
}

// A window over the page: click outside or Escape closes it. `box` adds a class (wide, confirm, video).
export function Modal({ children, onClose, box = 'padded' }) {
  useEscape(onClose);
  return createPortal(
    <div className="modal" onClick={onClose}>
      <div className={'modal-box ' + box} onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>,
    document.body,
  );
}

// A message in the page: kind = error | warn | info | ok; action = a button on its right
const ALERT_ICON = { error: 'x', warn: 'shield', info: 'layers', ok: 'checkCircle' };
export function Alert({ kind = 'error', icon, children, action }) {
  return <div className={'alert ' + kind}><Icon name={icon || ALERT_ICON[kind]} /><span>{children}</span>{action}</div>;
}

// Full page while something loads or waits
export function Splash({ children }) {
  return <div className="boot"><LogoFull width={240} /><p>{children}</p></div>;
}

export function Spinner() { return <span className="spinner" aria-hidden="true" />; }

// A short message at the bottom of the page for 5 s, with an optional Undo
export function useToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const notify = (text, undo = null) => {
    clearTimeout(timer.current);
    setToast({ text, undo });
    timer.current = setTimeout(() => setToast(null), 5000);
  };
  const view = toast && createPortal(
    <div className="toast"><Icon name="checkCircle" size={17} /><span>{toast.text}</span>
      {toast.undo && <button className="link" onClick={() => { const u = toast.undo; setToast(null); u(); }}><Icon name="undo" size={14} />Undo</button>}
    </div>, document.body);
  return [notify, view];
}

// A button's action: busy while it runs, its error kept for display, an optional success message
export function useAction(notify) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn, okMsg) => {
    setBusy(true); setError('');
    try { const r = await fn(); if (okMsg) notify?.(okMsg); return r ?? true; } catch (e) { setError(e.message); return null; } finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}

// The laptop's drives, to pick one: a click sets `<drive>\<folder>`. `exclude`: a path whose drive is not offered.
export function DrivePicker({ drives, value, folder, onPick, exclude = '' }) {
  return (
    <div className="drives">
      {drives.filter((d) => !exclude || !onDrive(exclude, d.path)).map((d) => {
        const usedPct = d.total ? ((d.total - d.free) / d.total) * 100 : 0;
        const on = onDrive(value, d.path);
        return (
          <button key={d.path} type="button" className={'drive' + (on ? ' on' : '')} onClick={() => onPick(d.path + folder)}>
            <Icon name="drive" size={22} />
            <span className="drive-txt"><b>{d.path.replace('\\', '')}</b><small>{mb(d.free)} free of {mb(d.total)}</small>
              <span className="meter"><span style={{ width: usedPct + '%' }} /></span></span>
            {on && <Icon name="checkCircle" size={18} className="drive-check" />}
          </button>
        );
      })}
    </div>
  );
}
