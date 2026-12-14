// Sends recording pieces to the admin laptop one by one, in order.
// Every piece is first saved in the Chromebook's own storage (IndexedDB):
// if the Wi-Fi drops, the power goes out or the tab is closed, nothing is lost.
// Pieces still waiting are sent automatically the next time the page opens.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DB = 'taleem-lens', STORE = 'queue'; // first version's name: renaming it would lose waiting pieces

function openDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key', autoIncrement: true });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
function tx(db, mode, fn) {
  return new Promise((resolve) => {
    if (!db) return resolve(null);
    try {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result ?? null);
      t.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

export class Uploader {
  constructor(onChange) {
    this.q = [];
    this.busy = false;
    this.online = true;
    this.uploaded = 0;
    this.authLost = false;
    this.lastError = '';
    this.failures = 0;
    this.stopped = false;
    this.storageError = false;
    this.waitReason = ''; // why pieces wait: network | drive (admin laptop's drive missing) | full
    this.onChange = onChange;
    this.dbReady = openDb();
  }

  // Pieces left from an earlier session (tab closed, crash, power cut). Returns how many.
  async restore() {
    const db = await this.dbReady;
    const rows = (await tx(db, 'readonly', (s) => s.getAll())) || [];
    if (!rows.length) return 0;
    rows.sort((a, b) => a.key - b.key);
    // files that were never closed: close them after their last piece, with the same cabin's token
    const open = new Map();
    for (const r of rows) {
      const id = r.segmentId || r.body?.segmentId;
      if (r.type === 'finish') open.delete(id); else open.set(id, r);
    }
    this.q.push(...rows);
    for (const [segmentId, r] of open) await this.push({ type: 'finish', segmentId, durationSec: null, auth: r.auth, cabin: r.cabin });
    this.emit();
    this.pump();
    return rows.length;
  }

  // Queued at once (so idle() and Stop see it), saved on the device in the background.
  push(op) {
    const { onDone, ...stored } = op;
    op.saved = this.dbReady.then((db) => tx(db, 'readwrite', (s) => s.add(stored))).then((key) => {
      if (key == null) { this.storageError = true; this.emit(); } // storage full or blocked: only in memory until sent
      return key;
    });
    this.q.push(op);
    this.emit();
    this.pump();
    return op.saved;
  }

  // This Chromebook's current cabin and token: a piece refused because its token is from before
  // an academy code change is sent again with the current token, if it is the same cabin.
  setCurrent(device) { this.current = device || null; }

  // The page is closing: stop sending. Waiting pieces stay on the device
  // and the next uploader (next sign-in) sends them, so two queues never run at once.
  stop() { this.stopped = true; }

  pendingBytes() { return this.q.reduce((a, o) => a + (o.blob?.size || 0), 0); }
  emit() {
    if (this.stopped) return;
    this.onChange?.({ queued: this.q.length, pendingBytes: this.pendingBytes(), online: this.online, uploaded: this.uploaded, authLost: this.authLost, lastError: this.lastError, storageError: this.storageError, waitReason: this.waitReason });
  }
  async idle(maxMs = 20000) {
    const end = Date.now() + maxMs;
    while ((this.q.length || this.busy) && Date.now() < end) await sleep(200);
    return this.q.length === 0;
  }

  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.q.length && !this.stopped) {
      const op = this.q[0];
      try {
        await this.send(op);
        this.q.shift();
        const key = op.key ?? (await op.saved); // restored pieces already have their key
        if (key != null) { const db = await this.dbReady; await tx(db, 'readwrite', (s) => s.delete(key)); }
        if (op.blob) this.uploaded += op.blob.size;
        this.online = true;
        this.authLost = false;
        this.lastError = '';
        this.waitReason = '';
        this.failures = 0;
        this.emit();
      } catch (e) {
        // Never drop a piece: wait and try again (2 s, then longer, up to 30 s)
        this.online = false;
        this.authLost = e.status === 401;
        const cur = this.current;
        if (e.status === 401 && cur && op.cabin === cur.cabin && op.auth !== cur.token) { op.auth = cur.token; this.failures = 0; continue; }
        this.lastError = e.message;
        this.waitReason = e.status === 503 ? 'drive' : e.status === 507 ? 'full' : 'network';
        this.failures += 1;
        this.emit();
        await sleep(Math.min(30000, 2000 * 2 ** Math.min(4, this.failures - 1)));
      }
    }
    this.busy = false;
    this.emit();
  }

  async send(op) {
    // Each piece carries its cabin's token (the right file even if this Chromebook changed cabin since)
    // and this device's clock (X-Client-Time), so the server can correct a wrong clock
    const headers = { 'X-Client-Time': String(Date.now()), ...(op.auth ? { 'X-Upload-Token': op.auth } : {}) };
    let url, body;
    if (op.type === 'create') {
      url = '/api/segments'; headers['Content-Type'] = 'application/json'; body = JSON.stringify(op.body);
    } else if (op.type === 'chunk') {
      url = `/api/segments/${op.segmentId}/chunks/${op.seq}`; headers['Content-Type'] = 'application/octet-stream'; body = op.blob;
    } else {
      url = `/api/segments/${op.segmentId}/finish`; headers['Content-Type'] = 'application/json'; body = JSON.stringify({ durationSec: op.durationSec });
    }
    // A request that gets no answer is abandoned and tried again, so a hung request never freezes the queue
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), op.type === 'chunk' ? 90000 : 20000);
    let r;
    try {
      r = await fetch(url, { method: 'POST', headers, body, signal: ctl.signal });
    } catch (e) {
      const x = new Error(e.name === 'AbortError' ? 'the server did not answer' : 'the server cannot be reached');
      x.status = 0;
      throw x;
    } finally { clearTimeout(timer); }
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      const e = new Error(data.error || 'HTTP ' + r.status);
      e.status = r.status;
      throw e;
    }
    op.onDone?.(await r.json());
  }
}
