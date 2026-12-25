// The drawer's phone owns the clock, scores and secret deck. The UI supplies
// timestamps so delayed camera frames never extend the turn.
globalThis.Match = class Match {
  #seconds;
  #words;
  #deck = [];
  #lastWord = "";
  #deadline = 0;
  #lastGuess = -Infinity;
  #order;
  #position = 0;

  constructor({ teams, seconds = 60, words }) {
    if (!Array.isArray(teams) || teams.length < 2 || teams.length > 8) {
      throw new RangeError("Choose 2 to 8 teams.");
    }
    this.teams = Array.from(teams, team => {
      if (typeof team?.name !== "string" || !team.name.trim()) {
        throw new TypeError("Give each team a name.");
      }
      if (!Number.isInteger(team.size) || team.size < 2 || team.size > 12) {
        throw new RangeError("Each team needs 2 to 12 players.");
      }
      return { name: team.name.trim(), size: team.size, score: 0 };
    });
    if (!Number.isInteger(seconds) || seconds <= 0) {
      throw new RangeError("Choose a positive whole number of seconds.");
    }
    if (!Array.isArray(words) || !words.length) {
      throw new TypeError("Choose a word deck.");
    }
    const distinct = new Map();
    for (const word of words) {
      if (typeof word !== "string" || !word.trim()) {
        throw new TypeError("Each word must be a non-empty string.");
      }
      distinct.set(word.trim().toLowerCase(), word.trim());
    }
    this.#words = [...distinct.values()];
    this.#seconds = seconds;
    this.#order = this.teams.map((_, i) => i);
    this.rounds = Math.max(...this.teams.map(team => team.size));
    this.round = 1;
    this.winner = null;
    this.#prepare();
  }

  get index() { return this.#order[this.#position]; }
  get team() { return this.teams[this.index]; }
  get drawer() { return (this.round - 1) % this.team.size + 1; }
  get tiebreak() { return this.round > this.rounds; }
  get duration() { return this.tiebreak ? 20 : this.#seconds; }

  #prepare() {
    this.phase = "ready";
    this.word = "";
    this.points = 0;
    this.skips = 2;
    this.history = [];
    this.#lastGuess = -Infinity;
  }

  #draw() {
    if (!this.#deck.length) {
      const deck = this.#deck = this.#words.slice();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      // Avoid showing the same word twice at the boundary between decks.
      const last = deck.length - 1;
      if (last > 0 && deck[last] === this.#lastWord) {
        const j = Math.floor(Math.random() * last);
        [deck[last], deck[j]] = [deck[j], deck[last]];
      }
    }
    this.#lastWord = this.#deck.pop();
    this.word = this.#lastWord;
  }

  start(nowMs = Date.now()) {
    if (this.phase !== "ready" || !Number.isFinite(nowMs)) return false;
    this.#deadline = nowMs + this.duration * 1000;
    this.phase = "playing";
    this.#draw();
    return true;
  }

  remaining(nowMs = Date.now()) {
    const total = this.duration * 1000;
    if (this.phase === "ready") return total;
    if (this.phase !== "playing") return 0;
    return Math.max(0, Math.min(total, this.#deadline - nowMs));
  }

  tick(nowMs = Date.now()) {
    if (this.phase !== "playing" || !(nowMs >= this.#deadline)) return false;
    this.phase = "result";
    return true;
  }

  guess(correct, nowMs = Date.now()) {
    if (this.phase !== "playing" || !Number.isFinite(nowMs) || this.tick(nowMs)) return false;
    if (typeof correct !== "boolean" || nowMs < this.#deadline - this.duration * 1000 ||
        nowMs - this.#lastGuess < 300 || (!correct && this.skips === 0)) return false;
    this.#lastGuess = nowMs;
    this.history.push({ word: this.word, correct });
    if (correct) {
      this.points++;
      this.team.score++;
    } else {
      this.skips--;
    }
    this.#draw();
    return true;
  }

  next() {
    if (this.phase !== "result") return false;
    if (this.#position + 1 < this.#order.length) {
      this.#position++;
    } else {
      // Compare only after every eligible team has had equal time.
      if (this.round >= this.rounds) {
        const best = Math.max(...this.#order.map(i => this.teams[i].score));
        const leaders = this.#order.filter(i => this.teams[i].score === best);
        if (leaders.length === 1) {
          this.winner = this.teams[leaders[0]];
          this.phase = "finished";
          this.word = "";
          return true;
        }
        this.#order = leaders;
      }
      this.#position = 0;
      this.round++;
    }
    this.#prepare();
    return true;
  }
};
