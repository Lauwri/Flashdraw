import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('a late video callback uses fresh frames once and cleanup stops polling', async () => {
  let now = 0, poll, callback, stopped = false, calls = 0;
  const track = Object.assign(new EventTarget(), { stop() { stopped = true; } });
  const video = Object.assign(new EventTarget(), {
    videoWidth: 720, videoHeight: 1280, currentTime: 0, readyState: 4,
    setAttribute() {}, play() {}, pause() {},
    requestVideoFrameCallback(fn) { callback = fn; return 7; },
    cancelVideoFrameCallback(id) { assert.equal(id, 7); callback = undefined; }
  });
  const canvas = {
    getContext() { return {
      drawImage(source, sx, sy, width, height) {
        assert.equal(source, video);
        assert.deepEqual([sx, sy, width, height], [0, 280, 720, 720]);
        calls++;
      },
      getImageData() { return { data: [] }; },
      clearRect() {}
    }; }
  };
  const env = vm.createContext({
    performance: { now: () => now },
    navigator: { mediaDevices: { getUserMedia: async opts => {
      assert.equal(opts.audio, false);
      assert.equal(opts.video.facingMode.ideal, 'environment');
      return { getVideoTracks: () => [track], getTracks: () => [track] };
    } } },
    LightTracker: class { reset() {} detect() { return { x: 0.3, y: 0.2 }; } },
    document: { hidden: false, createElement: tag => tag === 'video' ? video : canvas },
    setInterval(fn) { poll = fn; return 3; },
    clearInterval(id) { assert.equal(id, 3); poll = undefined; }
  });
  vm.runInContext(readFileSync(new URL('../camera.js', import.meta.url), 'utf8'), env);
  const hits = [];
  const camera = new env.FlashCamera({ point: p => hits.push([p.x, p.y]), error: assert.fail });
  assert.equal(await camera.start(), true);
  callback(0);
  now = 90;
  poll();
  assert.equal(calls, 1, 'a stale frame should not be processed twice by polling');
  video.currentTime = 0.095;
  now = 100;
  poll();
  callback(101);
  assert.deepEqual(hits, [[0.3, 0.2], [0.3, 0.2]]);
  camera.stop();
  assert.equal(stopped, true);
  assert.equal(poll, undefined);
  assert.equal(callback, undefined);
});

function cameraFixture() {
  const events = { points: [], facing: [], loads: [], reads: 0, stops: 0 };
  const canvas = {
    getContext: () => ({
      drawImage() {}, clearRect() {},
      getImageData() { events.reads++; return { data: [] }; }
    })
  };
  let frame;
  const video = Object.assign(new EventTarget(), {
    videoWidth: 720, videoHeight: 1280, currentTime: 0, readyState: 4,
    setAttribute() {}, play() {}, pause() {},
    requestVideoFrameCallback(cb) { frame = cb; return 1; },
    cancelVideoFrameCallback() { frame = undefined; }
  });
  const env = vm.createContext({
    performance: { now: () => 0 },
    document: { createElement: name => name === 'video' ? video : canvas },
    navigator: { mediaDevices: { getUserMedia: async opts => {
      events.facing.push(opts.video.facingMode.ideal);
      const track = Object.assign(new EventTarget(), { stop() { events.stops++; } });
      return { getVideoTracks: () => [track], getTracks: () => [track] };
    } } },
    setInterval() {}, clearInterval() {},
    LightTracker: class {
      reset() {}
      lock(x, y) { this.tap = [x, y]; }
      detect() { return { x: 0.1, y: 0.4 }; }
    },
    ColorMarker: class {
      reset() { this.selected = false; }
      lock(x, y) { this.tap = [x, y]; this.selected = true; }
      detect() { return this.selected ? { x: this.tap[0], y: this.tap[1] } : null; }
    },
    HandTracker: {
      create: () => new Promise((resolve, reject) => events.loads.push({ resolve, reject }))
    }
  });
  vm.runInContext(readFileSync(new URL('../camera.js', import.meta.url), 'utf8'), env);
  const camera = new env.FlashCamera({
    point: p => events.points.push(p && [p.x, p.y]), error: assert.fail
  });
  return { camera, events, frame: now => frame(now) };
}

function model() {
  return {
    frames: [], closes: 0, resets: 0,
    detect(canvas, now) { this.frames.push([canvas, now]); return { x: 0.25, y: 0.8 }; },
    close() { this.closes++; }, reset() { this.resets++; }
  };
}

