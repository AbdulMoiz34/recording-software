import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../components/Icon.jsx';

// A short message at the bottom of the page for 5 s, with an optional Undo button.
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
    <div className="toast">
      <Icon name="checkCircle" size={17} />
      <span>{toast.text}</span>
      {toast.undo && (
        <button className="link" onClick={() => { const u = toast.undo; setToast(null); u(); }}>
          <Icon name="undo" size={14} />Undo
        </button>
      )}
    </div>,
    document.body,
  );

  return [notify, view];
}
