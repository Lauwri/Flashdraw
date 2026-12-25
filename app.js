'use strict';
const $ = (s) => document.querySelector(s),
  root = $('#root'),
  dialog = $('#sheet'),
  modal = $('#sheetBody');
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (a) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[a],
  );
const icons = {
  zap: '<path d="M14 2 4 14l7-1-1 9 10-13-7 1Z" fill="currentColor"/>',
  camera:
    '<path d="M4 6h4l2-3h4l2 3h4q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2Z"/><circle cx="12" cy="13" r="4"/>',
  join: '<path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 9v6m4-6v6m4-6v6"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  timer: '<path d="M10 2h4M12 9v4l3 2M18 7l2-2"/><circle cx="12" cy="13" r="8"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1a7 6 0 0 1 14 0v1M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 4 5v1"/>',
  pen: '<path d="m4 15 12-12q1-1 2 0l3 3q1 1 0 2L9 20l-6 1Zm10-9 5 5"/>',
  check: '<path d="m4 12 5 5 11-11" stroke-width="2.8"/>',
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ''}</svg>`;
}
const button = (act, title, cls = '', attrs = '') =>
  `<button type="button" class="${cls}" data-go="${act}" ${attrs}>${title}</button>`;
const b = (act, title) => button(act, title, 'textbtn'),
  primary = (act, title) => button(act, title, 'primary wide');
const kicker = (title) => `<span class="eyebrow">${title}</span>`,
  statusHTML = '<p class="status" id="status" role="status"></p>';
const page = (html, cls = '') => `<section class="wrap ${cls}">${html}</section>`;
const put = (sel, value) => {
  const e = $(sel);
  if (e && e.textContent !== String(value)) e.textContent = value;
};
const visible = (sel, show) => {
  if ($(sel)) $(sel).hidden = !show;
};
let toastTimer;
function notify(s) {
  clearTimeout(toastTimer);
  put('#toast', s);
  visible('#toast', true);
  toastTimer = setTimeout(() => visible('#toast', false), 1800);
}
function show(html) {
  modal.innerHTML = html;
  if (!dialog.open) dialog.showModal();
}
function dismiss() {
  dialog.close();
  modal.replaceChildren();
}
function help() {
  show(`<h2>How to play</h2>
  <p>Make at least two teams of two or more. The drawer faces the camera with their back to the TV. Only guessers can watch the sketch during a turn.</p>
  <ol>
  <li><strong>One phone</strong> · A teammate holds the phone with the screen facing the guessers. Start the turn, let the drawer privately hold to see each word, then turn the screen back to the team.</li>
  <li><strong>One phone + TV</strong> · Mirror the phone using your device controls. Use paper cards or ask an opponent to whisper each word. The app keeps words off the screen.</li>
  <li><strong>Paired phones</strong> · Open a room on the drawer’s phone. Scan the code with the guessing phone, select a tracker and enable its camera. Mirror only the guessing phone. The drawer holds to draw and releases to move.</li>
  </ol>
  <p>To draw by hand, extend your index finger and curl it to lift the pen. Draw silently without letters or numbers. Call out guesses and tap <strong>Got it!</strong> for a point. Two skips per turn. The clock keeps running between words.</p><br>
  <p>Rotate drawers each round. The highest score wins after equal turns. Ties get 20 seconds each.</p><br>${primary('dismiss', 'Got it')}`);
}
let view = 'home',
  match = null,
  settings,
  code = '',
  network,
  peers = new Set(),
  cameras = new Map(),
  lead = '',
  remote = {},
  message = '',
  countUntil = 0,
  signalAt = 0;
let camera,
  camBusy = false,
  camOn = false,
  labInk = true,
  camFailure = '',
  torch = null,
  torchPending = false,
  torchEpoch = 0,
  wake;
let pen = false,
  cursor = null,
  lastSeen = 0,
  localPointer = null,
  points = [],
  lastDot = null;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (v) => alphabet[v % 32]).join('');
async function keepAwake() {
  try {
    if (!wake && document.visibilityState === 'visible' && navigator.wakeLock) {
      const lock = await navigator.wakeLock.request('screen');
      if (view === 'home') {
        lock.release();
        return;
      }
      wake = lock;
      lock.onrelease = () => {
        if (wake === lock) wake = null;
      };
    }
  } catch {}
}
function render(name, html) {
  view = name;
  root.innerHTML = html;
  for (const el of root.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  document.body.dataset.view = name;
  visible('#roomBtn', !!code);
  put('#roomBtn', code);
  window.scrollTo(0, 0);
}
function shutdown() {
  network?.destroy();
  network = null;
  peers.clear();
  cameras.clear();
  clearCards();
  lead = '';
  message = '';
  remote = {};
  camera?.destroy();
  camera = null;
  camBusy = camOn = false;
  camFailure = '';
  torchOff();
  wake?.release().catch(() => {});
  wake = null;
  pen = false;
  cursor = null;
  points = [];
  lastDot = null;
  localPointer = null;
  match = null;
  code = '';
  countUntil = 0;
  labInk = true;
  signalAt = 0;
}
function home() {
  dismiss();
  shutdown();
  if (location.hash)
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch {}
  render('home', $('#homeView').innerHTML);
}
function exitGame() {
  if (view === 'home') return;
  if (match || view === 'guest')
    show(
      `<h2>${match ? 'End this game?' : 'Leave the room?'}</h2><p>${match ? (settings.single ? 'This clears the scores.' : 'This clears the scores and disconnects the other phones.') : 'You can rejoin with the same room code.'}</p><br><div class="row">${button('dismiss', 'Stay')}${button('home', match ? 'End game' : 'Leave', 'accent')}</div>`,
    );
  else home();
}
const defaults = ['Lynx', 'Otters', 'Foxes', 'Owls', 'Bears', 'Hares', 'Wolves', 'Seals'];
function addTeam(name, size = 2) {
  const n = $('#teams').children.length;
  if (n >= 8) return;
  const row = document.createElement('div');
  row.className = 'teamRow';
  row.innerHTML = `<input maxlength="20" required aria-label="Team name" value="${esc(name || defaults[n])}" placeholder="Team name">
 <select aria-label="Team size">${Array.from({ length: 11 }, (_, i) => `<option value="${i + 2}" ${i + 2 === size ? 'selected' : ''}>${i + 2} players</option>`).join('')}</select>
 ${button('remove', '×', 'plain', 'aria-label="Remove team"')}`;
  $('#teams').append(row);
  teamButtons();
}
function teamButtons() {
  const n = $('#teams').children.length;
  document.querySelectorAll('.teamRow button').forEach((el) => (el.hidden = n <= 2));
  visible('[data-go="add"]', n < 8);
}
function setup() {
  render(
    'setup',
    page(`<h2>Set up your game</h2>
 <label for="devices">How are you playing?</label>
 <select id="devices">
 <option value="one">One phone · Hand or marker</option>
 <option value="tv">One phone + TV · Hand or marker</option>
 <option value="paired">Paired phones · All trackers</option>
 </select>
 <p class="small" id="deviceHint" role="status"></p><hr>
 <h3>Teams</h3>
 <div id="teams" class="stack"></div>${b('add', '+ Add team')}
 <hr><div class="row settings"><div><label for="duration">Turn time</label><select id="duration">${[30, 45, 60, 90, 120].map((s) => `<option value="${s}">${s} seconds</option>`).join('')}</select></div>
 <div><label for="language">Word deck</label><select id="language"><option value="en">English</option><option value="fi">Suomi</option></select></div></div>
 ${b('cards', 'Print shuffled word cards')}
 <p class="small" style="margin:15px 0 23px">Everyone draws in turn. The drawer must keep the sketch out of sight.</p>
 ${primary('create', 'Create room')}${b('home', 'Back')}`),
  );
  for (const team of settings?.teams || [{ name: 'Lynx' }, { name: 'Otters' }])
    addTeam(team.name, team.size);
  $('#duration').value = settings?.seconds || 60;
  $('#language').value = settings?.language || 'en';
  const devices = $('#devices');
  devices.value = settings?.devices || 'one';
  devices.onchange = () => {
    const paired = devices.value === 'paired',
      tv = devices.value === 'tv';
    put(
      '#deviceHint',
      paired
        ? 'Keep the word on this phone. Mirror only the guessing phone to a TV.'
        : tv
          ? 'Print cards before mirroring or have an opponent whisper each word. Mirror this screen to the TV.'
          : 'Peek privately, then face the rear camera. If you mirror your screen, choose One phone + TV.',
    );
    visible('[data-go="cards"]', tv);
    put('[data-go="create"]', paired ? 'Create room' : 'Continue to practice');
  };
  devices.onchange();
}
function create() {
  const teams = Array.from(document.querySelectorAll('.teamRow'), (el) => ({
    name: el.querySelector('input').value.trim(),
    size: +el.querySelector('select').value,
  }));
  if (teams.some((t) => !t.name) || new Set(teams.map((t) => t.name.toLowerCase())).size !== teams.length)
    return notify('Give each team a different name.');
  clearCards();
  const devices = $('#devices').value;
  settings = {
    teams,
    seconds: +$('#duration').value,
    language: $('#language').value,
    devices,
    single: devices !== 'paired',
    tv: devices === 'tv',
  };
  match = new Match({ ...settings, words: FLASH_WORDS[settings.language] });
  keepAwake();
  if (settings.single) return singleScreen();
  startNetwork(newCode(), true);
  pair();
}
function join() {
  render(
    'join',
    page(
      `${kicker('Guessing phone')}<h2>Join a game</h2><p>Enter the six characters on the drawing phone.</p>
 <form id="enter" class="stack"><input id="code" maxlength="6" autocorrect="off" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Room code" placeholder="ABC123" required><button class="primary">Join game</button></form>
 <p class="small">Use the same Wi-Fi for the best connection. The camera stays off until you enable it.</p>${b('home', 'Back')}`,
      'narrow',
    ),
  );
  $('#enter').onsubmit = (e) => {
    e.preventDefault();
    joinCode($('#code').value.trim().toUpperCase());
  };
}
function joinCode(value) {
  if (!/^[A-Z0-9]{6}$/.test(value)) return notify('Enter a six-character room code.');
  startNetwork(value, false);
  keepAwake();
  guest();
}
function roomURL() {
  return location.href.split('#')[0] + '#join=' + code;
}
function pairContent() {
  return `<div class="pair"><div class="qr"></div><div class="info"><span class="small">Room code</span><strong class="code">${code}</strong>${b('copy', 'Copy link')}</div></div>`;
}
function drawQR() {
  const qr = qrcode(0, 'M');
  qr.addData(roomURL());
  qr.make();
  const c = document.createElement('canvas'),
    s = qr.getModuleCount(),
    ctx = c.getContext('2d');
  c.width = c.height = (s + 8) * 8;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#101126';
  for (let j = 0; j < s; j++)
    for (let i = 0; i < s; i++) if (qr.isDark(j, i)) ctx.fillRect((4 + i) * 8, (4 + j) * 8, 8, 8);
  c.setAttribute('aria-label', 'Scan on a second phone to join');
  c.setAttribute('role', 'img');
  const box = dialog.open ? $('#sheet .qr') : $('#root .qr');
  box?.replaceChildren(c);
}
function room() {
  show(
    `<h2>Invite teammates</h2>${pairContent()}<p class="small">Scan this code or open the link on another phone. Share it only with your group. A room stays open while the drawing phone keeps this page open.</p><br>${primary('dismiss', 'Done')}`,
  );
  drawQR();
}
function pair() {
  render(
    'pair',
    page(
      `${kicker('Connect the phones')}<h2>Bring in your team</h2>
 <p>Scan with a teammate’s phone, or choose <strong>Join game</strong> and enter the code. Choose a tracker and tap <strong>Enable camera</strong>.</p>
 ${pairContent()}${statusHTML}<hr><p class="small">Keep this screen private. If using a TV, mirror the guessing phone and have the drawer face away from the TV.</p>
 <div class="stack">${primary('prepare', 'Continue to practice')}</div>${b('manual', 'Play without pairing')}`,
      'narrow',
    ),
  );
  drawQR();
  refreshStatus();
}
function manual() {
  show(`<h2>Play without pairing</h2><p>On the second phone, choose <strong>Try the trackers</strong> and enable the camera. Select a tracker. Ink follows the hand, light or marker automatically. The guesser can pause the trail and clear after each word.</p><br>
 <p>Keep this screen private. The guessing phone shows the drawing.</p><br>${primary('offline', 'Continue unpaired')}${b('dismiss', 'Keep pairing')}`);
}

function startNetwork(value, host) {
  code = value;
  message = host ? 'Opening room…' : 'Connecting…';
  network = new FlashLink(code, host, {
    status(s) {
      message = s;
      refreshStatus();
    },
    open(id) {
      peers.add(id);
      if (host) {
        broadcast(id);
        network.send({ t: 'snapshot', data: points }, id);
      } else if (camOn) announceCamera();
      refreshStatus();
    },
    close(id) {
      peers.delete(id);
      if (host) setCamera(id, false);
      else {
        remote = {};
        moveCursor(null);
        guestInfo();
      }
      refreshStatus();
    },
    message(id, pkt) {
      if (host) {
        if (pkt.t === 'camera') setCamera(id, pkt.on === true, pkt.mode);
        if (id === lead && pkt.t === 'point' && (pkt.p === null || validPoint(pkt.p))) track(pkt.p);
      } else receive(pkt);
    },
  });
}
const trackers = {
  light: {
    label: 'Flashlight',
    ready: 'Light in view',
    cue: 'Aim the flashlight at the camera.',
    tip: 'Tap the actual light to lock on. Keep the beam below eye level.',
  },
  hand: {
    label: 'Hand',
    ready: 'Finger in view',
    cue: 'Show your hand with one finger up.',
    tip: 'Keep your whole hand in view. Point to draw and curl your index finger to lift.',
  },
  marker: {
    label: 'Marker',
    ready: 'Marker in view',
    cue: 'Show the marker to the camera.',
    tip: 'Try a dark pen cap against a light wall or a white object against a dark background.',
  },
};
const leadMode = () => cameras.get(lead) || 'light';
function announceCamera() {
  network?.send({ t: 'camera', on: true, mode: camera.mode });
}
function setCamera(id, on, mode) {
  const oldMode = leadMode(),
    old = lead;
  if (on) cameras.set(id, mode === 'hand' || mode === 'marker' ? mode : 'light');
  else cameras.delete(id);
  lead = cameras.keys().next().value || '';
  if (lead && leadMode() !== 'light' && (torch || torchPending)) torchOff();
  if (old !== lead || oldMode !== leadMode()) {
    releasePen();
    track(null);
    notify(lead ? trackers[leadMode()].label + ' connected' : 'Camera disconnected');
  }
  refreshStatus();
  broadcast();
}
function roundText() {
  return match.tiebreak
    ? `Tiebreak ${match.round - match.rounds}`
    : `Round ${match.round} of ${match.rounds}`;
}
function snapshot() {
  const m = match,
    phase = countUntil ? 'count' : m.phase;
  return {
    t: 'state',
    phase,
    team: m.team.name,
    points: m.points,
    duration: m.duration,
    left: countUntil ? Math.max(0, countUntil - Date.now()) : m.remaining(),
    round: roundText(),
    drawer: m.drawer,
    answer: phase === 'result' ? m.word : '',
    winner: m.winner?.name || '',
    camera: !!lead,
    pen,
  };
}
function broadcast(id) {
  if (!match || !network) return;
  const s = snapshot();
  for (const key of peers) if (!id || key === id) network.send({ ...s, lead: lead === key }, key);
  signalAt = Date.now();
}
function receive(pkt) {
  switch (pkt.t) {
    case 'state':
      if (!['ready', 'playing', 'count', 'result', 'finished'].includes(pkt.phase)) return;
      if (camOn && pkt.phase === 'ready' && remote.phase !== 'ready') {
        camera.reset();
        cameraGap();
      }
      remote = { ...pkt, at: Date.now() };
      guestInfo();
      break;
    case 'snapshot':
      if (Array.isArray(pkt.data)) {
        clearBoard(false);
        for (const p of pkt.data.slice(-5000)) if (validPoint(p)) paint(p, !!p.start, false);
      }
      break;
    case 'clear':
      clearBoard(false);
      if (!camOn) moveCursor(null);
      break;
    case 'stroke':
      if (validPoint(pkt.p)) {
        paint(pkt.p, !!pkt.p.start, false);
        if (!camOn) moveCursor(pkt.p);
      }
      break;
    case 'pointer':
      if (!camOn || !remote.lead) moveCursor(validPoint(pkt.p) ? pkt.p : null);
      break;
  }
}
function refreshStatus() {
  if (view === 'pair') {
    put(
      '#status',
      lead
        ? 'Camera ready. Try a practice stroke.'
        : peers.size
          ? `${peers.size} joined. Enable a camera on the guessing phone.`
          : message,
    );
    put(
      '[data-go="prepare"]',
      lead ? 'Continue to practice' : peers.size ? 'Continue with viewers' : 'Continue to practice',
    );
  } else if (view === 'guest') guestInfo();
  else if (view === 'host') hostStatus();
}
const board = `<div id="board"><canvas width="760" height="760" aria-label="Drawing area"></canvas><div id="aim" hidden></div><div id="cursor" hidden></div><div id="count" hidden></div></div>`;
const hud = `<div class="hud"><strong id="teamName"></strong><strong id="time">1:00</strong><strong id="score">0 pts</strong></div><div class="bar"><div></div></div>`;
const validPoint = (p) =>
  p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
function renderDot(p) {
  const canvas = $('#board canvas');
  if (!canvas) return;
  const c = canvas.getContext('2d'),
    n = canvas.width;
  const a = lastDot && !p.start ? lastDot : p;
  c.lineCap = c.lineJoin = 'round';
  for (const [color, width, glow] of [
    ['#39ffce', 8, 16],
    ['#cefff8', 3, 2],
  ]) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.shadowColor = '#12ffd0';
    c.shadowBlur = glow;
    c.beginPath();
    c.moveTo(a.x * n, a.y * n);
    c.lineTo(p.x * n + 0.001, p.y * n);
    c.stroke();
  }
  lastDot = p;
}
function paint(p, start = false, share = true) {
  const d = { x: +p.x.toFixed(5), y: +p.y.toFixed(5), start: start || !lastDot };
  points.push(d);
  if (points.length > 5000) points.shift();
  if (view === 'host' && match.phase === 'playing') lastDot = d;
  else renderDot(d);
  if (share && match) network?.send({ t: 'stroke', p: d });
}
function moveCursor(p) {
  cursor = p;
  const e = $('#cursor');
  if (!e) return;
  e.hidden = !p || (view === 'host' && match.phase === 'playing');
  if (p) {
    e.style.left = p.x * 100 + '%';
    e.style.top = p.y * 100 + '%';
  }
}
function clearBoard(share = true) {
  points = [];
  lastDot = null;
  $('#board canvas')?.getContext('2d').clearRect(0, 0, 760, 760);
  if (share && match) network?.send({ t: 'clear' });
}
function releasePen() {
  if (!pen && localPointer === null) return;
  pen = false;
  lastDot = null;
  localPointer = null;
  const pad = $('#pad');
  if (pad) {
    pad.classList.remove('held');
    pad.setAttribute('aria-pressed', 'false');
  }
  if (match) broadcast();
}
function track(p) {
  const gap = Date.now() - lastSeen;
  lastSeen = Date.now();
  if (localPointer !== null) return;
  if (!p || gap > 250) {
    if (pen) notify('Tracking lost. Press again to draw.');
    lastDot = null;
    releasePen();
  }
  if (view !== 'host' || countUntil) return;
  moveCursor(p);
  if (p && pen) paint(p);
  if (!pen) network?.send({ t: 'pointer', p });
  hostStatus();
}
function pointerPos(ev) {
  const r = $('#board').getBoundingClientRect(),
    unit = (v) => Math.max(0, Math.min(1, v));
  return { x: unit((ev.clientX - r.left) / r.width), y: unit((ev.clientY - r.top) / r.height) };
}
function touchBoard() {
  const surface = $('#board canvas');
  surface.onpointerdown = (e) => {
    if (countUntil || pen || localPointer !== null || e.button !== 0) return;
    surface.setPointerCapture(e.pointerId);
    localPointer = e.pointerId;
    moveCursor(null);
    paint(pointerPos(e), true);
  };
  surface.onpointermove = (e) => {
    if (localPointer === e.pointerId) paint(pointerPos(e));
  };
  surface.onlostpointercapture =
    surface.onpointercancel =
    surface.onpointerup =
      (e) => {
        if (e.pointerId === localPointer) {
          localPointer = null;
          lastDot = null;
        }
      };
}
function bindPad() {
  const pad = $('#pad');
  function down() {
    if (!lead || countUntil || pen || localPointer !== null) return;
    if (!cursor || Date.now() - lastSeen > 350) return notify(trackers[leadMode()].cue);
    pen = true;
    pad.classList.add('held');
    pad.setAttribute('aria-pressed', 'true');
    paint(cursor, true);
    broadcast();
  }
  pad.onpointerdown = (e) => {
    if (e.button === 0) {
      pad.setPointerCapture(e.pointerId);
      down();
    }
  };
  pad.onpointerup = pad.onlostpointercapture = pad.onpointercancel = releasePen;
  pad.onkeydown = (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      down();
    }
  };
  pad.onkeyup = pad.onblur = releasePen;
  pad.oncontextmenu = (e) => e.preventDefault();
}
function updateClock(ms, dur) {
  const left = Math.max(0, Math.ceil(ms / 1000)),
    time = $('#time');
  if (!time) return;
  put('#time', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
  time.classList.toggle('pink', left <= 10);
  $('.bar div').style.width = `${Math.max(0, Math.min(100, ms / (dur * 10)))}%`;
}
function updateHUD(team, pts, ms, dur) {
  put('#teamName', team);
  put('#score', `${pts} pt${pts === 1 ? '' : 's'}`);
  updateClock(ms, dur);
}
function hostStatus() {
  if (view !== 'host') return;
  const inView = !!cursor && Date.now() - lastSeen < 350;
  const mode = leadMode(),
    tracker = trackers[mode];
  const playing = match.phase === 'playing';
  const msg = lead
    ? inView
      ? tracker.ready + (pen ? ' · Drawing' : ' · Hold to draw')
      : tracker.cue
    : !network
      ? 'The other phone controls the pen.'
      : peers.size
        ? playing
          ? 'Draw by touch below. Only guessers see the ink.'
          : 'Enable a camera or try the touch pad.'
        : 'Tap the room code to pair a guessing phone.';
  put('#status', msg);
  $('#status')?.classList.toggle('mint', !!lead && inView);
  visible('#pad', !!lead);
  visible('#torch', mode === 'light');
  visible('#board', !playing || (!lead && !!network));
  if ($('#pad')) $('#pad').disabled = !!countUntil;
  put('#torch', torchPending ? 'Starting light…' : torch ? 'Turn off flashlight' : 'Turn on flashlight');
}
function hostScreen() {
  const playing = match.phase === 'playing';
  render(
    'host',
    page(
      `${hud}<div class="center prompt">${kicker(playing ? 'Your secret word' : `${roundText()} · Drawer ${match.drawer}`)}
 <h2 id="prompt">${playing ? esc(match.word) : 'Practice a stroke'}</h2></div>
 ${playing ? '<p class="small center">Face away from the TV. Only guessers see your drawing.</p>' : ''}
 ${board}${statusHTML}
 <div class="controls">
 ${button('pen', '<i data-icon="pen"></i>Hold to draw', 'primary', 'id="pad" aria-pressed="false"')}
 <div class="row">${button('clear', 'Clear')}${playing ? button('skip', `Skip (${match.skips})`, '', 'id="skip"') : ''}
 ${playing ? button('correct', 'Got it! +1', 'accent') : button('start', `Start ${match.duration}s`, 'accent')}</div></div>
 ${button('torch', 'Turn on flashlight', 'textbtn', 'id="torch"')}`,
      playing ? 'play blind' : 'play',
    ),
  );
  $('#prompt').classList.toggle('long', match.word.length > 10);
  updateHUD(match.team.name, match.points, match.remaining(), match.duration);
  touchBoard();
  bindPad();
  hostStatus();
  moveCursor(cursor);
  broadcast();
}
function startTurn() {
  if (countUntil || match.phase !== 'ready') return;
  keepAwake();
  releasePen();
  clearBoard();
  countUntil = Date.now() + 3000;
  visible('#count', true);
  put('#count', '3');
  $('.controls').inert = true;
  broadcast();
}
function score(correct) {
  if (match.phase !== 'playing') return;
  if (!match.guess(correct)) {
    if (match.phase === 'result') finishTurn();
    return;
  }
  releasePen();
  clearBoard();
  put('#prompt', match.word);
  $('#prompt').classList.toggle('long', match.word.length > 10);
  updateHUD(match.team.name, match.points, match.remaining(), match.duration);
  put('#skip', `Skip (${match.skips})`);
  $('#skip').disabled = !match.skips;
  broadcast();
  notify(correct ? '+1 point' : 'Skipped');
}
function finishTurn() {
  releasePen();
  torchOff();
  dismiss();
  cursor = null;
  const m = match;
  render(
    'result',
    page(
      `${kicker(`${roundText()} · ${esc(m.team.name)}`)}
 <h2>Time’s up! <span class="mint">+${m.points}</span></h2>
 ${board}${
   settings.tv
     ? ''
     : `<p class="center">Last word &nbsp;<strong>${esc(m.word)}</strong></p>
 <div class="history">${m.history.map((a) => `<span class="${a.correct ? 'mint' : 'yellow'}">${esc(a.word)} ${a.correct ? '+1' : 'skip'}</span>`).join('')}</div>`
 }${scores()}
 ${primary('next', 'Continue')}<p class="small center">${settings.single ? 'Pass the phone to the next team.' : 'Switch off any manually enabled flashlight.'}</p>`,
      'narrow',
    ),
  );
  lastDot = null;
  for (const p of points) renderDot(p);
  broadcast();
}
function scores() {
  return `<div class="scores">${[...match.teams]
    .sort((a, b) => b.score - a.score)
    .map(
      (t) =>
        `<div class="row"><strong>${esc(t.name)}</strong><strong class="yellow">${t.score} ${t.score === 1 ? 'pt' : 'pts'}</strong></div>`,
    )
    .join('')}</div>`;
}
function next() {
  match.next();
  clearBoard();
  broadcast();
  if (match.phase === 'finished') {
    render(
      'winner',
      page(
        `${kicker('Final scores')}<h2><span class="mint">${esc(match.winner.name)}</span> wins!</h2>${scores()}${primary('again', 'Play again')}${b('home', 'Back to menu')}`,
        'narrow',
      ),
    );
  } else if (settings.single) singleScreen();
  else hostScreen();
}

function guest(lab = false) {
  render(
    lab ? 'lab' : 'guest',
    page(
      `${lab ? kicker('Camera practice') : hud}
 <h3 id="cue" class="center">${lab ? 'Try a circle in the air' : 'Joining room…'}</h3>
 <div class="modes" role="group" aria-label="Tracking method">${Object.entries(trackers)
   .map(([id, t]) => button('tracker', t.label, '', `data-mode="${id}" aria-pressed="false"`))
   .join('')}</div>
 ${board}${statusHTML}
 <div class="controls">
 ${button('cam', '<i data-icon="camera"></i>Enable camera', 'primary', 'id="camBtn"')}
 <div class="row" id="tools" hidden>${button('feed', 'Hide video')}${button('reset', 'Auto')}</div>
 ${lab ? `<div class="row">${button('pause', 'Pause ink')}${button('clear', 'Clear')}</div>` : ''}</div>
 <p class="small center" id="tip"></p>
 ${lab ? b('home', 'Back to menu') : button('standalone', 'Use unpaired tracker', 'secondary wide') + b('exit', 'Leave room')}`,
      'play',
    ),
  );
  camera = new FlashCamera({
    point(p) {
      if (!camOn || camera.loading || dialog.open || document.hidden) return;
      lastSeen = Date.now();
      if (lab) {
        moveCursor(p);
        if (p && labInk) paint(p);
        else lastDot = null;
      } else if (remote.lead && ['ready', 'playing'].includes(remote.phase)) {
        moveCursor(p);
        network?.send({ t: 'point', p });
      }
      cameraStatus();
    },
    error(reason) {
      camFailure = reason;
      stopCamera();
      guestInfo();
    },
  });
  $('#board').prepend(camera.video);
  if (lab) touchBoard();
  guestInfo();
}
function showFeed() {
  $('#board')?.classList.remove('hideVideo');
  put('[data-go="feed"]', 'Hide video');
}
function tapToLock(e) {
  if (!camOn || camera.mode === 'hand' || camera.loading || $('#board').classList.contains('hideVideo'))
    return;
  if (view === 'guest' && (!remote.lead || !['ready', 'playing'].includes(remote.phase))) return;
  const p = pointerPos(e);
  camera.lock(p.x, p.y);
  cameraGap();
}
async function switchTracker(mode) {
  const source = camera;
  if (!source || camBusy || mode === (source.loading || source.mode)) return;
  camFailure = '';
  cameraGap();
  showFeed();
  const loading = source.setMode(mode);
  guestInfo();
  try {
    if (!(await loading) || camera !== source) return;
    if (camOn) announceCamera();
  } catch (error) {
    if (camera !== source) return;
    camFailure =
      error.name === 'WebGLUnavailable'
        ? 'Hand needs WebGL. Use Marker or Flashlight on this browser.'
        : 'Hand tracking could not load. Check your connection and try again.';
    notify('Couldn’t load Hand. Kept ' + trackers[source.mode].label + '.');
  }
  guestInfo();
}
function cameraGap() {
  lastDot = null;
  moveCursor(null);
  if (remote.lead) network?.send({ t: 'point', p: null });
}
function cameraStatus() {
  if (!camOn) return;
  if (view === 'guest' && ['result', 'count'].includes(remote.phase)) {
    visible('#aim', false);
    put(
      '#status',
      remote.phase === 'result' ? 'Pass the phone to the next team.' : 'Keep the camera steady.',
    );
    return;
  }
  const ok = !!cursor && Date.now() - lastSeen < 350;
  const { mode, tracker, loading } = camera;
  const watching = view === 'guest' && !remote.lead;
  const ready = trackers[mode].ready;
  $('#board').classList.toggle('picking', mode === 'marker' && !tracker.selected);
  visible('#aim', !watching && !ok && !loading && mode === 'light' && !tracker.manual);
  let status = trackers[mode].cue;
  if (mode === 'marker' && !tracker.selected)
    status = tracker.invalid ? 'No clear outline. Try a plainer background and tap again.' : 'Tap a small object in the video.';
  if (mode === 'light')
    status = tracker.manual
      ? 'Light lost. Tap it again or choose Auto.'
      : 'Show a light or tap it to lock on.';
  if (ok)
    status =
      ready +
      (view === 'lab' ? (labInk ? ' · Drawing' : ' · Ink paused') : remote.pen ? ' · Drawing' : '');
  if (loading) status = 'Loading hand tracking…';
  if (watching) status = remote.phase ? 'Watching the shared sketch.' : message;
  put('#status', status);
  $('#status')?.classList.toggle('mint', ok && !loading && !watching);
}
function guestInfo() {
  if (!['guest', 'lab'].includes(view)) return;
  const lab = view === 'lab',
    s = remote;
  if (!lab) {
    const cue = {
      ready: `Practice · Drawer ${s.drawer}`,
      count: 'Get ready!',
      playing: 'Guess out loud!',
      result: `Time’s up! It was ${s.answer}`,
      finished: `${s.winner} wins!`,
    };
    put('#cue', cue[s.phase] || 'Waiting for the drawing phone');
    if (s.phase) {
      updateHUD(s.team, s.points, s.phase === 'count' ? s.duration * 1000 : s.left, s.duration);
      if (s.phase === 'finished' && (camOn || camBusy)) stopCamera();
    }
    if (s.phase === 'result' || s.phase === 'finished') moveCursor(null);
    visible('#count', s.phase === 'count');
    if (s.phase === 'count') put('#count', Math.max(1, Math.ceil(s.left / 1000)));
    visible('#camBtn', !!s.phase && s.phase !== 'finished' && (camOn || camBusy || !s.camera));
    visible('[data-go="standalone"]', !s.phase);
    visible('.hud', !!s.phase);
    visible('.bar', !!s.phase);
    visible('#board', !!s.phase || camOn);
    $('.play').classList.toggle('waiting', !s.phase && !camOn);
  }
  const mode = camera.loading || camera.mode;
  const selectable = lab || (s.phase && s.phase !== 'finished' && (!s.camera || s.lead));
  visible('.modes', !!selectable);
  for (const el of document.querySelectorAll('[data-mode]')) {
    el.setAttribute('aria-pressed', String(mode === el.dataset.mode));
    el.disabled = camBusy;
  }
  const btn = $('#camBtn');
  btn.disabled = camBusy || (!!camera.loading && !camOn);
  btn.classList.toggle('primary', !camOn);
  put('#camBtn', camBusy ? 'Opening camera…' : camOn ? 'Stop camera' : 'Enable camera');
  visible('#tools', camOn && !camera.loading);
  visible('[data-go="reset"]', mode !== 'hand');
  put('[data-go="reset"]', mode === 'light' ? 'Auto' : 'Pick marker');
  $('#board').classList.toggle('filming', camOn);
  if (!camOn) {
    visible('#aim', false);
    const status = camera.loading
      ? 'Loading hand tracking…'
      : camFailure ||
        (selectable
          ? 'Enable the camera to start tracking.'
          : s.phase === 'finished'
            ? 'Match complete'
            : s.camera
              ? 'Watching the shared sketch.'
              : message);
    put('#status', status);
    $('#status')?.classList.remove('mint');
  } else cameraStatus();
  put(
    '#tip',
    selectable
      ? ((camOn && camFailure) || trackers[mode].tip) +
          (lab ? '' : ' Mirror only this screen for the team.')
      : !s.phase
        ? 'Check the room code and Wi-Fi, or use the unpaired tracker.'
        : s.phase === 'finished'
          ? 'Wait for a rematch or leave the room.'
          : 'Watch here and shout your guesses.',
  );
}
async function toggleCamera() {
  if (camOn) {
    stopCamera();
    guestInfo();
    return;
  }
  if (camBusy || camera.loading) return;
  const source = camera;
  camFailure = '';
  releasePen();
  cameraGap();
  camBusy = true;
  guestInfo();
  keepAwake();
  const ok = await source.start();
  if (!ok || source !== camera) return;
  camOn = true;
  camBusy = false;
  $('#board canvas').onpointerdown = tapToLock;
  announceCamera();
  guestInfo();
}
function stopCamera() {
  if (camOn) network?.send({ t: 'camera', on: false });
  camera?.stop();
  camOn = camBusy = false;
  cameraGap();
  showFeed();
  if (view === 'lab') touchBoard();
}
function torchOff() {
  torchEpoch++;
  torchPending = false;
  torch?.getTracks().forEach((t) => t.stop());
  torch = null;
  if (view === 'host') hostStatus();
}
async function light() {
  if (torch) return torchOff();
  if (torchPending) return;
  const token = ++torchEpoch;
  torchPending = true;
  hostStatus();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { exact: 'environment' } },
      audio: false,
    });
    const track = stream.getVideoTracks()[0],
      val = track.getCapabilities?.().torch;
    if (token !== torchEpoch || !(val === true || val?.includes?.(true))) throw Error();
    await track.applyConstraints({ advanced: [{ torch: true }] });
    if (token !== torchEpoch || track.getSettings?.().torch === false) throw Error();
    torch = stream;
    track.onended = () => {
      if (torch === stream) torchOff();
    };
  } catch {
    stream?.getTracks().forEach((t) => t.stop());
    if (token === torchEpoch)
      show(
        `<h2>Use your flashlight</h2><p>Automatic control isn’t available here. Turn on the flashlight from your phone’s quick settings, then return to the game. Keep the beam aimed at the camera, below eye level.</p><br>${primary('dismiss', 'Continue')}`,
      );
  } finally {
    if (token === torchEpoch) {
      torchPending = false;
      hostStatus();
    }
  }
}
function tick() {
  const now = Date.now();
  if (view === 'single') return singleTick(now);
  if (match) {
    if (countUntil) {
      if (now >= countUntil) {
        const go = countUntil;
        countUntil = 0;
        clearBoard();
        match.start(go);
        hostScreen();
      } else put('#count', Math.ceil((countUntil - now) / 1000));
    }
    if (match.tick(now)) finishTurn();
    if (match.phase === 'playing') updateClock(match.remaining(now), match.duration);
    if (cursor && now - lastSeen > 350 && view === 'host') track(null);
    if (peers.size && now - signalAt >= 650) broadcast();
  } else if (view === 'guest' || view === 'lab') {
    if (remote.phase === 'playing') updateClock(remote.left - (now - remote.at), remote.duration);
    if (camOn && cursor && now - lastSeen > 350) cameraGap();
    if (camOn) cameraStatus();
  }
}
const actions = {
  home,
  exit: exitGame,
  dismiss,
  setup,
  join,
  create,
  cards: () => printCards($('#language').value),
  tracker: (el) => switchTracker(el.dataset.mode),
  room,
  manual,
  help,
  add: () => addTeam(),
  remove: (el) => {
    el.closest('.teamRow').remove();
    teamButtons();
  },
  prepare: hostScreen,
  offline: () => {
    dismiss();
    network?.destroy();
    network = null;
    code = '';
    peers.clear();
    cameras.clear();
    lead = '';
    hostScreen();
  },
  standalone: () => {
    home();
    guest(true);
  },
  lab: () => guest(true),
  cam: toggleCamera,
  torch: light,
  start: startTurn,
  skip: () => score(false),
  correct: () => score(true),
  next,
  again: () => {
    match = new Match({ ...settings, words: FLASH_WORDS[settings.language] });
    clearBoard();
    if (settings.single) singleScreen();
    else hostScreen();
  },
  clear: () => {
    releasePen();
    clearBoard();
  },
  reset: () => {
    camera.reset();
    if (camera.mode === 'marker') showFeed();
    cameraGap();
  },
  feed: (el) => {
    if (camera.mode === 'marker' && !camera.tracker.selected)
      return notify('Tap a small object first.');
    const hide = $('#board').classList.toggle('hideVideo');
    el.textContent = hide ? 'Show video' : 'Hide video';
  },
  pause: (el) => {
    labInk = !labInk;
    lastDot = null;
    el.textContent = labInk ? 'Pause ink' : 'Resume ink';
    cameraStatus();
  },
  copy: async (el) => {
    try {
      await navigator.clipboard.writeText(roomURL());
      el.textContent = 'Copied!';
    } catch {
      el.textContent = 'Use the room code';
    }
  },
};
document.addEventListener('click', (e) => {
  const target = e.target.closest('button[data-go]');
  if (target && !target.disabled) actions[target.dataset.go]?.(target);
});
dialog.addEventListener('close', () => modal.replaceChildren());
window.addEventListener('blur', releasePen);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releasePen();
    if (camOn) cameraGap();
  } else {
    tick();
    if (network || match || camOn) keepAwake();
  }
});
window.addEventListener('pagehide', shutdown);
window.addEventListener('pageshow', (e) => {
  if (e.persisted) home();
});
setInterval(tick, 80);
const invite = /^#join=([A-Z0-9]{6})$/.exec(location.hash);
if (invite) joinCode(invite[1]);
else home();
