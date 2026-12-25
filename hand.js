// Download MediaPipe only when a player chooses hand tracking. All inference is local.
(() => {
  const vision = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304';
  const model = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const finite = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);

  function fingertip(hand) {
    if (!hand) return null;
    // 0 is the wrist. 5 through 8 follow the index finger from knuckle to tip.
    const wrist = hand[0], base = hand[5], mid = hand[6], end = hand[7], tip = hand[8];
    if (![wrist, base, mid, end, tip].every(finite)) return null;
    if (tip.x < 0 || tip.x > 1 || tip.y < 0 || tip.y > 1) return null;

    // A curled finger folds back on itself or toward the wrist. Use distances
    // rather than screen height so the pen can point in any direction.
    const length = distance(base, mid) + distance(mid, end) + distance(end, tip);
    if (length < 0.006 || distance(base, tip) < length * 0.72 ||
        distance(wrist, tip) < distance(wrist, mid) * 0.98) return null;
    return { x: tip.x, y: tip.y };
  }

  globalThis.HandTracker = class HandTracker {
    static async create() {
      // The Web task uploads image frames as textures, even for CPU inference.
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!gl) {
        const error = new Error('Hand tracking needs WebGL.');
        error.name = 'WebGLUnavailable';
        throw error;
      }
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      const { FilesetResolver, HandLandmarker } = await import(vision + '/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks(vision + '/wasm');
      const task = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: model, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: 1
      });
      return new HandTracker(task);
    }

    constructor(task) {
      this.task = task;
      this.time = -1;
      this.reset();
    }

    reset() {
      // The VIDEO task requires increasing timestamps even after clearing ink.
      this.previous = null;
      this.filtered = null;
    }

    detect(squareCanvas, nowMs) {
      if (!this.task) return null;
      const previousTime = this.time;
      this.time = Math.max(previousTime + 1, Math.round(nowMs));
      const result = this.task.detectForVideo(squareCanvas, this.time);
      const point = fingertip(result.landmarks?.[0]);
      const elapsed = this.time - previousTime;
      // Break a stroke after stalls or a jump to another hand. The next valid
      // frame can immediately start a fresh stroke without joining the gap.
      const maxStep = Math.min(0.35, 0.09 + 0.0028 * elapsed);
      if (!point || (this.previous && (elapsed > 220 || distance(point, this.previous) > maxStep))) {
        this.reset();
        return null;
      }
      this.previous = point;
      // Dampen tiny movements without buffering frames. A stroke moving
      // at least 1.8% of the canvas goes straight to the new fingertip.
      const last = this.filtered;
      const step = last ? distance(last, point) / 0.018 : 1;
      if (step < 1) {
        const gain = 0.24 + 0.76 * step * step;
        this.filtered = {
          x: last.x + (point.x - last.x) * gain,
          y: last.y + (point.y - last.y) * gain
        };
      } else this.filtered = point;
      return this.filtered;
    }

    close() {
      this.reset();
      const task = this.task;
      this.task = null;
      task?.close();
    }
  };
})();
