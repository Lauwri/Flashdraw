/* One light in a rear camera frame. Coordinates are in the camera's original
   orientation. A null result is a stroke break, even if the light returns. */
(() => {
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  class LightTracker {
    constructor() { this.reset(); }

    reset() {
      this.lock(0.5, 0.5);
      this.manual = false;
    }

    // A tap restricts acquisition to that source until the player selects Auto.
    lock(x, y) {
      this.aim = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
      this.previous = null;
      this.manual = true;
      this.other = [];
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
      if (peak < 205) return [];
      // Isolate the clipped LED core even when it touches a bright wall.
      // A second pass can find a dimmer source beside a saturated lamp.
      const high = Math.max(201, peak - 10);
      const candidates = [];
      for (const cutoff of [high, Math.max(189, peak - 39)]) {
        for (let i = 0; i < n; i++) mask[i] = light[i] >= cutoff ? 1 : 0;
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
          const fill = size / (bw * bh);
          if (size < 4 || size > n * 0.024 || top < 205 ||
              (cutoff < high && top >= high) || bw > bh * 2.4 || bh > bw * 2.4 ||
              fill < 0.42 || (size > 70 && fill > 0.94)) continue;
          const cx = sx / total, cy = sy / total;
          // A point source falls off in multiple directions. Sample outside
          // the core, ignoring out-of-frame samples at the edge.
          let sum = 0, count = 0, darker = 0;
          const radius = Math.max(bw, bh) + 3;
          for (let k = 0; k < 16; k++) {
            const a = k * Math.PI / 8;
            const xx = Math.round(cx + radius * Math.cos(a));
            const yy = Math.round(cy + radius * Math.sin(a));
            if (xx >= 0 && xx < w && yy >= 0 && yy < h) {
              const diff = top - light[yy * w + xx];
              sum += diff;
              if (diff >= 20) darker++;
              count++;
            }
          }
          const contrast = sum / count;
          if (!count || contrast < 24 || darker < count * 0.60) continue;
          const quality = 0.34 * (top - 205) / 50 + 0.35 * Math.min(1, contrast / 105) +
            0.15 * Math.min(1, size / 22) + 0.16 * Math.min(bw, bh) / Math.max(bw, bh);
          const clipped = !left || !up || right === w - 1 || down === h - 1;
          candidates.push({ x: (cx + 0.5) / w, y: (cy + 0.5) / h, top, size, quality, clipped });
        }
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
        // Break the line across a stalled camera frame.
        this.previous = null;
        this.other = [];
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
      const radius = clamp(0.045 + dt * 0.0035, 0.09, 0.24);
      const points = this.regions(pixels, width, height)
        .sort((a, b) => b.quality - a.quality).slice(0, 32);
      const sameSource = (a, b) => Math.abs(a.top - b.top) < 14 &&
        a.size < b.size * 2 && b.size < a.size * 2;
      const isLamp = p => this.background.some(l => distance(l, p) < 0.022 && sameSource(l, p));
      let best = null, bestScore = -Infinity, alternative = null, altScore = -Infinity;
      for (const p of points) {
        const d = distance(p, prev || this.aim);
        if (isLamp(p)) continue;
        if (prev && d <= radius && Math.abs(Math.log(p.size / prev.size)) < 1.65) {
          // A new, nearby bright spot must go through the switch logic
          // below if the original spot is still visible.
          const stable = d < 0.012 && sameSource(p, prev) ? 0.42 : 0;
          const score = p.quality + stable - 3.2 * distance(p, predict)
            - 0.08 * Math.abs(Math.log(p.size / prev.size));
          if (score > bestScore) { best = p; bestScore = score; }
        }
        if (this.manual) {
          if (d > 0.065) continue;
        } else if (p.clipped || p.quality < 0.60) continue;
        // Keep a short history of other spots. A moving source can displace
        // a static false lock, even on the opposite side of the frame.
        const last = this.other.find(q => sameSource(p, q) && distance(p, q) < 0.075);
        p.origin = last?.origin || { x: p.x, y: p.y };
        p.moving = !!last && distance(p, p.origin) > 0.025;
        const centre = p.top >= 230 ? 0.18 * Math.max(0, 1 - d / 0.09) : 0;
        const score = p.quality + (this.manual ? -5 * d : (p.moving ? 0.26 : 0) + (!prev ? centre : 0));
        if (score > altScore) { alternative = p; altScore = score; }
      }
      this.other = points.filter(p => p !== best);
      if (prev && best && !this.manual && alternative && alternative !== best &&
          distance(prev, best) < 0.012 && nowMs - prev.moved > 85 &&
          (alternative.quality > best.quality + 0.16 ||
            (alternative.moving && alternative.quality >= best.quality - 0.15))) {
        // Remember the reflection's appearance, not just its position.
        this.background = [best, ...this.background].slice(0, 24);
        best = null;
      }
      // A new peak can raise the segmentation threshold enough to erase
      // the old reflection. Break before following the new source.
      if (prev && best && !this.gap && Math.abs(best.top - prev.top) > 25 &&
          distance(prev, best) > 0.025) best = null;
      if (!best && (!prev || this.gap)) best = alternative;
      if (!best) {
        this.gap = true;
        return null;
      }
      if (!prev || this.gap) {
        this.background = points.filter(p => p !== best && distance(p, best) > 0.035 && !p.moving)
          .slice(0, 24);
        this.other = points.filter(p => p !== best);
      }
      if (this.manual) this.aim = { x: best.x, y: best.y };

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
      const moved = !prev || this.gap || distance(prev, best) > 0.01 ? nowMs : prev.moved;
      this.previous = { x, y, dx, dy, size: best.size, top: best.top, time: nowMs, moved };
      this.gap = false;
      return { x, y };
    }
  }

  globalThis.LightTracker = LightTracker;
})();
