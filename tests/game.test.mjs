import assert from "node:assert/strict";
import test from "node:test";
import "../game.js";

const teams = [{ name: "Blue", size: 2 }, { name: "Pink", size: 2 }];
const words = ["Sun", "Tree", "Fish", "Lamp", "Key"];
const game = options => new Match({ teams, words, ...options });

test("validates the lobby and copies its inputs", () => {
  for (const n of [1, 9]) assert.throws(() => game({ teams: Array(n).fill(teams[0]) }));
  for (const size of [1, 2.5, 13, "2"]) {
    assert.throws(() => game({ teams: [teams[0], { name: "Red", size }] }));
  }
  assert.throws(() => game({ seconds: 0 }));
  assert.throws(() => game({ words: [] }));
  assert.throws(() => game({ words: [" "] }));
  const many = Array.from({ length: 8 }, (_, i) => ({ name: "Team " + i, size: 12 }));
  const m = game({ teams: many });
  assert.equal(m.rounds, 12);
  assert.notEqual(m.team, many[0]);
  assert.deepEqual(m.team, { name: "Team 0", size: 12, score: 0 });
});

test("one deadline, two skips, one accepted tap per 300 ms", () => {
  const m = game();
  assert.equal(m.phase, "ready");
  assert.equal(m.word, "");
  assert.equal(m.remaining(0), 60000);
  assert.equal(m.guess(true, 0), false);
  assert.equal(m.start(1000), true);
  assert.equal(m.start(2000), false);
  assert.equal(m.next(), false);
  assert.equal(m.guess(true, 999), false);
  assert.equal(m.guess("true", 1000), false);
  const first = m.word;
  assert.equal(m.guess(true, 1000), true);
  const second = m.word;
  assert.equal(m.guess(false, 1299), false);
  assert.equal(m.guess(false, 1300), true);
  const third = m.word;
  assert.equal(m.guess(false, 1600), true);
  assert.equal(m.skips, 0);
  assert.equal(m.guess(false, 1900), false);
  assert.equal(m.guess(true, 1900), true);
  assert.equal(m.points, 2);
  assert.equal(m.team.score, 2);
  assert.deepEqual(m.history.slice(0, 3), [
    { word: first, correct: true }, { word: second, correct: false },
    { word: third, correct: false }
  ]);
  const unfinished = m.word;
  assert.equal(m.remaining(60999), 1);
  assert.equal(m.tick(60999), false);
  assert.equal(m.guess(true, 61000), false);
  assert.equal(m.phase, "result");
  assert.equal(m.remaining(62000), 0);
  assert.equal(m.guess(true, 62000), false);
  assert.equal(m.history.length, 4);
  assert.equal(m.word, unfinished);
  assert.equal(m.team.score, 2);
  assert.equal(m.next(), true);
  assert.equal(m.phase, "ready");
  assert.equal(m.index, 1);
  assert.equal(m.skips, 2);
  assert.equal(m.points, 0);
  assert.deepEqual(m.history, []);
  assert.equal(m.word, "");
});

test("deck is shared across turns and never duplicates at a reshuffle", () => {
  const m = game({ words: [...words, " Sun "] });
  const seen = [];
  m.start(0);
  seen.push(m.word);
  m.guess(false, 300);
  seen.push(m.word);
  m.tick(60000);
  m.next();
  m.start(70000);
  seen.push(m.word);
  for (let i = 1; i <= 47; i++) {
    assert.equal(m.guess(true, 70000 + 300 * i), true);
    seen.push(m.word);
  }
  for (let i = 0; i < seen.length; i += words.length) {
    assert.deepEqual(new Set(seen.slice(i, i + words.length)), new Set(words));
    if (i) assert.notEqual(seen[i - 1], seen[i]);
  }
});

function playTurn(m, score, start) {
  assert.equal(m.start(start), true);
  for (let i = 0; i < score; i++) assert.equal(m.guess(true, start + 300 * i), true);
  assert.equal(m.tick(start + m.duration * 1000), true);
  assert.equal(m.phase, "result");
  assert.equal(m.next(), true);
}

test("uneven teams get the same number of turns and rotate all drawers", () => {
  const m = game({ teams: [teams[0], { name: "Rose", size: 3 }], seconds: 45 });
  const turns = [];
  for (let i = 0; i < 6; i++) {
    turns.push([m.round, m.index, m.drawer]);
    assert.equal(m.duration, 45);
    assert.equal(m.winner, null);
    playTurn(m, i === 0 ? 1 : 0, i * 50000);
  }
  assert.deepEqual(turns, [[1,0,1], [1,1,1], [2,0,2], [2,1,2], [3,0,1], [3,1,3]]);
  assert.equal(m.phase, "finished");
  assert.equal(m.winner, m.teams[0]);
  assert.equal(m.start(400000), false);
  assert.equal(m.next(), false);
});

test("only tied leaders advance and each gets a full 20-second tiebreak", () => {
  const m = game({ teams: [teams[0], { name: "Gold", size: 2 }, teams[1]] });
  let time = 0;
  for (const score of [1, 0, 1, 1, 0, 1]) playTurn(m, score, time += 65000);
  assert.equal(m.tiebreak, true);
  assert.equal(m.duration, 20);
  for (const [index, drawer, score] of [[0,1,1], [2,1,1], [0,2,1], [2,2,2]]) {
    assert.equal(m.index, index);
    assert.equal(m.drawer, drawer);
    assert.equal(m.remaining(time), 20000);
    assert.equal(m.winner, null);
    playTurn(m, score, time += 25000);
  }
  assert.equal(m.winner, m.teams[2]);
  assert.equal(m.winner.score, 5);
  assert.equal(m.phase, "finished");
});
