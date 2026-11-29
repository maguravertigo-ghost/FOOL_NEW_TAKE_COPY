// Small, local-only behavioral profile. It stores aggregate opportunities rather
// than a move history and is deliberately kept outside Progress (which may sync
// through the Yandex SDK).
const KEY = 'fool_opponent_model_v1';
const PRIOR = { translate: { opportunities: 4, chosen: 2 }, throwIn: { opportunities: 4, chosen: 2 } };

function blank() {
  return { version: 1, games: 0, translate: { ...PRIOR.translate }, throwIn: { ...PRIOR.throwIn } };
}

function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!parsed || parsed.version !== 1) return blank();
    const clean = blank();
    for (const key of ['translate', 'throwIn']) {
      for (const field of ['opportunities', 'chosen']) {
        const value = Number(parsed[key]?.[field]);
        if (Number.isFinite(value)) clean[key][field] = Math.max(0, Math.min(10000, value));
      }
    }
    clean.games = Math.max(0, Math.min(10000, Number(parsed.games) || 0));
    return clean;
  } catch { return blank(); }
}

export const OpponentModel = {
  data: load(),
  reset() {
    this.data = blank();
    this._save();
  },
  _save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage may be disabled */ }
  },
  /** Record one observable decision point; never records cards or game logs. */
  observe({ actor, action, phase, translateMode }) {
    if (actor !== 'player') return;
    let bucket = null;
    let selected = false;
    if (phase === 'D_ACT' && translateMode) {
      bucket = this.data.translate;
      selected = action === 'translate';
    } else if (phase === 'A_DUMP') {
      bucket = this.data.throwIn;
      selected = action === 'dump';
    }
    if (!bucket) return;
    bucket.opportunities = Math.min(10000, bucket.opportunities + 1);
    if (selected) bucket.chosen = Math.min(10000, bucket.chosen + 1);
    this._save();
  },
  finishGame() {
    this.data.games = Math.min(10000, this.data.games + 1);
    this._save();
  },
  /** Conservative multiplier around the fixed game-theoretic card probability. */
  pressureMultiplier(kind) {
    const bucket = this.data[kind];
    if (!bucket || bucket.opportunities < 8) return 1;
    const rate = (bucket.chosen + 2) / (bucket.opportunities + 4); // Bayesian smoothing
    return Math.max(0.85, Math.min(1.15, rate / 0.5));
  },
};
