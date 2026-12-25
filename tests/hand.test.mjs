import test from 'node:test';
import assert from 'node:assert/strict';
import '../hand.js';

// Inject a VIDEO task in place of loading browser-only WebAssembly.
function fixture() {
  const task = {
    times: [], closes: 0,
    detectForVideo(hand, time) {
      this.times.push(time);
      return { landmarks: hand ? [hand] : [] };
    },
    close() { this.closes++; }
  };
  return { tracker: new HandTracker(task), task };
}

function finger(x, y, dx = 0, dy = 0.05) {
  const hand = [];
  for (const [i, offset] of [[0, 6], [5, 3], [6, 2], [7, 1], [8, 0]]) {
    hand[i] = { x: x + offset * dx, y: y + offset * dy, z: 0.03 };
  }
  return hand;
}

test('reads raw tip coordinates in multiple orientations and lifts on a fist', () => {
  const { tracker } = fixture();
  assert.deepEqual(tracker.detect(finger(0.22, 0.4), 20), { x: 0.22, y: 0.4 });
  assert.deepEqual(tracker.detect(finger(0.24, 0.4, 0.05, 0), 55), { x: 0.24, y: 0.4 });
  const fist = finger(0.23, 0.4);
  fist[7].y = 0.54;
  fist[8].y = 0.59;
  assert.equal(tracker.detect(fist, 90), null);
  assert.deepEqual(tracker.detect(finger(0.78, 0.6, 0, -0.05), 120), { x: 0.78, y: 0.6 });
});

test('missing, out-of-frame and malformed landmarks lift the pen', () => {
  const { tracker } = fixture();
  for (const sample of [null, [], finger(NaN, 0.2), finger(0.2, -0.1), finger(0.5, 0.5, 0, 0)]) {
    assert.equal(tracker.detect(sample, 10), null);
  }
});

test('breaks long jumps and pauses, reacquires immediately and closes once', () => {
  const { tracker, task } = fixture();
  const a = finger(0.1, 0.4), b = finger(0.8, 0.5);
  assert.ok(tracker.detect(a, 100));
  assert.equal(tracker.detect(b, 132), null);
  assert.ok(tracker.detect(b, 165));
  assert.equal(tracker.detect(b, 500), null);
  assert.ok(tracker.detect(b, 532));
  tracker.reset();
  assert.ok(tracker.detect(a, 5));
  tracker.close();
  tracker.close();
  assert.equal(tracker.detect(a, 600), null);
  assert.equal(task.closes, 1);
  assert.deepEqual(task.times, [100, 132, 165, 500, 532, 533]);
});

test('dampens small jitter and follows fast strokes on the current frame', () => {
  const { tracker } = fixture();
  tracker.detect(finger(0.4, 0.5), 0);
  for (let i = 1; i <= 12; i++) {
    const jitter = i % 2 ? 0.003 : -0.003;
    const p = tracker.detect(finger(0.4 + jitter, 0.5 - jitter), i * 33);
    assert.ok(Math.hypot(p.x - 0.4, p.y - 0.5) < 0.002);
  }
  for (let i = 1; i <= 7; i++) {
    const x = 0.4 + i * 0.04, y = 0.5 - i * 0.025;
    assert.deepEqual(tracker.detect(finger(x, y), 396 + i * 33), { x, y });
  }
});

test('small offsets after a lift, jump, stall or reset are never smoothed across the gap', () => {
  const { tracker } = fixture();
  const a = finger(0.4, 0.5), b = finger(0.404, 0.5);
  tracker.detect(a, 0);
  assert.equal(tracker.detect(null, 33), null);
  assert.deepEqual(tracker.detect(b, 66), { x: 0.404, y: 0.5 });
  assert.equal(tracker.detect(finger(0.9, 0.5), 99), null);
  assert.deepEqual(tracker.detect(a, 132), { x: 0.4, y: 0.5 });
  assert.equal(tracker.detect(a, 500), null);
  assert.deepEqual(tracker.detect(b, 533), { x: 0.404, y: 0.5 });
  tracker.reset();
  assert.deepEqual(tracker.detect(a, 566), { x: 0.4, y: 0.5 });
});
