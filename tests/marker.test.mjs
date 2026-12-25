import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../marker.js';

const w = 160, h = 120;
const pink = [240, 24, 132], green = [10, 248, 40];
const white = [255, 255, 255];
const grey = level => [level, level, level];
const frame = (...squares) => scene(white, ...squares);
function scene(background, ...squares) {
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let i = 0; i < rgba.length; i += 4) rgba.set(background, i);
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

for (const [label, object, background] of [
  ['dark blue', [18, 30, 65], grey(180)], ['black', grey(5), grey(155)], ['grey', grey(150), white],
  ['pastel', [255, 230, 220], grey(115)], ['white', white, grey(24)], ['low saturation', [127, 132, 140], grey(210)]
]) {
  test('accepts a compact marker only after a tap — ' + label, () => {
    const m = new ColorMarker();
    const f = scene(background, [80, 60, object]);
    assert.equal(m.detect(f, w, h, 0), null);
    assert.ok(!m.invalid && !m.selected);
    m.lock(0.5, 0.5);
    assert.deepEqual(m.detect(f, w, h, 33), pos(80, 60), 'RGB ' + object);
    assert.ok(m.selected && !m.invalid);
  });
}

test('rejects blank frames, distant targets and taps outside the camera', () => {
  const m = new ColorMarker();
  for (const f of [frame(), scene(grey(10)), scene(grey(130)), frame([120, 60, pink])]) {
    m.lock(0.5, 0.5);
    assert.equal(m.detect(f, w, h, 0), null);
    assert.ok(m.invalid && !m.selected);
    assert.equal(m.detect(frame([80, 60, pink]), w, h, 30), null, 'A failed tap must not auto-select later');
  }
  for (const [x, y] of [[-0.01, 0.5], [1.01, 0.5], [0.5, -0.01], [0.5, 1.01], [NaN, 0.5]]) {
    m.lock(x, y);
    const edges = frame([4, 60, pink], [155, 60, pink], [80, 4, pink], [80, 115, pink]);
    assert.equal(m.detect(edges, w, h, 0), null);
    assert.ok(m.invalid && !m.selected);
  }
});

test('permits a tap just outside a marker', () => {
  const m = new ColorMarker();
  // x = 76..84, so the tap misses the left edge by three pixels (~2% of the frame).
  m.lock(73 / w, 60 / h);
  assert.deepEqual(m.detect(frame([80, 60, pink]), w, h, 0), pos(80, 60));
});

test('a tap on small white glare selects the surrounding object', () => {
  const m = new ColorMarker();
  m.lock(0.5, 0.5);
  const marker = [55, 63, 91];
  const glare = scene(grey(175), [80, 60, marker, 6], [80, 60, white, 1]);
  assert.deepEqual(m.detect(glare, w, h, 33), pos(80, 60));
  // The marker moves, leaving the bright spot behind.
  const next = scene(grey(175), [90, 62, marker, 6], [80, 60, white, 1]);
  assert.deepEqual(m.detect(next, w, h, 66), pos(90, 62));
});

test('a neutral marker survives exposure changes without snapping to a similar grey surface', () => {
  const m = new ColorMarker();
  m.lock(40 / w, 60 / h);
  const wall = [118, 60, grey(70), 32];
  const samples = [[40, 60, 55, 185], [47, 61, 69, 209], [54, 63, 82, 227], [61, 61, 67, 206]];
  for (const [i, [x, y, level, bg]] of samples.entries()) {
    const f = scene(grey(bg), wall, [x, y, grey(level)], [48, 96, grey(55)]);
    assert.deepEqual(m.detect(f, w, h, i * 33), pos(x, y));
  }
  assert.equal(m.detect(scene(grey(206), wall), w, h, 132), null);
  assert.ok(m.selected && !m.invalid);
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
