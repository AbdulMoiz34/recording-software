// One video track that stays alive for the whole recording, whatever happens to the screen share.
// MediaRecorder records relay.track; the screen is fed into it. When ChromeOS ends the screen share
// (a teacher stops sharing in Teams), a "paused" picture is shown instead, and Resume feeds the new
// screen into the same track: the recording continues in the same file.
//
// At least one frame is sent every second: without frames, Chrome's recorder holds back every piece,
// the sound included, until the next frame. The timer runs in a worker because Chrome slows down
// timers in background tabs (the teacher is in the Teams tab).

export const relaySupported = () =>
  typeof MediaStreamTrackGenerator === 'function' && typeof MediaStreamTrackProcessor === 'function'
  && typeof OffscreenCanvas === 'function' && typeof Worker === 'function';

let tickUrl = null;

export function createRelay(onError) {
  tickUrl ||= URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' }));
  const gen = new MediaStreamTrackGenerator({ kind: 'video' });
  const writer = gen.writable.getWriter();
  const tick = new Worker(tickUrl);
  let last = null; // the last frame sent, sent again while the screen sends nothing
  let lastAt = 0;
  let ts = 0;
  let feedId = 0;
  let size = { w: 1280, h: 720 };

  // Sends a frame (and closes it). Timestamps always move forward, by 1 ms at least.
  function send(frame) {
    ts = Math.max(Math.round(performance.now() * 1000), ts + 1000);
    const out = new VideoFrame(frame, { timestamp: ts });
    frame.close();
    last?.close();
    last = out.clone();
    lastAt = performance.now();
    writer.write(out).catch(() => {}).finally(() => out.close());
  }

  tick.onmessage = () => { if (last && performance.now() - lastAt > 900) send(last.clone()); };

  // Use this screen from now on (at Start and at Resume).
  async function feed(track) {
    const id = ++feedId;
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return; // the screen share ended: pause() shows the picture
        if (id !== feedId) { value.close(); reader.cancel().catch(() => {}); return; }
        size = { w: value.displayWidth, h: value.displayHeight };
        send(value);
      }
    } catch (e) { onError?.(e); }
  }

  // The screen is gone: show a picture with this text, the same size as the screen was.
  function pause(text) {
    feedId++;
    const c = new OffscreenCanvas(size.w, size.h);
    const g = c.getContext('2d');
    g.fillStyle = '#0c1820';
    g.fillRect(0, 0, size.w, size.h);
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.font = `${Math.round(size.h / 20)}px sans-serif`;
    g.fillText(text, size.w / 2, size.h / 2);
    send(new VideoFrame(c, { timestamp: 0 }));
  }

  function stop() {
    feedId++;
    tick.terminate();
    last?.close();
    last = null;
    writer.close().catch(() => {});
    gen.stop();
  }

  return { track: gen, feed, pause, stop };
}
