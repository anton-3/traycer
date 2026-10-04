// Exercise mobile reconnects without camera hardware, network traffic, or real timeouts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../../vision/static/camera.html'), 'utf8');
const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = () => new Promise(setImmediate);

function harness(locationOverrides = {}) {
  let now = 1000, serial = 0; // performance.now() is never 0 on a real page; 0 is the watchdog sentinel
  const timers = new Map(), intervals = new Map(), sockets = [], encodes = [];
  const nodes = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, {
    value: '', style: {}, textContent: '', events: {},
    classList: { add() {}, remove() {} },
    addEventListener(type, fn) { this.events[type] = fn; },
  }]));
  Object.assign(nodes.get('video'), {
    videoWidth: 0, videoHeight: 0, paused: false,
    play: async () => {},
  });
  nodes.get('fps').value = '10';
  nodes.get('quality').value = '0.7';
  nodes.get('maxw').value = '960';
  const document = {
    hidden: false, visibilityState: 'visible', events: {},
    getElementById: id => nodes.get(id),
    addEventListener(type, fn) { this.events[type] = fn; },
    createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: cb => encodes.push(cb) }),
  };
  const window = { isSecureContext: true, events: {}, addEventListener(type, fn) { this.events[type] = fn; } };
  class WebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.bufferedAmount = 0; this.sent = []; sockets.push(this); }
    open() { this.readyState = 1; this.onopen(); }
    message(message) { this.onmessage({ data: JSON.stringify(message) }); }
    send(data) { this.sent.push(data); }
    close() { this.readyState = 3; this.closed = true; this.onclose?.(); }
  }
  const context = {
    console, document, window, WebSocket, performance: { now: () => now },
    location: { protocol: 'https:', host: 'camera.example', hostname: 'camera.example', ...locationOverrides },
    navigator: { mediaDevices: { getUserMedia: async () => {
      const track = { readyState: 'live', stop() { this.readyState = 'ended'; } };
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    } } },
    localStorage: { getItem: () => null, setItem() {} },
    setTimeout(fn, ms) { const id = ++serial; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn, ms) { intervals.set(ms, fn); },
  };
  vm.runInNewContext(source, context);
  return {
    nodes, sockets, encodes, document, window,
    async start() { await nodes.get('startBig').events.click(); await settle(); },
    stats() { intervals.get(500)(); },
    stop() { nodes.get('toggle').events.click(); },
    advance(ms) { now += ms; intervals.get(1000)(); },
    async timer(ms) {
      const entry = [...timers].find(([, t]) => t.ms === ms);
      assert.ok(entry, `expected a ${ms}ms timer`);
      timers.delete(entry[0]); entry[1].fn(); await settle();
    },
  };
}

// Fire one capture tick, optionally let it encode, and settle. Returns how many encodes were queued by it.
async function capture(h, { encode = true } = {}) {
  const before = h.encodes.length;
  await h.timer(100);
  const queued = h.encodes.length - before;
  if (queued && encode) { h.encodes[h.encodes.length - 1]({ arrayBuffer: async () => new ArrayBuffer(8) }); await settle(); }
  return queued;
}
function ready(h) {
  Object.assign(h.nodes.get('video'), { videoWidth: 960, videoHeight: 540 });
}
const text = h => h.nodes.get('connText').textContent;
const hide = (h, hidden) => {
  h.document.hidden = hidden;
  h.document.visibilityState = hidden ? 'hidden' : 'visible';
};

