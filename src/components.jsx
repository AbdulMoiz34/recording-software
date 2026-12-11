import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';
import { mb } from './format.js';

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
