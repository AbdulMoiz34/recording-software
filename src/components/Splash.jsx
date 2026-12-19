import { LogoFull } from './Icon.jsx';

export function Splash({ children }) {
  return (
    <div className="boot">
      <LogoFull width={240} />
      <p>{children}</p>
    </div>
  );
}
