import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';

export function Sidebar({ children }) {
  const [collapsed, setCollapsed] = useState(false);

  // Keep the shell grid in sync so the content column resizes smoothly
  useEffect(() => {
    document.querySelector('.shell')?.classList.toggle('sidebar-collapsed', collapsed);
  }, [collapsed]);

  return (
    <aside className={'sidebar' + (collapsed ? ' collapsed' : '')}>
      <button
        className="sidebar-toggle"
        onClick={() => setCollapsed((c) => !c)}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={15} />
      </button>
      {children}
    </aside>
  );
}
