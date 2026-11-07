// Sends recording pieces to the admin laptop one by one, in order.
// If the network or the server is down (Wi-Fi drop, power cut), pieces stay
// in the queue and are re-sent automatically when the connection comes back.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Uploader {
  constructor(onChange) {
    this.q = [];
    this.busy = false;
    this.online = true;
    this.uploaded = 0;
    this.onChange = onChange;
  }
  push(op) { this.q.push(op); this.emit(); this.pump(); }
  pendingBytes() { return this.q.reduce((a, o) => a + (o.blob?.size || 0), 0); }
  emit() {
    this.onChange?.({ queued: this.q.length, pendingBytes: this.pendingBytes(), online: this.online, uploaded: this.uploaded });
  }
  async idle() { while (this.q.length || this.busy) await sleep(200); }
  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.q.length) {
      const op = this.q[0];
      try {
        await this.send(op);
        this.q.shift();
        if (op.blob) this.uploaded += op.blob.size;
        this.online = true;
        this.emit();
      } catch {
        this.online = false;
        this.emit();
        await sleep(2000);
      }
    }
    this.busy = false;
    this.emit();
  }
  async send(op) {
    let r;
    if (op.type === 'create') {
      r = await fetch('/api/segments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(op.body) });
    } else if (op.type === 'chunk') {
      r = await fetch(`/api/segments/${op.segmentId}/chunks/${op.seq}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: op.blob });
    } else {
      r = await fetch(`/api/segments/${op.segmentId}/finish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ durationSec: op.durationSec }) });
    }
    if (r.status === 404 && op.type !== 'create') return; // segment no longer exists: drop
    if (!r.ok) throw new Error('HTTP ' + r.status);
    op.onDone?.(await r.json());
  }
}
