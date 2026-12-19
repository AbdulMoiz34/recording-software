import Icon from './Icon.jsx';

const ICON = { error: 'x', warn: 'shield', info: 'layers', ok: 'checkCircle' };

export function Alert({ kind = 'error', icon, children, action }) {
  return (
    <div className={'alert ' + kind}>
      <Icon name={icon || ICON[kind]} />
      <span>{children}</span>
      {action}
    </div>
  );
}
