import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../tracker.js';

// Synthetic square camera crop, no video assets. Spots are [x, y, radius, level].
const side = 160;
function camera({ wall = false } = {}) {
  const tracker = new LightTracker();
  const pixels = new Uint8ClampedArray(side * side * 4);
  let frame = 0;
  return (...spots) => {
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const i = (y * side + x) * 4;
        const level = wall ? (x > 105 || y < 28 ? 221 : 168) : 88;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = level;
        pixels[i + 3] = 255;
      }
    }
    for (const [cx, cy, radius, level] of spots) {
      for (let y = cy - radius; y <= cy + radius; y++) {
        for (let x = cx - radius; x <= cx + radius; x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 > radius ** 2) continue;
          const i = (y * side + x) * 4;
          pixels[i] = pixels[i + 1] = pixels[i + 2] = level;
        }
      }
    }
    const p = tracker.detect(pixels, side, side, frame++ * 1000 / 30);
    return p && [p.x * side - 0.5, p.y * side - 0.5];
  };
}

function closeTo(p, x, y, tolerance = 3) {
  return p !== null && Math.hypot(p[0] - x, p[1] - y) <= tolerance;
}

test('finds an off-centre torch despite a bright wall and weaker central reflection', () => {
  const capture = camera({ wall: true });
  for (let i = 0; i < 12; i++) {
    const y = 65 + i * 2;
    const point = capture([80, 80, 3, 224], [30, y, 4, 255]);
    if (i >= 8) assert.ok(closeTo(point, 30, y), 'Should follow the bright moving light, got ' + JSON.stringify(point));
  }
});

test('abandons a dim false lock when a much stronger torch enters elsewhere', () => {
  const capture = camera();
  const reflection = [80, 80, 3, 218];
  // Rejecting the reflection right from the start is also fine.
  let previous;
  for (let i = 0; i < 8; i++) previous = capture(reflection);
  for (let i = 0; i < 12; i++) {
    const y = 45 + 2 * i;
    const point = capture(reflection, [127, y, 5, 255]);
    if (previous && point) {
      assert.ok(Math.hypot(previous[0] - point[0], previous[1] - point[1]) < 12,
        'Return null before switching from the reflection to the torch');
    }
    if (point) assert.ok(closeTo(point, 80, 80) || closeTo(point, 127, y),
      'Do not smooth a switch into a stroke between two lights');
    if (i >= 8) assert.ok(closeTo(point, 127, y), 'Should recover without tapping to reset');
    previous = point;
  }
});

test('switching across the frame breaks the stroke before drawing at the new location', () => {
  const capture = camera();
  let first;
  for (let i = 0; i < 8; i++) first = capture([80, 80, 4, 255]);
  assert.ok(closeTo(first, 80, 80), 'First source must be acquired');
  let gap = false, acquired = false;
  for (let i = 0; i < 12; i++) {
    const y = 84 + 2 * i;
    const point = capture([23, y, 4, 255]);
    if (!point) {
      gap = true;
      continue;
    }
    assert.ok(gap, 'A direct change of target would draw a connecting line');
    assert.ok(closeTo(point, 23, y), 'Do not interpolate across the missing path');
    acquired = true;
  }
  assert.ok(acquired, 'Should reacquire the new torch after a short gap');
});

test('a lamp location is usable when a stronger moving torch passes in front of it', () => {
  const capture = camera();
  const lamp = [116, 80, 2, 228];
  for (let i = 0; i < 8; i++) capture(lamp, [80, 80, 4, 255]);
  for (let x = 84; x <= 112; x += 4) {
    assert.ok(closeTo(capture(lamp, [x, 80, 4, 255]), x, 80), 'Track the approaching torch');
  }
  let seen = 0;
  // The torch occludes the weaker lamp for several frames.
  for (const x of [114, 115, 116, 116, 117, 118]) {
    if (closeTo(capture(lamp, [x, 80, 4, 255]), x, 80)) seen++;
  }
  assert.ok(seen >= 2, 'The learned lamp position must not be a permanent blind spot');
  for (let x = 122; x <= 138; x += 4) {
    assert.ok(closeTo(capture(lamp, [x, 80, 4, 255]), x, 80), 'Leave the stationary lamp behind');
  }
});

test('picks out a stationary LED core on a white wall even at the edge of the frame', () => {
  const capture = camera({ wall: true });
  assert.ok(closeTo(capture([133, 16, 5, 255]), 133, 16));
});

test('a moving source displaces an equally bright stationary false lock', () => {
  const capture = camera();
  const lamp = [80, 80, 4, 255];
  for (let i = 0; i < 7; i++) capture(lamp);
  for (let i = 0; i < 10; i++) {
    const point = capture(lamp, [120, 55 + i * 2, 4, 255]);
    if (i > 6) assert.ok(closeTo(point, 120, 55 + i * 2));
  }
});

test('never draws a bridge when a brighter source appears close to a reflection', () => {
  const capture = camera();
  const spot = [80, 80, 3, 215];
  for (let i = 0; i < 10; i++) capture(spot);
  const hits = Array.from({length: 7}, () => capture(spot, [90, 80, 4, 255]));
  const firstLED = hits.findIndex(p => closeTo(p, 90, 80));
  assert.ok(firstLED >= 1 && !hits[firstLED - 1], 'A switch needs a pen lift');
});
