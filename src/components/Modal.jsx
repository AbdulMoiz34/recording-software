import { createPortal } from 'react-dom';
import { useEscape } from '../hooks/useEscape.js';

// Renders over the page. Click outside or press Escape to close.
// box: 'padded' | 'wide' | 'confirm' | 'video'
export function Modal({ children, onClose, box = 'padded' }) {
  useEscape(onClose);
  return createPortal(
    <div className="modal" onClick={onClose}>
      <div className={'modal-box ' + box} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
