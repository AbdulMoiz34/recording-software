// Recovery tool, run ON the admin laptop when every administrator password is lost:
//   RESET-ADMIN.bat  (asks for a username and a new password)
// Creates the administrator, or replaces the password if the username exists.
// The server must be stopped while this runs (RESET-ADMIN.bat does it).
import * as S from './settings.js';

const [username, password] = process.argv.slice(2);
if (!S.get().configured) { console.log('Taleem Lens is not set up yet: open it and follow the setup.'); process.exit(1); }
if (!username || String(username).trim().length < 3) { console.log('The username needs at least 3 characters.'); process.exit(1); }
if (!password || String(password).length < 8) { console.log('The password needs at least 8 characters.'); process.exit(1); }

const u = String(username).trim().toLowerCase();
S.update((s) => {
  const a = s.admins.find((x) => x.username === u);
  if (a) { a.hash = S.hash(password); S.endSessions(a); }
  else s.admins.push({ id: S.newId(), username: u, name: u, hash: S.hash(password), createdAt: new Date().toISOString() });
});
console.log(`Done: administrator "${u}" can sign in with the new password.`);
