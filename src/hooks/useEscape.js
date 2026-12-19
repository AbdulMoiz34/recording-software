import { useEffect } from 'react';

// Calls onClose when the user presses Escape.
export function useEscape(onClose) {
  useEffect(() => {
    const handler = (e) => e.key === 'Escape' && onClose?.();
    addEventListener('keydown', handler);
    return () => removeEventListener('keydown', handler);
  }, [onClose]);
}
