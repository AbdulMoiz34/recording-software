// Network identity helpers used by route guards and UI routing.
import os from 'node:os';

// True for the admin laptop itself: localhost, or one of its own addresses (opened via its Wi-Fi IP).
// Only there can Settings and administrators be seen or changed.
export const isAdminLaptop = (req) => {
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return true;
  return Object.values(os.networkInterfaces()).flat().some((n) => n?.address === ip);
};

// True for the local machine AND any device on the same private WiFi (RFC 1918).
// Used to allow admin API calls from other laptops on the school network.
export const isPrivateNetwork = (req) => {
  const ip = req.socket.remoteAddress || '';
  if (['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) return true;
  const ipv4 = ip.replace('::ffff:', '');
  if (/^192\.168\./.test(ipv4)) return true;
  if (/^10\./.test(ipv4)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ipv4)) return true;
  return false;
};