async function main() {
  // USB reuses phone capture over localhost; no tunnel or remote host is contacted.
  const usb = harness({ protocol: 'http:', host: 'localhost:8000', hostname: 'localhost', search: '?transport=usb' });
  await usb.start();
  assert.equal(usb.nodes.get('transportText').textContent, 'USB · localhost');
  assert.equal(usb.sockets[0].url, 'ws://localhost:8000/ws/push');
  assert.equal(usb.nodes.get('usbHint').hidden, true);
  const cable = usb.sockets[0];
  cable.open(); cable.message({ ack: 1, fps_in: 10 });
  ready(usb);
  assert.equal(await capture(usb), 1);
  assert.equal(cable.sent.length, 1, 'USB uses the existing JPEG pipeline');
  cable.close();
  assert.equal(usb.nodes.get('usbHint').hidden, false, 'lost cable shows setup command');
  await usb.timer(500);
  usb.sockets[1].open(); usb.sockets[1].message({ ack: 1, fps_in: 10 });
  assert.equal(text(usb), 'connected');
  assert.equal(usb.nodes.get('usbHint').hidden, true, 'recovery clears USB guidance');
  usb.stop();
  assert.equal(usb.nodes.get('usbHint').hidden, true);
  const remoteUsb = harness({ search: '?transport=usb' });
  assert.equal(remoteUsb.nodes.get('transportText').textContent, 'Network camera', 'remote URL cannot claim USB setup');

  // UI transitions, ACK-reset of the 20 s clock, and stale-socket isolation.
  const h = harness();
  await h.start();
  assert.equal(text(h), 'connecting');
  const first = h.sockets[0];
  first.open();
  assert.equal(text(h), 'waiting for server');
  first.message({ ack: 1, fps_in: 10 });
  assert.equal(text(h), 'connected');
  ready(h);
  assert.equal(await capture(h), 1);
  assert.equal(first.sent.length, 1);
  h.advance(19000);
  assert.ok(!first.closed, 'a frame unacknowledged for <20 s keeps the socket');
  first.message({ ack: 1, fps_in: 10 });
  assert.equal(await capture(h), 1);          // new unacked frame, fresh clock
  h.advance(19000);
  assert.ok(!first.closed, 'an ACK resets the watchdog so the next frame gets a fresh 20 s');
  h.advance(1000);
  assert.ok(first.closed, 'a frame unacknowledged for 20 s closes the socket');
  assert.equal(h.sockets.length, 1);
  await h.timer(500);
  assert.equal(h.sockets.length, 2, 'watchdog close schedules a 500ms reconnect');
  const second = h.sockets[1];
  second.open();
  first.message({ error: 'late error', fps_in: 0 });
  first.onclose();
  assert.equal(text(h), 'waiting for server', 'old socket cannot overwrite new state');
  assert.equal(h.sockets.length, 2, 'old socket onclose cannot trigger another reconnect');
  second.message({ error: 'boom' });
  assert.equal(text(h), 'server: boom');
  h.stop();
  h.advance(60000);
  assert.equal(h.sockets.length, 2, 'Stop prevents watchdog reconnection');

  // Idle OPEN socket (no frame ever sent) is never torn down.
  const idle = harness();
  await idle.start();
  idle.sockets[0].open();
  idle.advance(60000);
  assert.ok(!idle.sockets[0].closed, 'an OPEN socket that never sent a frame is not closed');
  assert.equal(idle.sockets.length, 1);
  idle.stop();

  // Backpressure: skip captures above MAX_BUFFERED (64 KiB), send at or below.
  const bp = harness();
  await bp.start();
  const bs = bp.sockets[0];
  bs.open(); bs.message({ ack: 1, fps_in: 10 });
  ready(bp);
  bs.bufferedAmount = 64 * 1024 + 1;
  assert.equal(await capture(bp), 0, 'no toBlob above the buffered threshold');
  assert.equal(bs.sent.length, 0);
  bp.stats();
  assert.equal(bp.nodes.get('sent').textContent, '0 (1 skipped)');
  bs.bufferedAmount = 64 * 1024;
  assert.equal(await capture(bp), 1, 'encodes at exactly the threshold');
  assert.equal(bs.sent.length, 1);
  bp.stats();
  assert.equal(bp.nodes.get('sent').textContent, '1 (1 skipped)');
  bs.bufferedAmount = 0;
  bp.stop();

  // Handshake hang: closes at >= 8 s in CONNECTING; backoff doubles and caps at 5 s.
  const connecting = harness();
  await connecting.start();
  connecting.advance(7999);
  assert.ok(!connecting.sockets[0].closed, 'handshake gets its full 8 s');
  connecting.advance(1);
  assert.ok(connecting.sockets[0].closed, 'a hung handshake is retried at 8 s');
  await connecting.timer(500);
  connecting.advance(8000);
  await connecting.timer(1000);
  connecting.advance(8000);
  await connecting.timer(2000);
  connecting.advance(8000);
  await connecting.timer(4000);
  connecting.advance(8000);
  await connecting.timer(5000);
  connecting.advance(8000);
  await connecting.timer(5000);
  assert.equal(connecting.sockets.length, 7, 'backoff 500,1000,2000,4000,5000,5000');
  connecting.stop();

  // Hidden page: no sending, no watchdog, and returning does not recycle a healthy socket.
  const resume = harness();
  await resume.start();
  const rs = resume.sockets[0];
  rs.open(); rs.message({ ack: 1, fps_in: 10 });
  ready(resume);
  assert.equal(await capture(resume), 1);
  hide(resume, true);
  assert.equal(await capture(resume), 0, 'no capture while hidden');
  resume.advance(30000);
  assert.ok(!rs.closed, 'no watchdog while hidden');
  hide(resume, false);
  await resume.document.events.visibilitychange();
  assert.ok(!rs.closed, 'returning visible does not force-reconnect a healthy socket');
  assert.equal(resume.sockets.length, 1, 'no new socket created on resume');
  assert.equal(await capture(resume), 1);
  resume.advance(19000);
  assert.ok(!rs.closed, 'the next frame after resume gets a fresh 20 s');
  resume.advance(1000);
  assert.ok(rs.closed);
  resume.stop();

  // Resume with no socket (OS closed it in the background) reconnects.
  const gone = harness();
  await gone.start();
  gone.sockets[0].open();
  hide(gone, true);
  gone.sockets[0].close();
  hide(gone, false);
  await gone.document.events.visibilitychange();
  assert.equal(gone.sockets.length, 2, 'resume connects when there is no socket');
  gone.stop();

  // online event: checkConnection then connect if no socket.
  const online = harness();
  await online.start();
  const os1 = online.sockets[0];
  os1.open(); os1.message({ ack: 1, fps_in: 10 });
  online.window.events.online();
  assert.equal(online.sockets.length, 1, 'online with a healthy socket does nothing');
  ready(online);
  await capture(online);
  online.advance(19999); // not yet visible to the 1 s interval
  online.advance(0);
  online.window.events.online();
  assert.ok(!os1.closed);
  online.advance(1);
  assert.ok(os1.closed, 'watchdog tripped');
  online.window.events.online();
  assert.equal(online.sockets.length, 2, 'online reconnects immediately when there is no socket');
  online.stop();

  // A JPEG encoded for an old socket never enters the new one.
  const encode = harness();
  await encode.start();
  const old = encode.sockets[0];
  old.open(); old.message({ ack: 1, fps_in: 10 });
  ready(encode);
  await capture(encode, { encode: false });
  assert.equal(encode.encodes.length, 1);
  old.close();                      // network close (detached socket path)
  await encode.timer(500);
  const replacement = encode.sockets[1];
  replacement.open();
  encode.encodes[0]({ arrayBuffer: async () => new ArrayBuffer(8) });
  await settle();
  assert.equal(replacement.sent.length, 0, 'a JPEG encoded for an old connection never enters the new stream');
  assert.equal(old.sent.length, 0);
  encode.stop();
  console.log('PASS: USB localhost capture and cable recovery; phone buffered-frame skipping, 20s ACK watchdog with ACK/idle/hidden semantics, 8s handshake timeout, reconnect backoff, stale socket events, resume and online handling, stop and JPEG connection ownership');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
