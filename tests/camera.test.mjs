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
  assert.deepEqual(hits, [[0.7, 0.2], [0.7, 0.2]]);
  camera.stop();
  assert.equal(stopped, true);
  assert.equal(poll, undefined);
  assert.equal(callback, undefined);
});
