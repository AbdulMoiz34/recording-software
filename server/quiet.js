// Loaded first. Node's built-in SQLite prints an "experimental" warning at every start:
// it is expected (the Node version shipped in the package is pinned), so it is not shown.
// Other warnings still are.
const NEED = [22, 13];
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < NEED[0] || (maj === NEED[0] && min < NEED[1])) {
  console.error(`Taleem Lens needs Node.js ${NEED.join('.')} or newer (this is ${process.version}).`);
  process.exit(1);
}
const emit = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  if (String(warning?.message || warning).includes('SQLite')) return;
  return emit.call(process, warning, ...rest);
};