test('mode changes break ink and keep taps, markers and fingertips in camera coordinates', async () => {
  const { camera, events, frame } = cameraFixture();
  assert.equal(camera.mode, 'light');
  await camera.start('user');
  frame(0);
  await camera.setMode('marker');
  camera.lock(0.75, 0.2);
  assert.deepEqual(camera.tracker.tap, [0.75, 0.2]);
  frame(50);
  assert.equal(events.loads.length, 0);
  const hand = model();
  const switching = camera.setMode('hand');
  const duplicate = camera.setMode('hand');
  assert.equal(events.loads.length, 1);
  assert.equal(camera.loading, 'hand');
  frame(100);
  assert.deepEqual(events.points, [[0.1, 0.4], null, [0.75, 0.2], null]);
  events.loads[0].resolve(hand);
  assert.deepEqual(await Promise.all([switching, duplicate]), [true, true]);
  assert.equal(camera.loading, '');
  assert.equal(camera.mode, 'hand');
  camera.lock(0.1, 0.2);
  frame(150);
  assert.equal(events.reads, 2);
  assert.equal(camera.surface.width, camera.surface.height);
  assert.deepEqual(hand.frames, [[camera.surface, 150]]);
  assert.deepEqual(events.points.at(-1), [0.25, 0.8]);

  camera.stop();
  assert.equal(hand.closes, 0);
  assert.ok(hand.resets > 0);
  await camera.start();
  assert.deepEqual(events.facing, ['user', 'environment']);
  frame(200);
  assert.deepEqual(events.points.at(-1), [0.25, 0.8]);
  assert.equal(hand.frames.length, 2);
  await camera.setMode('light');
  await camera.setMode('hand');
  assert.equal(events.loads.length, 1);
  await camera.setMode('marker');
  camera.destroy();
  camera.destroy();
  assert.equal(events.stops, 2);
  assert.equal(hand.closes, 1);
});

test('a rear camera follows motion from left to right and taps select the same side', async () => {
  const { camera, events, frame } = cameraFixture();
  await camera.start();
  camera.lock(0.12, 0.44);
  assert.deepEqual(camera.tracker.tap, [0.12, 0.44]);
  const xs = [0.12, 0.35, 0.58, 0.81];
  for (const [i, x] of xs.entries()) {
    camera.tracker.detect = () => ({ x, y: 0.44 });
    frame(i * 40);
  }
  assert.deepEqual(events.points, xs.map(x => [x, 0.44]));
  camera.destroy();
});

test('failed hand loading resumes the calibrated marker on the same stream', async () => {
  const { camera, events, frame } = cameraFixture();
  await camera.start();
  await camera.setMode('marker');
  camera.lock(0.25, 0.5);
  assert.deepEqual(camera.tracker.tap, [0.25, 0.5]);
  const marker = camera.tracker;
  const pending = camera.setMode('hand');
  events.loads[0].reject(new Error('Offline'));
  await assert.rejects(pending, /Offline/);
  assert.equal(camera.loading, '');
  assert.equal(camera.mode, 'marker');
  assert.equal(camera.tracker, marker);
  assert.equal(events.stops, 0);
  frame(100);
  assert.deepEqual(events.points.at(-1), [0.25, 0.5]);
  camera.destroy();
});

test('reselection cancels hand loading and stale requests never override another mode or destroy', async () => {
  const { camera, events } = cameraFixture();
  await camera.start();
  const a = camera.setMode('hand');
  await camera.setMode('light');
  assert.equal(camera.loading, '');
  const b = camera.setMode('hand');
  const stale = model();
  events.loads[0].resolve(stale);
  assert.equal(await a, false);
  assert.equal(stale.closes, 1);
  assert.equal(camera.loading, 'hand');
  await camera.setMode('marker');
  events.loads[1].reject(new Error('Obsolete'));
  assert.equal(await b, false);
  assert.equal(camera.mode, 'marker');

  const c = camera.setMode('hand');
  camera.destroy();
  const late = model();
  events.loads[2].resolve(late);
  assert.equal(await c, false);
  assert.equal(late.closes, 1);
  assert.equal(camera.loading, '');
  assert.equal(camera.mode, 'marker');
  assert.equal(await camera.start(), false);
  await assert.rejects(camera.setMode('light'), /closed/);
});

test('marker selection samples the visible frame immediately, before the next video callback', async () => {
  const { camera, frame } = cameraFixture();
  await camera.setMode('marker');
  await camera.start();
  let time;
  camera.tracker.detect = (pixels, w, h, now) => {
    if (camera.tracker.selected) time = now;
    return null;
  };
  frame(0);
  camera.lock(0.35, 0.6);
  assert.equal(time, 0);
  camera.destroy();
});
