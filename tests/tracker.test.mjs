import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../tracker.js';

const w = 240, h = 320;
const frame = (level = 40, width = w, height = h) => {
  const pixels = new Uint8ClampedArray(width * height * 4).fill(level);
  function paint(x0, y0, x1, y1, color, inside = () => true) {
    for (let y = Math.max(y0, 0); y <= Math.min(height - 1, y1); y++) {
      for (let x = Math.max(x0, 0); x <= Math.min(width - 1, x1); x++) {
        if (inside(x, y)) pixels.set([...color, 255], 4 * (y * width + x));
      }
    }
  }
  return {
    lamp(x, y, r = 4, color = [255, 255, 255]) {
      paint(x - r, y - r, x + r, y + r, color, (i, j) => (x - i) ** 2 + (y - j) ** 2 <= r ** 2);
      return this;
    },
    rect(x, y, dx, dy) {
      paint(x, y, x + dx, y + dy, [255, 255, 255]);
      return this;
    },
    read(tracker, time) { return tracker.detect(pixels, width, height, time); }
  };
};
function near(point, x, y, error = 2, width = w, height = h) {
  assert.ok(point, 'Expected a light');
  const d = Math.hypot(point.x * width - x - 0.5, point.y * height - y - 0.5);
  assert.ok(d <= error, 'Position error in pixels: ' + d);
}

test('rejects shadows, hot pixels, windows, stripes and coloured objects', () => {
  const tr = new LightTracker();
  assert.equal(frame(0).read(tr, 0), null);
  assert.equal(frame(250).read(tr, 33), null);
  assert.equal(frame().lamp(120, 160, 0).read(tr, 66), null);
  assert.equal(frame().rect(64, 105, 94, 100).read(tr, 99), null);
  assert.equal(frame().rect(70, 160, 100, 4).read(tr, 132), null);
  assert.equal(frame().lamp(120, 160, 3, [0, 255, 0]).read(tr, 165), null);
  assert.equal(frame(177).lamp(120, 160, 3, [195, 195, 195]).read(tr, 198), null);
});

test('acquires centrally and follows a moving LED past a brighter stationary lamp', () => {
  const tr = new LightTracker();
  for (let i = 0; i < 13; i++) {
    const x = 120 + 6 * i, y = 160 - 2 * i;
    const f = frame(110).lamp(160, 161, 7).lamp(x, y, 3, [231, 234, 239]);
    near(f.read(tr, i * 33), x, y);
  }
  assert.equal(frame().lamp(160, 161, 7).read(tr, 430), null);
  near(frame().lamp(160, 161, 7).lamp(190, 130).read(tr, 465), 190, 130);
});

test('smooths small jitter without lagging a fast circle', () => {
  const tr = new LightTracker();
  near(frame().lamp(120, 160).read(tr, 0), 120, 160);
  near(frame().lamp(121, 160).read(tr, 33), 120, 160, 0.6);
  for (let i = 0; i <= 30; i++) {
    const x = Math.round(75 + 45 * Math.cos(i * Math.PI / 15));
    const y = Math.round(160 + 45 * Math.sin(i * Math.PI / 15));
    near(frame(5).lamp(x, y, 3).read(tr, (2 + i) * 33), x, y);
  }
});

test('drops impossible jumps and stale frames, recovers in the guide', () => {
  const tr = new LightTracker();
  near(frame().lamp(120, 160).read(tr, 0), 120, 160);
  assert.equal(frame().lamp(220, 280).read(tr, 30), null);
  near(frame().lamp(128, 160).read(tr, 60), 128, 160);
  assert.equal(frame().lamp(140, 160).read(tr, 300), null);
  near(frame().lamp(140, 160).read(tr, 333), 140, 160);
  assert.equal(frame().lamp(140, 160).read(tr, 1000), null);
  near(frame().lamp(120, 160).read(tr, 1033), 120, 160);
});

test('explicit lock targets a corner, reset and rotation re-arm the centre', () => {
  const tr = new LightTracker();
  const corner = frame().lamp(2, 2, 3);
  assert.equal(corner.read(tr, 0), null);
  tr.lock(2 / w, 2 / h);
  near(corner.read(tr, 33), 2, 2, 1);
  tr.reset();
  assert.equal(corner.read(tr, 66), null);
  const turned = frame(15, h, w).lamp(160, 120, 4, [212, 210, 218]);
  near(turned.read(tr, 99), 160, 120, 1, h, w);
});

test('a nearby room lamp cannot replace the torch during prolonged loss', () => {
  const tr = new LightTracker();
  const lamp = () => frame().lamp(145, 172, 5);
  near(lamp().lamp(120, 160).read(tr, 0), 120, 160);
  for (const t of [33, 99, 550, 690, 790]) assert.equal(lamp().read(tr, t), null);
  near(lamp().lamp(121, 160).read(tr, 825), 121, 160);
});

test('after a long stall, re-lock on a moving light close to the guide', () => {
  const tr = new LightTracker();
  near(frame().lamp(120, 160).read(tr, 0), 120, 160);
  near(frame().lamp(150, 160).read(tr, 33), 150, 160);
  assert.equal(frame().lamp(178, 160).read(tr, 700), null);
  near(frame().lamp(179, 160).read(tr, 733), 179, 160);
});
