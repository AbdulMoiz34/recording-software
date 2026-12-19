import Icon from './Icon.jsx';

export function ServerChip({ server }) {
  return (
    <div className={'server-chip ' + (server ? 'ok' : server === false ? 'down' : '')}>
      <Icon name="server" size={16} />
      <span>
        <b>Academy server</b>
        <small>{server ? 'Online' : server === false ? 'Not reachable' : 'Checking…'}</small>
      </span>
      <i />
    </div>
  );
}
