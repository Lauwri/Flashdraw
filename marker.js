// Pick a small, distinct region near the tap. Colourful markers are tracked
// by hue. For neutral or pale objects use tone and channel differences.
globalThis.ColorMarker = class ColorMarker {
  constructor() { this.reset(); }

  reset() {
    this.tap = this.target = this.previous = null;
    this.invalid = false;
  }

  get selected() { return !!this.target; }

  lock(x, y) {
    this.reset();
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
      this.invalid = true;
      return;
    }
    this.tap = { x, y };
  }

  // Group pixels in a fingertip-sized neighbourhood so a tiny highlight,
  // shadow or a tap just outside the object does not set the marker colour.
  samples(pixels, w, h, tap) {
    const bins = new Map();
    const cx = Math.floor(tap.x), cy = Math.floor(tap.y), radius = tap.radius;
    for (let y = Math.max(0, cy - radius); y <= Math.min(h - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(w - 1, cx + radius); x++) {
        const d2 = (cx - x) ** 2 + (cy - y) ** 2;
        if (d2 > radius * radius) continue;
        const j = (y * w + x) * 4;
        const r = pixels[j], g = pixels[j + 1], b = pixels[j + 2];
        const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
        let bin = bins.get(key);
        if (!bin) {
          bin = { r: 0, g: 0, b: 0, count: 0, weight: 0 };
          bins.set(key, bin);
        }
        bin.r += r;
        bin.g += g;
        bin.b += b;
        bin.count++;
        bin.weight += 1 / (1 + 6 * d2 / (radius * radius));
      }
    }
    return [...bins.values()].sort((a, b) => b.weight - a.weight).slice(0, 6)
      .map(({r, g, b, count}) => ({r: r / count, g: g / count, b: b / count}));
  }

  segment(pixels, sample) {
    const { r, g, b } = sample, mask = this.mask;
    const peak = Math.max(r, g, b), chroma = peak - Math.min(r, g, b);
    if (chroma < 18 || chroma < peak * 0.22) {
      // Black, white, grey and muted markers have no reliable hue. Limit
      // tone drift and keep a pale object distinct from white surroundings.
      const tolerance = Math.max(17, 0.65 * chroma);
      for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
        const dr = pixels[j] - r, dg = pixels[j + 1] - g, db = pixels[j + 2] - b;
        mask[i] = Math.abs(dr + 2 * dg + db) <= 4 * 30 &&
          Math.max(dr, dg, db) - Math.min(dr, dg, db) <= tolerance ? 1 : 0;
      }
    } else {
      const u = 2 * r - g - b, v = Math.sqrt(3) * (g - b);
      const norm = 0.86 * (u * u + v * v);
      const saturation = 0.50 * chroma / peak;
      for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
        const red = pixels[j], green = pixels[j + 1], blue = pixels[j + 2];
        const high = Math.max(red, green, blue);
        mask[i] = 0;
        if (high - Math.min(red, green, blue) < Math.max(9, high * saturation)) continue;
        const x = 2 * red - green - blue, y = Math.sqrt(3) * (green - blue);
        const dot = u * x + v * y;
        if (dot > 0 && dot * dot >= norm * (x * x + y * y)) mask[i] = 1;
      }
    }
  }

  find(w, h, tap) {
    const { mask, queue, previous } = this;
    const unit = Math.min(w, h);
    let best = null;
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start]) continue;
      mask[start] = 0;
      queue[0] = start;
      let size = 1, sx = 0, sy = 0, nearest = Infinity;
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (let q = 0; q < size; q++) {
        const i = queue[q], y = i / w | 0, x = i - y * w;
        sx += x;
        sy += y;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        if (tap) nearest = Math.min(nearest, (x + 0.5 - tap.x) ** 2 + (y + 0.5 - tap.y) ** 2);
        if (x > 0 && mask[i - 1]) { mask[i - 1] = 0; queue[size++] = i - 1; }
        if (x + 1 < w && mask[i + 1]) { mask[i + 1] = 0; queue[size++] = i + 1; }
        if (y > 0 && mask[i - w]) { mask[i - w] = 0; queue[size++] = i - w; }
        if (y + 1 < h && mask[i + w]) { mask[i + w] = 0; queue[size++] = i + w; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (size < 4 || size > mask.length * 0.06 || size < bw * bh * 0.22 ||
          Math.max(bw, bh) > 0.42 * unit || bw > 9 * bh || bh > 9 * bw) continue;
      const x = sx / size + 0.5, y = sy / size + 0.5;
      const dist = previous ? Math.hypot(x - previous.x, y - previous.y) / unit : 0;
      let score;
      if (tap) {
        if (nearest > tap.radius ** 2) continue;
        // Prefer a supported region over tiny islands of noise or glare.
        const centre = Math.hypot(x - tap.x, y - tap.y);
        score = (0.6 * Math.sqrt(nearest) + 0.16 * centre) / tap.radius + 2.2 / Math.sqrt(size);
      } else {
        const ratio = size / this.area;
        if (ratio < 0.2 || ratio > 5) continue;
        score = dist + 0.05 * Math.abs(Math.log(ratio));
      }
      if (!best || score < best.score) best = { x, y, size, dist, score };
    }
    return best;
  }

  detect(pixels, w, h, now = performance.now()) {
    if (!this.tap && !this.target) return null;
    const n = w * h;
    if (w <= 0 || h <= 0 || pixels.length !== n * 4) {
      this.previous = null;
      return null;
    }
    if (this.mask?.length !== n) {
      this.mask = new Uint8Array(n);
      this.queue = new Uint32Array(n);
    }
    let best = null;
    if (this.tap) {
      const tap = { x: this.tap.x * w, y: this.tap.y * h, radius: Math.ceil(0.048 * Math.min(w, h)) };
      this.tap = null;
      for (const sample of this.samples(pixels, w, h, tap)) {
        this.segment(pixels, sample);
        const region = this.find(w, h, tap);
        if (region && (!best || region.score < best.score)) {
          best = region;
          this.target = sample;
        }
      }
      this.invalid = !best;
      if (best) this.area = best.size;
    } else {
      this.segment(pixels, this.target);
      best = this.find(w, h, null);
    }

    // Always return a stroke break before resuming after a jump or stall.
    const previous = this.previous;
    if (!best || (previous && (best.dist > 0.22 || now - previous.time > 160 ||
        now < previous.time || w !== this.width || h !== this.height))) {
      this.previous = null;
      return null;
    }
    this.width = w;
    this.height = h;
    this.previous = { x: best.x, y: best.y, time: now };
    return { x: best.x / w, y: best.y / h };
  }
};
