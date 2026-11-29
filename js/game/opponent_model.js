// Local-only opponent profile. Persist per-match aggregate rates, not move
// histories, card identities, hands, or the raw decision-by-decision counts.
// Kept out of Progress because Progress may be synchronized through the SDK.
const KEY = 'fool_opponent_model_v2';
const PRIOR_RATE = 0.5;
const MIN_MATCH_SAMPLES = 4;
const MAX_MATCHES = 200;

function blank() {
  return {
    version: 2,
    games: 0,
    translate: { rateSum: 0, samples: 0 },
    throwIn: { rateSum: 0, samples: 0 },
  };
}

function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!parsed || parsed.version !== 2) return blank();
    const state = blank();
    state.games = clampCount(parsed.games);
    for (const key of ['translate', 'throwIn']) {
      state[key].samples = clampCount(parsed[key]?.samples);
      const rateSum = Number(parsed[key]?.rateSum);
      state[key].rateSum = Number.isFinite(rateSum)
        ? Math.max(0, Math.min(state[key].samples, rateSum)) : 0;
    }
    return state;
  } catch { return blank(); }
}

function clampCount(value) {
  return Math.max(0, Math.min(MAX_MATCHES, Math.floor(Number(value) || 0)));
}

export const OpponentModel = {
  data: load(),
  current: { translate: { opportunities: 0, chosen: 0 }, throwIn: { opportunities: 0, chosen: 0 } },
  reset() {
    this.data = blank();
    this.startGame();
    this._save();
  },
  startGame() {
    this.current = { translate: { opportunities: 0, chosen: 0 }, throwIn: { opportunities: 0, chosen: 0 } };
  },
  _save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage may be disabled */ }
  },
  /** Collect transient counts for this match; do not persist individual moves. */
  observe({ actor, action, phase, translateMode }) {
    if (actor !== 'player') return;
    let bucket = null;
    let selected = false;
    if (phase === 'D_ACT' && translateMode) {
      bucket = this.current.translate;
      selected = action === 'translate';
    } else if (phase === 'A_DUMP') {
      bucket = this.current.throwIn;
      selected = action === 'dump';
    }
    if (!bucket) return;
    bucket.opportunities++;
    if (selected) bucket.chosen++;
  },
  /** Commit at most one bounded behavior-rate sample per completed match. */
  finishGame() {
    this.data.games = Math.min(MAX_MATCHES, this.data.games + 1);
    for (const key of ['translate', 'throwIn']) {
      const sample = this.current[key];
      if (sample.opportunities > 0) {
        const rate = sample.chosen / sample.opportunities;
        const bucket = this.data[key];
        if (bucket.samples >= MAX_MATCHES) {
          // A simple online rolling average prevents very old games from
          // outweighing recent play forever, while retaining a compact record.
          bucket.rateSum = bucket.rateSum * 0.99 + rate;
          bucket.samples = MAX_MATCHES;
        } else {
          bucket.rateSum += rate;
          bucket.samples++;
        }
      }
    }
    this.current = { translate: { opportunities: 0, chosen: 0 }, throwIn: { opportunities: 0, chosen: 0 } };
    this._save();
  },
  /** Small, confidence-weighted nudge around card-counting probabilities. */
  pressureMultiplier(kind) {
    const bucket = this.data[kind];
    if (!bucket || bucket.samples < MIN_MATCH_SAMPLES) return 1;
    const rate = (bucket.rateSum + PRIOR_RATE * 4) / (bucket.samples + 4);
    const confidence = Math.min(1, (bucket.samples - MIN_MATCH_SAMPLES + 1) / 8);
    const multiplier = 1 + (rate / PRIOR_RATE - 1) * confidence * 0.3;
    return Math.max(0.9, Math.min(1.1, multiplier));
  },
};
