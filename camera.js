/* Load after tracker.js, marker.js and hand.js. Mount .video in a square with object-fit: cover,
   object-position: center. Video, detector results and taps share one
   unflipped coordinate system. No video leaves this device. */
(() => {
  const size = 280;
  const interval = 1000 / 30;

  function cameraError(reason) {
    switch (reason?.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return 'Allow camera access in your browser settings, then try again.';
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'No camera was found. Try a phone with a rear camera.';
      case 'NotReadableError':
      case 'AbortError':
        return 'The camera is busy. Close other camera apps and try again.';
      default:
        return 'Couldn’t open the camera. Try again in Safari or Chrome.';
    }
  }

  class FlashCamera {
    constructor({ point, error }) {
      this.point = point;
      this.error = error;
      this.mode = 'light';
      this.loading = '';
      this.pending = null;
      this.hand = null;
      this.destroyed = false;
      this.tracker = new globalThis.LightTracker();
      this.session = null;
      const video = this.video = document.createElement('video');
      video.autoplay = true;
      video.muted = video.defaultMuted = true;
      video.playsInline = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      const surface = this.surface = document.createElement('canvas');
      surface.width = surface.height = size;
      this.ctx = surface.getContext('2d', { alpha: false, willReadFrequently: true });
    }

    reset() { this.tracker.reset(); }

    lock(x, y) {
      if (this.loading || this.mode === 'hand') return;
      this.tracker.lock(x, y);
      // Select from the last displayed crop, before a moving object has
      // time to leave the tapped location. Never reuse a stalled frame.
      const session = this.session;
      if (this.mode === 'marker' && session?.markerFrame && performance.now() - session.markerTime < 150) {
        this.tracker.detect(session.markerFrame, size, size, session.markerTime);
      }
    }

    async setMode(mode) {
      if (this.destroyed) throw new Error('The camera has been closed.');
      if (!['light', 'marker', 'hand'].includes(mode)) throw new Error('Unknown tracking mode.');
      if (mode === this.loading) return this.pending.promise;

      // Even reselecting the original mode cancels an outstanding model load.
      this.pending = null;
      this.loading = '';
      if (mode === this.mode) return true;
      if (this.session) this.session.markerFrame = null;
      if (mode === 'hand' && !this.hand) {
        this.loading = mode;
        const request = this.pending = {};
        request.promise = this.loadHand(request);
        if (this.session?.stream) this.point(null);
        return request.promise;
      }

      if (mode === 'hand') this.hand.reset();
      this.tracker = mode === 'hand' ? this.hand : mode === 'marker'
        ? new globalThis.ColorMarker() : new globalThis.LightTracker();
      this.mode = mode;
      if (this.session?.stream) this.point(null);
      return true;
    }

    // Keep the old detector intact until the new one succeeds. A stale
    // completion owns its unused model, but cannot change the active mode.
    async loadHand(request) {
      try {
        const model = await globalThis.HandTracker.create();
        if (this.pending !== request) {
          model.close();
          return false;
        }
        this.tracker = this.hand = model;
        this.mode = 'hand';
        return true;
      } catch (reason) {
        if (this.pending !== request) return false;
        throw reason;
      } finally {
        if (this.pending === request) {
          this.loading = '';
          this.pending = null;
        }
      }
    }

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.pending = null;
      this.loading = '';
      this.stop();
      this.hand?.close();
      this.hand = null;
    }

    stop() {
      const session = this.session;
      this.reset();
      if (!session) return;
      this.session = null;
      clearInterval(session.watchdog);
      const video = this.video;
      if (session.id != null) {
        if (session.useVideoFrames) video.cancelVideoFrameCallback?.(session.id);
        else cancelAnimationFrame(session.id);
      }
      video.removeEventListener('error', session.failed);
      if (session.stream) {
        for (const track of session.stream.getTracks()) {
          track.removeEventListener('ended', session.failed);
          track.stop();
        }
      }
      video.pause();
      video.srcObject = null;
      this.ctx?.clearRect(0, 0, size, size);
    }

    async start(facing = 'environment') {
      if (this.destroyed) return false;
      this.stop();
      const video = this.video;
      const session = this.session = {
        useVideoFrames: typeof video.requestVideoFrameCallback === 'function',
        id: null, next: null, lastVideoTime: -1
      };
      const active = () => this.session === session;
      const fail = message => {
        if (!active()) return false;
        this.stop();
        this.error(message);
        return false;
      };
      session.failed = () => fail('The camera stopped. Reopen it to keep playing.');
      if (!navigator.mediaDevices?.getUserMedia || !this.ctx) {
        return fail('Open the HTTPS game link directly in Safari or Chrome to use the camera.');
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facing === 'user' ? 'user' : 'environment' },
            width: { ideal: 1280 }, height: { ideal: 720 },
            frameRate: { ideal: 30 }
          }
        });
        // A permission prompt can outlive the camera screen.
        if (!active()) {
          stream.getTracks().forEach(track => track.stop());
          return false;
        }
        session.stream = stream;
        const [track] = stream.getVideoTracks();
        if (!track || track.readyState === 'ended') {
          return fail('The camera is unavailable. Try opening it again.');
        }
        track.addEventListener('ended', session.failed);
        video.addEventListener('error', session.failed);
        video.srcObject = stream;
        await video.play();
        if (!active()) return false;
      } catch (reason) {
        return fail(cameraError(reason));
      }

      const requestFrame = () => {
        session.id = session.useVideoFrames
          ? video.requestVideoFrameCallback(now => frame(now))
          : requestAnimationFrame(frame);
      };
      // Some browsers throttle video callbacks when the preview is dimmed.
      // Poll a progressing video clock during gaps, without duplicating frames
      // or creating a second callback chain.
      const frame = (now, poll = false) => {
        if (!active()) return;
        if (!poll) session.id = null;
        const w = video.videoWidth, h = video.videoHeight;
        if (!this.loading && video.readyState >= 2 && w && h &&
            ((session.useVideoFrames && !poll) || session.lastVideoTime !== video.currentTime) &&
            (session.next === null || now >= session.next - 0.01)) {
          // Keep the 30 Hz cadence through small timing variations. Skip old
          // slots after a pause instead of processing a burst of stale frames.
          session.next = (session.next === null || now - session.next >= interval
            ? now : session.next) + interval;
          session.lastVideoTime = video.currentTime;
          session.sampledAt = now;
          if (session.w && (w !== session.w || h !== session.h)) {
            session.markerFrame = null;
            this.reset();
            this.point(null);
          } else {
            const side = Math.min(w, h);
            let result;
            try {
              this.ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
              if (this.mode === 'hand') {
                result = this.tracker.detect(this.surface, now);
              } else {
                const rgba = this.ctx.getImageData(0, 0, size, size).data;
                if (this.mode === 'marker') {
                  session.markerFrame = rgba;
                  session.markerTime = now;
                }
                result = this.tracker.detect(rgba, size, size, now);
              }
            } catch {
              return fail('Couldn’t read the camera image. Reopen the camera and try again.');
            }
            this.point(result);
          }
          session.w = w;
          session.h = h;
        }
        if (active() && !poll) requestFrame();
      };
      session.sampledAt = performance.now();
      session.watchdog = setInterval(() => {
        const now = performance.now();
        if (!document.hidden && now - session.sampledAt > 66) frame(now, true);
      }, 40);
      requestFrame();
      return true;
    }
  }

  globalThis.FlashCamera = FlashCamera;
})();
