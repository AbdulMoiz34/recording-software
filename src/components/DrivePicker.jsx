import Icon from './Icon.jsx';
import { mb, onDrive } from '../lib/format.js';

export function DrivePicker({ drives, value, folder, onPick, exclude = '' }) {
  return (
    <div className="drives">
      {drives
        .filter((d) => !exclude || !onDrive(exclude, d.path))
        .map((d) => {
          const usedPct = d.total ? ((d.total - d.free) / d.total) * 100 : 0;
          const on = onDrive(value, d.path);
          return (
            <button
              key={d.path}
              type="button"
              className={'drive' + (on ? ' on' : '')}
              onClick={() => onPick(d.path + folder)}
            >
              <Icon name="drive" size={22} />
              <span className="drive-txt">
                <b>{d.path.replace('\\', '')}</b>
                <small>{mb(d.free)} free of {mb(d.total)}</small>
                <span className="meter"><span style={{ width: usedPct + '%' }} /></span>
              </span>
              {on && <Icon name="checkCircle" size={18} className="drive-check" />}
            </button>
          );
        })}
    </div>
  );
}
