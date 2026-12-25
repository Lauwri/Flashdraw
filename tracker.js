/* One light in a rear camera frame. Coordinates are in the camera's original
   orientation. A null result is a stroke break, even if the light returns. */
(() => {
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  class LightTracker {
    constructor() { this.reset(); }

    reset() {
      this.lock(0.5, 0.5);
    }

    // Aim at a specific light (e.g. on tap), or at the centre for calibration.
    lock(x, y) {
      this.aim = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
      this.previous = null;
      this.reacquiring = false;
      this.background = [];
      this.gap = true;
    }

    // Segment small, bright, high-contrast regions. Reuse the full-frame
    // buffers so the camera loop doesn't create a new set on every frame.
    regions(pixels, w, h) {
      const n = w * h;
      if (this.light?.length !== n) {
        this.light = new Uint8Array(n);
        this.mask = new Uint8Array(n);
        this.queue = new Uint32Array(n);
      }
      const { light, mask, queue } = this;
      let peak = 0;
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        const r = pixels[j], g = pixels[j + 1], b = pixels[j + 2];
        // White LEDs score above saturated coloured lights of similar brightness.
        const level = (r + 2 * g + b + Math.min(r, g, b)) / 5 | 0;
        light[i] = level;
        if (level > peak) peak = level;
      }
      if (peak < 192) return [];
      const cutoff = Math.max(175, peak - 40);
      for (let i = 0; i < n; i++) mask[i] = light[i] >= cutoff ? 1 : 0;
      const candidates = [];
      for (let start = 0; start < n; start++) {
        if (!mask[start]) continue;
        mask[start] = 0;
        queue[0] = start;
        let size = 1, total = 0, sx = 0, sy = 0, top = 0;
        let left = w, right = 0, up = h, down = 0;
        for (let q = 0; q < size; q++) {
          const i = queue[q], y = i / w | 0, x = i - y * w;
          const weight = light[i] - cutoff + 1;
          total += weight;
          sx += x * weight;
          sy += y * weight;
          top = Math.max(top, light[i]);
          left = Math.min(left, x); right = Math.max(right, x);
          up = Math.min(up, y); down = Math.max(down, y);
          if (x > 0 && mask[i - 1]) { mask[i - 1] = 0; queue[size++] = i - 1; }
          if (x + 1 < w && mask[i + 1]) { mask[i + 1] = 0; queue[size++] = i + 1; }
          if (y > 0 && mask[i - w]) { mask[i - w] = 0; queue[size++] = i - w; }
          if (y + 1 < h && mask[i + w]) { mask[i + w] = 0; queue[size++] = i + w; }
        }

        const bw = right - left + 1, bh = down - up + 1;
        if (size < 2 || size > n * 0.04 || top < 192 ||
            bw > bh * 5 || bh > bw * 5 || size < bw * bh * 0.24) continue;
        const cx = sx / total, cy = sy / total;
        // A white wall, window or reflection without local contrast is poor ink.
        let sum = 0, count = 0;
        const radius = Math.max(bw, bh) + 3;
        for (let k = 0; k < 12; k++) {
          const a = k * Math.PI / 6;
          const xx = Math.round(cx + radius * Math.cos(a));
          const yy = Math.round(cy + radius * Math.sin(a));
          if (xx >= 0 && xx < w && yy >= 0 && yy < h) {
            sum += light[yy * w + xx];
            count++;
          }
        }
        const contrast = top - sum / (count || 1);
        if (!count || contrast < 24) continue;
        const quality = (top / 255) * 0.5 + (contrast / 255) * 0.35 +
          Math.min(size / 12, 1) * 0.15;
        candidates.push({ x: (cx + 0.5) / w, y: (cy + 0.5) / h, size, quality });
      }
      return candidates;
    }

    detect(pixels, width, height, nowMs = performance.now()) {
      if (width <= 0 || height <= 0 || pixels.length !== width * height * 4) {
        this.gap = true;
        return null;
      }
      if (this.width !== undefined && (width !== this.width || height !== this.height)) {
        this.reset();
      }
      this.width = width;
      this.height = height;
      const prev = this.previous;
      const dt = prev ? nowMs - prev.time : 0;
      if (prev && (dt < 0 || dt > 450)) {
        // Re-arm the centre without forgetting lamps beside the guide.
        this.previous = null;
        this.reacquiring = true;
        this.gap = true;
        return null;
      }
      if (prev && dt > 160 && !this.gap) {
        this.gap = true;
        return null;
      }

      // Score distance in units of the shorter edge on both axes.
      const unit = Math.min(width, height);
      const distance = (a, b) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) / unit;
      const predict = prev ? {
        x: prev.x + prev.dx * Math.min(dt, 55),
        y: prev.y + prev.dy * Math.min(dt, 55)
      } : this.aim;
      const radius = prev ? clamp(0.045 + dt * 0.0035, 0.09, 0.24) : (this.reacquiring ? 0.31 : 0.21);
      const points = this.regions(pixels, width, height);
      let best = null, bestScore = -Infinity;
      for (const point of points) {
        if (distance(point, prev || this.aim) > radius) continue;
        if (this.background.some(p => distance(p, point) < 0.023)) continue;
        const sizeChange = prev ? Math.abs(Math.log(point.size / prev.size)) : 0;
        const score = point.quality - 3.2 * distance(point, predict) - 0.08 * sizeChange;
        if (score > bestScore) { best = point; bestScore = score; }
      }
      if (!best) {
        this.gap = true;
        return null;
      }

      // Other lights seen while the target is unambiguous are likely lamps.
      // Keep them out of consideration if the moving torch disappears.
      if (!prev) {
        this.background = points.filter(p => p !== best && distance(p, best) > 0.035)
          .sort((a, b) => b.quality - a.quality).slice(0, 24);
        this.aim = { x: 0.5, y: 0.5 };
      }

      let x = best.x, y = best.y, dx = 0, dy = 0;
      if (prev && !this.gap && dt > 0) {
        const speed = distance(prev, best) / dt;
        // More smoothing while stationary, less lag on quick curves.
        const alpha = clamp(0.25 + 600 * speed + dt / 400, 0.25, 0.94);
        x = prev.x + alpha * (best.x - prev.x);
        y = prev.y + alpha * (best.y - prev.y);
        dx = 0.65 * (x - prev.x) / dt + 0.35 * prev.dx;
        dy = 0.65 * (y - prev.y) / dt + 0.35 * prev.dy;
      }
      this.previous = { x, y, dx, dy, size: best.size, time: nowMs };
      this.gap = false;
      return { x, y };
    }
  }

  globalThis.LightTracker = LightTracker;
})();
