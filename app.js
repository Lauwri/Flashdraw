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
  show(`<h2>How to play</h2><ol>
 <li>Make teams of two or more. Choose <strong>New game</strong> on the drawing phone.</li>
 <li>Scan the QR code with a teammate’s phone, or choose <strong>Join game</strong> and type the code. Enable its camera. Other phones can watch.</li>
 <li>Turn on the drawer’s flashlight. Face the screen toward yourself. Aim the light below eye level at the camera from about two metres away.</li>
 <li>Keep the camera still. Draw a practice loop, then start. <strong>Hold to draw</strong> and release to move. No talking, letters or numbers from the drawer.</li>
 <li>Call out guesses. The drawer taps <strong>Got it!</strong> for a point or <strong>Skip</strong> for a new word. Two skips per turn. Clear retries the same word.</li>
 <li>Pass the phones after each turn. The highest score wins after equal turns. Ties get 20 seconds each.</li></ol>
 <p class="small">No connection? Play without pairing and open Try the light tracker on the second phone. That phone controls the pen and clears between words.</p><br>${primary('dismiss', 'Got it')}`);
}
let view = 'home',
  match = null,
  settings,
  code = '',
  network,
  peers = new Set(),
  cameras = new Set(),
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
  lead = '';
  message = '';
  remote = {};
  camera?.stop();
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
      `<h2>${match ? 'End this game?' : 'Leave the room?'}</h2><p>${match ? 'This clears the scores and disconnects the other phones.' : 'You can rejoin with the same room code.'}</p><br><div class="row">${button('dismiss', 'Stay')}${button('home', match ? 'End game' : 'Leave', 'accent')}</div>`,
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
    page(`${kicker('Drawing phone')}<h2>Set up your game</h2><p>Enter your teams and how many people are on each.</p>
 <div id="teams" class="stack"></div>${b('add', '+ Add team')}
 <hr><div class="row settings"><div><label for="duration">Turn time</label><select id="duration">${[30, 45, 60, 90, 120].map((s) => `<option value="${s}">${s} seconds</option>`).join('')}</select></div>
 <div><label for="language">Word deck</label><select id="language"><option value="en">English</option><option value="fi">Suomi</option></select></div></div>
 <p class="small" style="margin:15px 0 23px">Everyone draws in turn. Smaller teams repeat players so every team gets the same time.</p>
 ${primary('create', 'Create room')}${b('home', 'Back')}`),
  );
  for (const team of settings?.teams || [{ name: 'Lynx' }, { name: 'Otters' }])
    addTeam(team.name, team.size);
  $('#duration').value = settings?.seconds || 60;
  $('#language').value = settings?.language || 'en';
}
function create() {
  const teams = Array.from(document.querySelectorAll('.teamRow'), (el) => ({
    name: el.querySelector('input').value.trim(),
    size: +el.querySelector('select').value,
  }));
  if (teams.some((t) => !t.name) || new Set(teams.map((t) => t.name.toLowerCase())).size !== teams.length)
    return notify('Give each team a different name.');
  settings = { teams, seconds: +$('#duration').value, language: $('#language').value };
  match = new Match({ ...settings, words: FLASH_WORDS[settings.language] });
  startNetwork(newCode(), true);
  keepAwake();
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
 <p>Scan with a teammate’s phone, or choose <strong>Join game</strong> and enter the code. Then tap <strong>Enable camera</strong>.</p>
 ${pairContent()}${statusHTML}<hr><p class="small">Pairing uses PeerJS. Camera video stays on the filming phone. Only the drawer sees the secret word.</p>
 <div class="stack">${primary('prepare', 'Continue to practice')}</div>${b('manual', 'Play without pairing')}`,
      'narrow',
    ),
  );
  drawQR();
  refreshStatus();
}
function manual() {
  show(`<h2>Play without pairing</h2><p>On the second phone, choose <strong>Try the light tracker</strong> and enable the camera. It draws whenever the light is visible. The guesser can pause the trail and clear after each word.</p><br>
 <p>Or draw with your finger directly on the preview. Keep the secret word hidden.</p><br>${primary('offline', 'Continue unpaired')}${b('dismiss', 'Keep pairing')}`);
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
      } else if (camOn) network.send({ t: 'camera', on: true });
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
        if (pkt.t === 'camera') setCamera(id, pkt.on === true);
        if (id === lead && pkt.t === 'point' && (pkt.p === null || validPoint(pkt.p))) track(pkt.p);
      } else receive(pkt);
    },
  });
}
function setCamera(id, on) {
  if (on) cameras.add(id);
  else cameras.delete(id);
  const old = lead;
  lead = cameras.values().next().value || '';
  if (old !== lead) {
    releasePen();
    track(null);
    notify(lead ? 'Camera connected' : 'Camera disconnected');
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
  renderDot(d);
  if (share && match) network?.send({ t: 'stroke', p: d });
}
function moveCursor(p) {
  cursor = p;
  const e = $('#cursor');
  if (!e) return;
  e.hidden = !p;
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
    if (pen) notify('Light lost. Press again to draw.');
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
    if (!cursor || Date.now() - lastSeen > 350) return notify('Centre the light in the camera.');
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
  const hasLight = !!cursor && Date.now() - lastSeen < 350;
  const msg = lead
    ? hasLight
      ? 'Light in view. Hold to draw.'
      : 'Centre the light in the camera.'
    : !network
      ? 'Unpaired. Use the other phone’s light tracker.'
      : peers.size
        ? 'Enable a camera or draw on the preview.'
        : 'Tap the room code to pair, or draw on the preview.';
  put('#status', msg);
  $('#status')?.classList.toggle('mint', !!lead && hasLight);
  visible('#pad', !!lead);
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
 ${board}${statusHTML}
 <div class="controls">
 ${button('pen', '<i data-icon="pen"></i>Hold to draw', 'primary', 'id="pad" aria-pressed="false"')}
 <div class="row">${button('clear', 'Clear')}${playing ? button('skip', `Skip (${match.skips})`, '', 'id="skip"') : ''}
 ${playing ? button('correct', 'Got it! +1', 'accent') : button('start', `Start ${match.duration}s`, 'accent')}</div></div>
 ${button('torch', 'Turn on flashlight', 'textbtn', 'id="torch"')}`,
      'play',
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
 ${board}<p class="center">Last word &nbsp;<strong>${esc(m.word)}</strong></p>
 <div class="history">${m.history.map((a) => `<span class="${a.correct ? 'mint' : 'yellow'}">${esc(a.word)} ${a.correct ? '+1' : 'skip'}</span>`).join('')}</div>${scores()}
 ${primary('next', 'Continue')}<p class="small center">Switch off any manually enabled flashlight.</p>`,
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
  } else hostScreen();
}

function guest(lab = false) {
  render(
    lab ? 'lab' : 'guest',
    page(
      `${lab ? `${kicker('Camera practice')}<h2>Light tracker</h2>` : hud}
 <h3 id="cue" class="center">${lab ? 'Try a circle in the air' : 'Joining room…'}</h3>
 ${board}${statusHTML}
 <div class="controls">
 ${button('cam', '<i data-icon="camera"></i>Enable camera', 'primary', 'id="camBtn"')}
 <div class="row" id="tools" hidden>${button('feed', 'Hide video')}${button('reset', 'Re-centre')}</div>
 ${lab ? `<div class="row">${button('pause', 'Pause ink')}${button('clear', 'Clear')}</div>` : ''}</div>
 <p class="small center" id="tip"></p>
 ${lab ? b('home', 'Back to menu') : button('standalone', 'Use unpaired tracker', 'secondary wide') + b('exit', 'Leave room')}`,
      'play',
    ),
  );
  camera = new FlashCamera({
    point(p) {
      if (!camOn) return;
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
  $('#board canvas').onpointerdown = (e) => {
    if (!camOn) return;
    const p = pointerPos(e);
    camera.lock(p.x, p.y);
    cameraGap();
  };
  if (lab) touchBoard();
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
  visible('#aim', !ok);
  if (view === 'guest' && !remote.phase) {
    put('#status', message);
    return;
  }
  if (view === 'guest' && !remote.lead) {
    put('#status', 'Watching the lead camera’s drawing.');
    return;
  }
  put(
    '#status',
    ok
      ? view === 'lab'
        ? labInk
          ? 'Light in view · Drawing'
          : 'Light in view · Ink paused'
        : remote.pen
          ? 'Drawing'
          : 'Light in view'
      : 'Centre the light or tap it to focus.',
  );
  $('#status')?.classList.toggle('mint', ok);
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
  }
  const btn = $('#camBtn');
  btn.disabled = camBusy;
  btn.classList.toggle('primary', !camOn);
  put('#camBtn', camBusy ? 'Opening camera…' : camOn ? 'Stop camera' : 'Enable camera');
  visible('#tools', camOn);
  $('#board').classList.toggle('filming', camOn);
  if (!camOn) {
    visible('#aim', false);
    put(
      '#status',
      s.phase === 'finished'
        ? 'Match complete'
        : camFailure ||
            (lab
              ? 'Try a flashlight or drag on the canvas.'
              : !s.phase
                ? message
                : s.camera
                  ? 'Watching the shared sketch.'
                  : 'Enable the camera to follow the flashlight.'),
    );
    $('#status')?.classList.remove('mint');
  } else cameraStatus();
  put(
    '#tip',
    camOn
      ? lab
        ? 'Keep this phone still. Pause to move between strokes.'
        : 'Keep the phone still. Video stays on this device.'
      : lab
        ? 'Aim at a second phone’s flashlight. Use Clear after each word when playing without pairing.'
        : !s.phase
          ? 'Check the code and Wi-Fi. If pairing fails, use the unpaired tracker and clear after each word.'
          : s.phase === 'finished'
            ? 'Wait for a rematch or leave the room.'
            : s.camera
              ? 'Watch here and shout your guesses.'
              : 'Only one camera is needed. The video stays on this phone.',
  );
}
async function toggleCamera() {
  if (camOn) {
    stopCamera();
    guestInfo();
    return;
  }
  if (camBusy) return;
  const source = camera;
  camFailure = '';
  camBusy = true;
  guestInfo();
  keepAwake();
  const ok = await source.start();
  if (!ok || source !== camera) return;
  camOn = true;
  camBusy = false;
  if (view === 'lab')
    $('#board canvas').onpointerdown = (e) => {
      const p = pointerPos(e);
      source.lock(p.x, p.y);
      cameraGap();
    };
  network?.send({ t: 'camera', on: true });
  guestInfo();
}
function stopCamera() {
  if (camOn) network?.send({ t: 'camera', on: false });
  camera?.stop();
  camOn = camBusy = false;
  cameraGap();
  $('#board')?.classList.remove('hideVideo');
  put('[data-go="feed"]', 'Hide video');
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
    hostScreen();
  },
  clear: () => {
    releasePen();
    clearBoard();
  },
  reset: () => {
    camera.reset();
    cameraGap();
  },
  feed: (el) => {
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
