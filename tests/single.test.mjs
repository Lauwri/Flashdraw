import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture({ tv = false, webgl = true } = {}) {
  const nodes = {}, words = ['SECRET_A', 'SECRET_B'], secrets = [];
  const node = () => ({
    style: {}, classList: { toggle() {}, contains: () => false }, setPointerCapture() {}, prepend() {}
  });
  let now = 10000;
  const env = vm.createContext({
    window: new EventTarget(), document: new EventTarget(), dialog: { open: false },
    Date: { now: () => now }, settings: { tv }, camera: null, camOn: false, camBusy: false,
    cursor: null, lastDot: null, lastSeen: 0, points: [], countUntil: 0,
    board: '<div id="board"></div>', statusHTML: '<p id="status"></p>', hud: '', roundText: () => 'Round 1',
    kicker: x => x, page: html => html, button: () => '', $: key => nodes[key],
    render(view, html) {
      env.view = view;
      for (const [, id] of html.matchAll(/id="(.*?)"/g)) nodes['#' + id] = node();
      nodes['.single .controls'] = node();
      nodes['#board canvas'] = node();
    },
    put(key, text) {
      if (words.includes(text)) secrets.push(text);
      if (nodes[key]) nodes[key].textContent = text;
    },
    visible(key, show) { if (nodes[key]) nodes[key].hidden = !show; },
    moveCursor(p) { env.cursor = p; }, pointerPos: e => e,
    paint(p) { env.points.push({ ...p, start: !env.lastDot }); env.lastDot = p; },
    clearBoard() { env.points = []; env.lastDot = null; },
    updateHUD() {}, updateClock() {}, keepAwake() {}, notify() {},
    finishTurn() { env.view = 'result'; },
    FlashCamera: class {
      constructor(callbacks) { Object.assign(this, callbacks); this.video = {}; }
      async setMode(mode) {
        if (mode === 'hand' && !webgl) throw { name: 'WebGLUnavailable' };
        this.mode = mode;
        this.tracker = {};
        return true;
      }
      async start(side) { assert.equal(side, 'environment'); return true; }
      lock(x, y) { this.tap = [x, y]; this.tracker = {}; }
      stop() {}
    }
  });
  for (const file of ['game.js', 'single.js']) {
    vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), env);
  }
  env.match = new env.Match({ teams: [{ name: 'Red', size: 2 }, { name: 'Blue', size: 2 }], words });
  env.singleScreen();
  const press = async single => {
    nodes['.single .controls'].onclick({ target: { closest: () => ({ dataset: { single } }) } });
    await new Promise(resolve => setImmediate(resolve));
  };
  return { env, nodes, secrets, press, advance(ms) { env.singleTick(now += ms); } };
}

test('a private peek hides the board, clears on interruption and locks after the first stroke', async () => {
  const { env, nodes, press, advance } = fixture();
  assert.equal(nodes['#start'].disabled, true);
  await press('camera');
  await press('start');
  advance(3000);
  const peek = nodes['#peek'], prompt = nodes['#prompt'];
  const down = () => peek.onpointerdown({ button: 0, pointerId: 7 });
  const draw = () => env.camera.point({ x: 0.3, y: 0.5 });
  draw();
  assert.equal(env.points.length, 0);
  for (const hide of [() => env.window.dispatchEvent(new Event('blur')),
    () => env.document.dispatchEvent(new Event('visibilitychange')),
    () => peek.onpointercancel({ pointerId: 7 }), () => peek.onpointerup({ pointerId: 7 })]) {
    down();
    assert.equal(prompt.textContent, env.match.word);
    assert.equal(nodes['#board'].style.visibility, 'hidden');
    draw();
    assert.equal(env.points.length, 0);
    hide();
    assert.notEqual(prompt.textContent, env.match.word);
  }
  draw();
  assert.equal(peek.disabled, true);
  down();
  assert.notEqual(prompt.textContent, env.match.word);
  await press('correct');
  assert.equal(env.match.points, 1);
  draw();
  assert.equal(env.points.length, 0);
  assert.equal(peek.disabled, false);
});

test('TV never renders a secret and can score using a tapped marker without WebGL', async () => {
  const { env, nodes, secrets, press, advance } = fixture({ tv: true, webgl: false });
  assert.equal(nodes['#peek'], undefined);
  await press('camera');
  assert.match(nodes['#status'].textContent, /WebGL.*marker/i);
  await press('mode');
  await press('camera');
  assert.equal(env.camera.mode, 'marker');
  const select = () => nodes['#board canvas'].onpointerdown({ x: 0.7, y: 0.4, button: 0 });
  select();
  assert.deepEqual(env.camera.tap, [0.7, 0.4]);
  env.camera.tracker.invalid = true;
  env.camera.point(null);
  assert.match(nodes['#status'].textContent, /background/);
  assert.equal(nodes['#start'].disabled, true);
  const draw = () => env.camera.point({ x: 0.7, y: 0.4 });
  select();
  env.camera.tracker.selected = true;
  draw();
  assert.equal(nodes['#start'].disabled, false);
  await press('start');
  advance(3000);
  await press('mode');
  assert.equal(env.camera.mode, 'marker');
  draw();
  draw();
  select();
  env.camera.tracker.selected = true;
  draw();
  assert.deepEqual(env.points.map(p => p.start), [true, false, true]);
  await press('correct');
  advance(500);
  await press('skip');
  assert.equal(env.match.points, 1);
  assert.equal(env.match.skips, 1);
  await press('camera');
  draw();
  assert.equal(env.points.length, 0);
  advance(59500);
  assert.equal(env.view, 'result');
  assert.deepEqual(secrets, []);
});
