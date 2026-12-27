import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';

export function Sidebar({ children, footer }) {
  const [collapsed, setCollapsed] = useState(() => window.innerWidth <= 1100); // small screens start with the narrow menu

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
      {footer && (
        <div className="side-foot">
          {footer(collapsed)}
        </div>
      )}
    </aside>
  );
}
