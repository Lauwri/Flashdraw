// Track a brightly coloured sticker against a neutral background. Only an
// explicit tap can teach the tracker a hue. Coordinates are unmirrored.
globalThis.ColorMarker = class ColorMarker {
  constructor() { this.reset(); }

  reset() {
    this.tap = this.hue = this.previous = null;
    this.invalid = false;
  }

  get selected() { return !!this.hue; }

  lock(x, y) {
    this.reset();
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
      this.invalid = true;
      return;
    }
    this.tap = { x, y };
  }

  detect(pixels, w, h, now = performance.now()) {
    const n = w * h;
    if (!this.tap && !this.hue) return null;
    if (w <= 0 || h <= 0 || pixels.length !== n * 4) {
      this.previous = null;
      return null;
    }

    // Project RGB onto the colour plane perpendicular to the grey axis.
    // Compare angles so a change of exposure needn't change the match.
    let seed = -1;
    let hue = this.hue;
    if (this.tap) {
      const { x, y } = this.tap;
      this.tap = null;
      seed = Math.min(w - 1, Math.floor(x * w)) + w * Math.min(h - 1, Math.floor(y * h));
      const j = seed * 4, r = pixels[j], g = pixels[j + 1], b = pixels[j + 2];
      const peak = Math.max(r, g, b), chroma = peak - Math.min(r, g, b);
      this.invalid = true;
      if (peak < 100 || chroma < Math.max(60, peak * 0.45)) return null;
      const u = 2 * r - g - b, v = Math.sqrt(3) * (g - b);
      const length = Math.hypot(u, v);
      hue = { u: u / length, v: v / length };
    }

    if (this.mask?.length !== n) {
      this.mask = new Uint8Array(n);
      this.queue = new Uint32Array(n);
    }
    const { mask, queue, previous } = this;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = pixels[j], g = pixels[j + 1], b = pixels[j + 2];
      const peak = Math.max(r, g, b), chroma = peak - Math.min(r, g, b);
      mask[i] = 0;
      if (peak < 65 || chroma < Math.max(40, peak * 0.35)) continue;
      const u = 2 * r - g - b, v = Math.sqrt(3) * (g - b);
      const dot = u * hue.u + v * hue.v;
      if (dot > 0 && dot * dot >= 0.90 * (u * u + v * v)) mask[i] = 1;
    }

    // On selection inspect only the tapped component. Later, prefer the
    // nearest matching component of roughly the learned size.
    let best = null, cost = Infinity;
    const unit = Math.min(w, h), end = seed < 0 ? n : seed + 1;
    for (let start = Math.max(seed, 0); start < end; start++) {
      if (!mask[start]) continue;
      mask[start] = 0;
      queue[0] = start;
      let size = 1, sx = 0, sy = 0;
      for (let q = 0; q < size; q++) {
        const i = queue[q], x = i % w, y = (i / w) | 0;
        sx += x;
        sy += y;
        if (x > 0 && mask[i - 1]) { mask[i - 1] = 0; queue[size++] = i - 1; }
        if (x + 1 < w && mask[i + 1]) { mask[i + 1] = 0; queue[size++] = i + 1; }
        if (y > 0 && mask[i - w]) { mask[i - w] = 0; queue[size++] = i - w; }
        if (y + 1 < h && mask[i + w]) { mask[i + w] = 0; queue[size++] = i + w; }
      }
      if (size < 4 || size > n * 0.06) continue;
      const ratio = this.selected ? size / this.area : 1;
      if (ratio < 0.2 || ratio > 5) continue;
      const x = sx / size + 0.5, y = sy / size + 0.5;
      const dist = previous ? Math.hypot(x - previous.x, y - previous.y) / unit : 0;
      const score = dist + 0.05 * Math.abs(Math.log(ratio));
      if (score < cost) {
        cost = score;
        best = { x, y, size, dist, time: now };
      }
    }

    // Always return a stroke break before resuming after a jump or stall.
    if (!best || (previous && (best.dist > 0.22 || now - previous.time > 160 ||
        now < previous.time || w !== this.width || h !== this.height))) {
      this.previous = null;
      return null;
    }
    if (!this.selected) {
      this.hue = hue;
      this.area = best.size;
      this.invalid = false;
    }
    this.width = w;
    this.height = h;
    this.previous = best;
    return { x: best.x / w, y: best.y / h };
  }
};
