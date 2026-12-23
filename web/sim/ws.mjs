// @ts-nocheck  (Node code for the dev server; the page's type check doesn't cover it)
// A minimal WebSocket server end (RFC 6455) for the simulated robot: enough
// for small unfragmented text and binary messages, which is all the page and
// the firmware use. Avoids a dependency just for the simulator.

import { createHash } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/**
 * Accepts an HTTP upgrade request. Returns a connection with send(text),
 * close(), vanish() (goes silent without a goodbye, as a robot whose battery is
 * pulled), and the handlers onText(string), onBinary(Buffer), onClose().
 */
export function acceptWebSocket(req, socket) {
  const key = req.headers["sec-websocket-key"];
  const conn = { open: true, onText() {}, onBinary() {}, onClose() {} };
  if (!key) {
    socket.destroy();
    conn.open = false;
    return conn;
  }
  const accept = createHash("sha1").update(key + GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.setNoDelay(true);

  const frame = (op, payload) => {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n])
      : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 0xff])
      : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
    return Buffer.concat([head, payload]);
  };
  const end = () => {
    if (!conn.open) return;
    conn.open = false;
    socket.end();
    conn.onClose();
  };
  conn.send = (text) => { if (conn.open) socket.write(frame(0x1, Buffer.from(text))); };
  conn.close = () => { if (conn.open) socket.write(frame(0x8, Buffer.alloc(0))); end(); };

  let gone = false;
  conn.vanish = () => { gone = true; if (conn.open) { conn.open = false; conn.onClose(); } };

  let buf = Buffer.alloc(0);
  socket.on("data", (data) => {
    if (gone) return;
    buf = Buffer.concat([buf, data]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const mask = masked ? buf.subarray(off, off + 4) : null;
      if (masked) off += 4;
      if (buf.length < off + len) return;
      const payload = Buffer.from(buf.subarray(off, off + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      buf = buf.subarray(off + len);
      if (op === 0x1) conn.onText(payload.toString("utf8"));
      else if (op === 0x2) conn.onBinary(payload);
      else if (op === 0x8) { conn.close(); return; }
      else if (op === 0x9) socket.write(frame(0xA, payload));
    }
  });
  socket.on("close", end);
  socket.on("error", end);
  return conn;
}
