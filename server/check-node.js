// Loaded first: the recordings index uses Node's built-in SQLite, available without a flag since 22.13.
// Node prints an "experimental" note about SQLite at start: harmless.
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) {
  console.error(`LQA Recorder needs Node.js 22.13 or newer (this is ${process.version}).`);
  process.exit(1);
}
