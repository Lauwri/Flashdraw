// One shared screen. Only a held button reveals a word. The match clock
// runs independently of the camera, including while the next word is hidden.
(() => {
  let tv, attempt = 0, held = null, seen = false, inked = false, failure = '';
  let mode = 'hand', markerHint = '';
  const control = (name, text, cls = '') =>
    `<button type="button" class="${cls}" data-single="${name}" id="${name}">${text}</button>`;

  function singleScreen() {
    tv = !!settings.tv;
    mode = camera?.mode === 'marker' ? 'marker' : 'hand';
    held = null;
    seen = tv;
    inked = false;
    failure = '';
    countUntil = 0;
    render('single', page(`${hud}
      <div class="center prompt">${kicker(`${roundText()} · Drawer ${match.drawer}`)}
        <h2 id="prompt"></h2></div>
      ${board}${statusHTML}
      <div class="controls">
        ${tv ? '<p class="small center">Use a word card or ask an opponent to whisper a word. Face away from the TV.</p>'
          : control('peek', 'Hold to see word', 'primary')}
        <div class="row">${button('clear', 'Clear')}
          ${control('start', `Start ${match.duration}s`, 'accent')}
          ${control('skip', 'Skip')}${control('correct', 'Got it! +1', 'accent')}</div>
        <div class="row singleCamera">
          ${control('camera', 'Enable rear camera', 'primary')}
          ${control('mode', 'Use marker', 'secondary')}
          ${button('feed', 'Hide video', '', 'id="singleFeed"')}
        </div>
      </div>
      <p class="small center" id="tip"></p>`, tv ? 'play single tv' : 'play single'));
    clearBoard(false);
    $('#board canvas').onpointerdown = e => {
      if (e.button !== 0 || !camOn || mode !== 'marker' || held !== null || countUntil ||
          document.hidden || dialog.open || $('#board').classList.contains('hideVideo')) return;
      const { x, y } = pointerPos(e);
      lift();
      camera.lock(x, y);
      refresh();
    };
    $('.single .controls').onclick = e => {
      const action = e.target.closest('[data-single]')?.dataset.single;
      if (held !== null || countUntil) return;
      if (action === 'camera') {
        if (camBusy || camOn) stop();
        else enable();
      } else if (action === 'mode' && !camBusy && (!camOn || match.phase === 'ready')) {
        mode = mode === 'hand' ? 'marker' : 'hand';
        failure = '';
        if (camOn) {
          clearBoard(false);
          enable();
        } else refresh();
      } else if (action === 'start' && match.phase === 'ready' && camOn && !markerPrompt()) {
        keepAwake();
        lift();
        clearBoard(false);
        countUntil = Date.now() + 3000;
        put('#count', '3');
        refresh();
      } else if (match.phase === 'playing' && seen && (action === 'correct' || action === 'skip')) {
        const correct = action === 'correct';
        if (!match.guess(correct)) return singleTick(Date.now());
        seen = tv;
        inked = false;
        lift();
        clearBoard(false);
        refresh();
        notify(correct ? '+1 point' : 'Skipped');
      }
    };
    if (!tv) bindPeek($('#peek'));
    refresh();
  }

  function bindPeek(peek) {
    peek.onpointerdown = e => {
      if (e.button !== 0 || held !== null) return;
      peek.setPointerCapture(e.pointerId);
      reveal(e.pointerId);
    };
    peek.onpointerup = peek.onpointercancel = peek.onlostpointercapture = e => {
      if (e.pointerId === held) conceal();
    };
    peek.onkeydown = e => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        if (!e.repeat) reveal(e.code);
      }
    };
    peek.onkeyup = e => { if (e.code === held) conceal(); };
    peek.onblur = conceal;
    peek.oncontextmenu = e => e.preventDefault();
  }

  function reveal(id) {
    if (tv || inked || held !== null || match.phase !== 'playing' || !match.remaining() || document.hidden) return;
    lift();
    held = id;
    seen = true;
    refresh();
  }

  function conceal() {
    if (held === null) return;
    held = null;
    if (view === 'single' && match) refresh();
  }
  window.addEventListener('blur', conceal);
  window.addEventListener('pagehide', conceal);
  document.addEventListener('visibilitychange', conceal);

  function markerPrompt() {
    if (!camOn || mode !== 'marker' || camera.tracker.selected) return '';
    return camera.tracker.invalid ? 'No clear outline. Try a plainer background and tap again.'
      : 'Tap a small object that stands out from its background.';
  }

  function status(peeking, waiting) {
    if (peeking) return 'Release before showing the screen.';
    if (failure) return failure;
    if (camBusy) return mode === 'hand' ? 'Loading hand tracking…' : 'Opening camera…';
    if (!camOn) return mode === 'hand' ? 'Enable the rear camera to draw with your finger.'
      : 'Enable the camera, then tap a small object in the video.';
    if (markerHint) return markerHint;
    if (waiting || (countUntil && !tv)) return 'Pass the screen privately to the drawer.';
    return mode === 'marker' ? 'Cover the object to lift. Tap it to reselect.'
      : 'Point to draw. Curl your index finger to lift.';
  }

  function refresh() {
    const playing = match.phase === 'playing', peeking = !tv && held !== null;
    const waiting = playing && !seen;
    markerHint = markerPrompt();
    if (markerHint) countUntil = 0;
    updateHUD(match.team.name, match.points, match.remaining(), match.duration);
    put('#prompt', peeking ? match.word : countUntil ? 'Get ready!' : !playing
      ? 'Practice a stroke' : waiting ? 'Drawer only' : 'Guess out loud!');
    $('#prompt').classList.toggle('long', peeking && match.word.length > 10);
    visible('#count', !!countUntil);
    visible('#start', !playing);
    $('#start').disabled = !camOn || !!markerHint;
    for (const id of ['#peek', '#skip', '#correct']) visible(id, playing);
    $('.single .controls').inert = !!countUntil;
    if (!tv) {
      $('#peek').disabled = inked;
      $('#peek').classList.toggle('held', peeking);
      put('#peek', peeking ? 'Release to hide' : inked ? 'Word hidden' :
        seen ? 'Hold to peek again' : 'Hold to see word');
    }
    put('#skip', `Skip (${match.skips})`);
    $('#skip').disabled = !seen || peeking || !match.skips;
    $('#correct').disabled = !seen || peeking;
    $('#board').style.visibility = peeking ? 'hidden' : '';
    $('#board').classList.toggle('filming', camOn);
    $('#board').classList.toggle('picking', !!markerHint);
    $('#camera').classList.toggle('primary', !camOn && !camBusy);
    put('#camera', camBusy ? 'Cancel loading' : camOn ? 'Stop camera' : failure
      ? 'Try camera again' : 'Enable rear camera');
    put('#mode', mode === 'hand' ? 'Use marker' : 'Use hand');
    visible('#mode', !camBusy && !(playing && camOn));
    visible('#singleFeed', playing && camOn && !markerHint);
    if (!camOn) {
      $('#board').classList.toggle('hideVideo', false);
      put('#singleFeed', 'Hide video');
    }
    put('#status', status(peeking, waiting));
    put('#tip', playing && tv ? 'Give the drawer a new word after every point or skip.'
      : 'Keep the screen facing the guessers and the camera facing the drawer.');
  }

  function lift() {
    lastDot = null;
    moveCursor(null);
  }
  function canDraw() {
    return !countUntil && held === null && !document.hidden && !dialog.open &&
      (match.phase === 'ready' || (seen && match.remaining() > 0));
  }
  function point(p) {
    if (!camOn || view !== 'single') return;
    if (markerHint !== markerPrompt()) refresh();
    const now = Date.now();
    if (!p || markerHint || !canDraw()) {
      if (cursor || lastDot) lift();
      return;
    }
    if (now - lastSeen > 250) lastDot = null;
    lastSeen = now;
    moveCursor(p);
    paint(p, false, false);
    if (!tv && !inked && match.phase === 'playing') {
      inked = true;
      refresh();
    }
  }
  function stop(reason = '') {
    attempt++;
    countUntil = 0;
    failure = reason;
    camOn = camBusy = false;
    camera?.stop();
    lift();
    refresh();
  }
  async function enable() {
    const id = ++attempt;
    if (!camera) {
      const device = camera = new FlashCamera({
        point: p => { if (device === camera && camOn) point(p); },
        error(reason) {
          if (device === camera && view === 'single' && (camBusy || camOn)) stop(reason);
        },
      });
    }
    const source = camera;
    const current = () => source === camera && view === 'single' && id === attempt;
    camOn = false;
    source.stop();
    failure = '';
    camBusy = true;
    lift();
    $('#board').prepend(source.video);
    refresh();
    try {
      // Start camera permission during the tap. FlashCamera reuses its
      // pending or loaded hand model across turns.
      const [ok, ready] = await Promise.all([source.start('environment'), source.setMode(mode)]);
      if (!current()) return;
      if (!ok || ready === false) return stop('Camera unavailable. Check camera access and retry.');
      const track = source.video.srcObject?.getVideoTracks()[0];
      if (track?.getSettings?.().facingMode === 'user') {
        return stop('Use a rear camera so the drawer can’t see the sketch.');
      }
      lift();
      camBusy = false;
      camOn = true;
      refresh();
    } catch (error) {
      if (!current()) return;
      if (error?.name === 'WebGLUnavailable') return stop('Hand needs WebGL. Use marker on this browser.');
      stop(mode === 'hand' ? 'Hand tracking unavailable. Try a marker.'
        : 'Couldn’t open marker tracking. Check camera access and retry.');
    }
  }

  function singleTick(now) {
    if (countUntil && now >= countUntil) {
      match.start(countUntil);
      countUntil = 0;
      refresh();
    } else if (countUntil) put('#count', Math.ceil((countUntil - now) / 1000));
    if (match.tick(now) || match.phase === 'result') {
      held = null;
      stop();
      finishTurn();
      return;
    }
    if (dialog.open) conceal();
    if (match.phase === 'playing') updateClock(match.remaining(now), match.duration);
    if (cursor && now - lastSeen > 250) lift();
  }

  globalThis.singleScreen = singleScreen;
  globalThis.singleTick = singleTick;
})();
