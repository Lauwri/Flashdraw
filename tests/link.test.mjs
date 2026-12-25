import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import '../link.js';

async function waitFor(condition) {
  for (let i = 0; i < 250; i++) {
    if (condition()) return;
    await sleep(10);
  }
  assert.fail('Timed out waiting for a peer');
}

function participant(t, host, code = 'GLOW22') {
  const events = { open: [], close: [], message: [], status: [] };
  const link = new FlashLink(code, host, Object.fromEntries(
    Object.keys(events).map(key => [key, (...args) => events[key].push(args)])
  ));
  t.after(() => link.destroy());
  return { link, ...events };
}

test('local discovery, targeted and broadcast delivery, and host restart without internet', async t => {
  const a = participant(t, false);
  await sleep(20);
  const host = participant(t, true);
  const b = participant(t, false);
  const other = participant(t, false, 'GLOW33');
  await waitFor(() => host.open.length === 2);
  a.link.send({ sender: 'a' });
  await waitFor(() => host.message.length === 1);
  const [[id, message]] = host.message;
  assert.equal(message.sender, 'a');
  host.link.send({ one: true }, id);
  host.link.send({ all: true });
  await waitFor(() => a.message.length === 2 && b.message.length === 1);
  assert.deepEqual(a.message.map(([, data]) => data), [{ one: true }, { all: true }]);
  assert.deepEqual(b.message.map(([, data]) => data), [{ all: true }]);
  assert.equal(other.open.length, 0);
  host.link.destroy();
  await waitFor(() => a.close.length === 1 && b.close.length === 1);
  const next = participant(t, true);
  await waitFor(() => next.open.length === 2);
  assert.equal(a.open.length, 2);
  a.link.destroy();
  await waitFor(() => next.close.length === 1);
});

test('PeerJS dials the named host reliably and retries an absent host', async t => {
  const bc = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = undefined;
  t.after(() => { globalThis.BroadcastChannel = bc; delete globalThis.Peer; });
  let target;
  globalThis.Peer = class extends EventEmitter {
    constructor(id) {
      super();
      this.id = id;
      queueMicrotask(() => { this.open = true; this.emit('open', id); });
    }
    connect(id, options) {
      assert.equal(id, 'flashdraw-v1-GLOW22');
      assert.equal(options.reliable, true);
      const conn = Object.assign(new EventEmitter(), { peer: id, close() { this.emit('close'); } });
      if (!target) queueMicrotask(() => this.emit('error', { type: 'peer-unavailable' }));
      else {
        const remote = Object.assign(new EventEmitter(), { peer: this.id, close() { this.emit('close'); } });
        conn.send = data => remote.emit('data', data);
        remote.send = data => conn.emit('data', data);
        target.emit('connection', remote);
        queueMicrotask(() => { remote.emit('open'); conn.emit('open'); });
      }
      return conn;
    }
    destroy() { this.destroyed = true; }
  };
  const guest = participant(t, false);
  await waitFor(() => guest.status.some(([s]) => /not found/.test(s)));
  const host = participant(t, true);
  await waitFor(() => host.link.peer?.open);
  target = host.link.peer;
  await waitFor(() => guest.open.length === 1 && host.open.length === 1);
  guest.link.send({ pen: true });
  host.link.send({ clear: true }, host.open[0][0]);
  assert.deepEqual(host.message, [[host.open[0][0], { pen: true }]]);
  assert.deepEqual(guest.message, [[guest.open[0][0], { clear: true }]]);
});
