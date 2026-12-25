import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../marker.js';

const w = 160, h = 120;
const pink = [240, 24, 132], green = [10, 248, 40];
function frame(...squares) {
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const [cx, cy, rgb, radius = 4] of squares) {
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        rgba.set(rgb, (y * w + x) * 4);
      }
    }
  }
  return rgba;
}
const pos = (x, y) => ({ x: (x + 0.5) / w, y: (y + 0.5) / h });

test('requires a tap on the marker and rejects white, grey and muted colours', () => {
  const m = new ColorMarker();
  const f = frame([80, 60, [150, 150, 150]], [90, 60, pink], [40, 40, [255, 230, 220]]);
  assert.equal(m.detect(f, w, h, 0), null);
  assert.equal(m.invalid, false);
  for (const [x, y] of [[85, 60], [80, 60], [40, 40]]) {
    m.lock(x / w, y / h);
    assert.equal(m.detect(f, w, h, 30), null);
    assert.equal(m.invalid, true);
    assert.equal(m.selected, false);
    assert.equal(m.detect(frame([x, y, pink]), w, h, 60), null);
  }
});

test('tracks the tapped object through motion, exposure and competing hues', () => {
  const m = new ColorMarker();
  m.lock(40 / w, 60 / h);
  assert.deepEqual(m.detect(frame([40, 60, pink], [90, 60, pink]), w, h, 0), pos(40, 60));
  assert.ok(m.selected && !m.invalid);
  const f = frame([40, 60, green], [52, 65, [160, 25, 82]], [120, 55, pink]);
  assert.deepEqual(m.detect(f, w, h, 33), pos(52, 65));
  m.lock(40 / w, 60 / h);
  assert.deepEqual(m.detect(f, w, h, 66), pos(40, 60));
  m.reset();
  assert.equal(m.detect(f, w, h, 99), null);
  assert.ok(!m.selected && !m.invalid);
});

test('occlusions, abrupt jumps and stalled frames lift the pen before resuming', () => {
  const m = new ColorMarker();
  m.lock(0.5, 0.5);
  const a = frame([80, 60, green]), b = frame([25, 30, green]);
  assert.deepEqual(m.detect(a, w, h, 0), pos(80, 60));
  assert.equal(m.detect(b, w, h, 30), null);
  assert.deepEqual(m.detect(b, w, h, 60), pos(25, 30));
  assert.equal(m.detect(b, w, h, 410), null);
  assert.deepEqual(m.detect(b, w, h, 440), pos(25, 30));
  assert.equal(m.detect(frame(), w, h, 470), null);
  assert.ok(m.selected && !m.invalid);
  assert.deepEqual(m.detect(a, w, h, 500), pos(80, 60));
});

test('a large coloured surface or isolated pixel cannot become the marker', () => {
  const m = new ColorMarker();
  const large = frame([80, 60, green, 35]);
  for (const f of [large, frame([80, 60, green, 0])]) {
    m.lock(0.5, 0.5);
    assert.equal(m.detect(f, w, h, 0), null);
    assert.ok(m.invalid && !m.selected);
  }
  m.lock(0.5, 0.5);
  assert.deepEqual(m.detect(frame([80, 60, green]), w, h, 30), pos(80, 60));
  assert.equal(m.detect(large, w, h, 60), null);
});
