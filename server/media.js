// The recordings, as the video player gets them. Chrome saves a recording without its length, and without it the
// player downloads the whole file before it starts: slow over Wi-Fi. The index knows the length, so it is written
// into the header while sending. The files on the drive are never changed.
import express from 'express';
import * as st from './store.js';

// In the header, "written by: Chrome" makes room for "length: N ms". Both take 9 bytes, so nothing else moves.
const WRITTEN_BY = Buffer.from('\x57\x41\x86Chrome', 'latin1');

export function addLength(start, seconds) {
  const at = start.subarray(0, 512).indexOf(WRITTEN_BY);
  if (at === -1) return start;
  const out = Buffer.from(start);
  out.set([0x44, 0x89, 0x84], at); // "length", as a 4-byte number
  out.writeFloatBE(seconds * 1000, at + 3);
  out.set([0xec, 0x80], at + 7); // 2 empty bytes
  return out;
}

const setHeaders = (res, file) => { if (/\.webm(\.part)?$/.test(file)) res.setHeader('Content-Type', 'video/webm'); };

export function media(req, res, next) {
  const seconds = st.lengthOf(req.path.slice(1));
  if (seconds) {
    const write = res.write;
    res.write = (data, ...rest) => {
      res.write = write; // only the first piece can hold the header
      const range = res.getHeader('Content-Range');
      return write.call(res, !range || range.startsWith('bytes 0-') ? addLength(data, seconds) : data, ...rest);
    };
  }
  express.static(st.P.rec, { setHeaders })(req, res, next);
}
