import { RANK_VALUE, SUITS, RANKS_36, RANKS_52 } from './constants.js';
import { canBeat, canTranslate, canAddToTable, tableRanks } from './rules.js';
import { OpponentModel } from './opponent_model.js';
import { estimateRefillResources } from './ai_planner.js';

// Deliberate, bounded imperfection for Level 1 (Novice) only.
// Normal (2) and Expert (3) are unaffected.
const NOVICE_PLAY_RATES = Object.freeze({
  missDefense: 0.68,
  wasteLead: 0.28,
  throwIn: 0.4,
});

export class AI {
  constructor(session, { level = 2 } = {}) {
    this.s = session;
    this.level = level;
  }

  get hand()     { return this.s.app.accordionCpu.cards; }
  get trump()    { return this.s.trump; }
  get deckLeft() { return this.s._totalRemaining(); }
  get defSize()  { return this.s._defenderHandSize(); }
  get table()    { return this.s.round.table; }
  get playerHandSize() { return this.s.app.accordionPlayer.cards.length; }

  isTrump(c) { return c.data.suit === this.trump; }
  rank(c)    { return RANK_VALUE[c.data.rank]; }

  attackValue(c) { return this.isTrump(c) ? 100 + this.rank(c) : this.rank(c); }

  rankCountMap() {
    const m = {};
    for (const c of this.hand) m[c.data.rank] = (m[c.data.rank] || 0) + 1;
    return m;
  }

  /* ============================================================
   * ЧЕСТНОЕ ВИДЕНИЕ (CARD COUNTING)
   * ============================================================ */

  _getSeenCards() {
    const seen = new Set();
    // Every level knows its own hand.
    for (const c of this.hand) seen.add(c.data.rank + c.data.suit);

    // The trump card is public information at every difficulty.
    if (this.s.trumpCard) seen.add(this.s.trumpCard.data.rank + this.s.trumpCard.data.suit);

    // Normal and Expert count the current public table. Novice intentionally
    // does not use it to estimate the opponent's hidden hand.
    if (this.level >= 2) {
      for (const pair of this.table || []) {
        if (pair.atk) seen.add(pair.atk.data.rank + pair.atk.data.suit);
        if (pair.def) seen.add(pair.def.data.rank + pair.def.data.suit);
      }
    }

    // Only Expert tracks previously discarded or publicly taken cards across
    // turns. Easier levels deliberately use a less-informed estimate.
    if (this.level >= 3) {
      for (const c of this.s.discardPile || []) seen.add(c.data.rank + c.data.suit);
      for (const key of this.s.publiclyKnownPlayerCards || []) seen.add(key);
    }
    return seen;
  }

  _getUnseenCards() {
    const seen = this._getSeenCards();
    const allRanks = Number(this.s.deckSize) === 52 ? RANKS_52 : RANKS_36;
    const unseen = [];
    for (const suit of SUITS) {
      for (const rank of allRanks) {
        if (!seen.has(rank + suit)) unseen.push({ rank, suit });
      }
    }
    return unseen;
  }

  /** Probability the hidden opponent hand contains at least one legal beater. */
  _probabilityOpponentHas(predicate) {
    const knownKeys = this.level >= 3 ? [...(this.s.publiclyKnownPlayerCards || [])] : [];
    const knownMatch = knownKeys.some(key => {
      const suit = SUITS.find(item => key.endsWith(item));
      if (!suit) return false;
      return predicate({ rank: key.slice(0, -suit.length), suit });
    });
    if (knownMatch) return 1;

    const unseen = this._getUnseenCards();
    const hiddenHandSize = Math.max(0, this.playerHandSize - knownKeys.length);
    const handSize = Math.min(hiddenHandSize, unseen.length);
    if (!handSize || !unseen.length) return 0;
    const matches = unseen.reduce((n, data) => n + (predicate(data) ? 1 : 0), 0);
    if (!matches) return 0;
    if (unseen.length - matches < handSize) return 1;

    // Hypergeometric probability, without peeking at the opponent's actual hand.
    let noMatch = 1;
    for (let i = 0; i < handSize; i++) {
      noMatch *= (unseen.length - matches - i) / (unseen.length - i);
    }
    return 1 - noMatch;
  }

  _opponentCanBeatProbability(card) {
    return this._probabilityOpponentHas(data => canBeat({ data }, card, this.trump));
  }

  _opponentCanTranslateProbability(card) {
    if (!this.s.translateMode || !card || this.hand.length < 3) return 0;
    // After the opening attack CPU must retain at least two cards for a legal
    // transfer. The opponent's matching rank is estimated only from unseen cards.
    const cardAvailability = this._probabilityOpponentHas(data => data.rank === card.data.rank);
    // Adapt only the expert's willingness to expect a transfer, not whether
    // the player can legally make one. Small bounded effect; neutral by default.
    return this.level >= 3
      ? Math.min(1, cardAvailability * OpponentModel.pressureMultiplier('translate'))
      : cardAvailability;
  }

  /** Probability the opponent can add at least one card matching visible ranks. */
  _opponentCanAddProbability(cards = this.table || []) {
    const ranks = new Set();
    for (const item of cards) {
      const card = item?.data ? item : null;
      if (card) ranks.add(card.data.rank);
      else {
        if (item?.atk) ranks.add(item.atk.data.rank);
        if (item?.def) ranks.add(item.def.data.rank);
      }
    }
    if (!ranks.size || !this.playerHandSize) return 0;
    const cardAvailability = this._probabilityOpponentHas(data => ranks.has(data.rank));
    // Card counting remains the base estimate; personalization only nudges
    // how often this player has chosen to throw in when able.
    return this.level >= 3
      ? Math.min(1, cardAvailability * OpponentModel.pressureMultiplier('throwIn'))
      : cardAvailability;
  }

  _cardResourceCost(card, hand = this.hand) {
    const rank = this.rank(card);
    const trumpCount = hand.filter(item => this.isTrump(item)).length;
    let cost = this.isTrump(card) ? 3.1 + rank * 0.11 : 0.45 + rank * 0.075;
    // Trumps are flexible answers; their value rises sharply when only one or
    // two remain, and falls when the hand has a surplus. Ease that scarcity
    // premium in a true endgame so the expert still converts resources into an
    // exit instead of hoarding its last trump indefinitely.
    if (this.isTrump(card)) {
      const scarcity = trumpCount <= 2 ? (3 - trumpCount) * 0.9
        : trumpCount >= 4 ? -Math.min(1.1, (trumpCount - 3) * 0.35) : 0;
      const endgameUse = this.level >= 3 && this.deckLeft === 0 && hand.length <= 3 ? 0.35 : 1;
      cost += scarcity * endgameUse;
    }
    // Face cards, especially aces, are winning resources: don't throw them
    // away for a routine attack/defense when a smaller card is available.
    if (rank >= 11) cost += 0.55 * (rank - 10) + (rank === 14 ? 1.1 : 0);
    const matching = hand.filter(c => c !== card && c.data.rank === card.data.rank).length;
    if (matching) cost += 1.1 + matching * 0.45; // preserve attack pairs/triples when practical
    // A large CPU hand against a smaller player hand is not the time to hoard:
    // convert even premium cards into successful covers and reduce the hand.
    if (this.level >= 3 && this.deckLeft <= Math.ceil((Number(this.s.deckSize) || 36) / 2)) {
      const cardsBehind = Math.max(0, hand.length - this.playerHandSize);
      cost *= Math.max(0.4, 1 - cardsBehind * 0.08);
    }
    return cost;
  }

  /**
   * With an empty stock, unseen cards are the opponent's exact hidden hand.
   * Check whether every legal throw-in sequence after a proposed defense can
   * still be covered. The old heuristic treated any matching card as a forced
   * threat, even when the CPU held spare cards that could beat the throw-in.
   */
  _endgameCanCoverFollowUps(plan) {
    if (this.deckLeft !== 0) return null;
    const known = [...(this.s.publiclyKnownPlayerCards || [])];
    const unseen = this._getUnseenCards().map(card => card.rank + card.suit);
    const keys = [...new Set([...known, ...unseen])];
    if (keys.length !== this.playerHandSize) return null;
    const playerHand = keys.map(key => {
      const suit = SUITS.find(item => key.endsWith(item));
      return suit ? { data: { rank: key.slice(0, -suit.length), suit } } : null;
    }).filter(Boolean);
    if (playerHand.length !== this.playerHandSize) return null;

    const ownUsed = new Set(plan.map(item => item.def));
    const cpuHand = this.hand.filter(card => !ownUsed.has(card));
    const ranks = new Set();
    for (const pair of this.table || []) {
      if (pair.atk) ranks.add(pair.atk.data.rank);
      if (pair.def) ranks.add(pair.def.data.rank);
    }
    for (const item of plan) ranks.add(item.def.data.rank);
    const slots = Math.max(0, Math.min(6, this.hand.length) - (this.table || []).length);
    const memo = new Map();
    let searchBudget = 25000;
    let exhausted = false;

    const canAnswerAll = (remainingCpu, remainingPlayer, left) => {
      if (left <= 0) return true;
      if (--searchBudget < 0) { exhausted = true; return false; }
      const key = `${left}|${remainingCpu.map(c => c.data.rank + c.data.suit).sort().join(',')}|${remainingPlayer.map(c => c.data.rank + c.data.suit).sort().join(',')}`;
      if (memo.has(key)) return memo.get(key);
      for (let pi = 0; pi < remainingPlayer.length; pi++) {
        const attack = remainingPlayer[pi];
        if (!ranks.has(attack.data.rank)) continue;
        const beaters = remainingCpu.filter(card => canBeat(card, attack, this.trump));
        if (!beaters.length) { memo.set(key, false); return false; }
        const nextPlayer = remainingPlayer.filter((_, index) => index !== pi);
        const canAnswerThisThrow = beaters.some(card =>
          canAnswerAll(remainingCpu.filter(item => item !== card), nextPlayer, left - 1));
        if (!canAnswerThisThrow) { memo.set(key, false); return false; }
      }
      memo.set(key, true);
      return true;
    };
    const safe = canAnswerAll(cpuHand, playerHand, slots);
    return exhausted ? null : safe;
  }

  _estimateRefillResources(cpuCardsAfterAction) {
    const unseenCards = this._getUnseenCards();
    const knownPlayerCount = (this.s.publiclyKnownPlayerCards || new Set()).size;
    const hiddenOpponentCards = Math.max(0, this.playerHandSize - knownPlayerCount);
    const stockCount = Math.min(this.deckLeft, Math.max(0, unseenCards.length - hiddenOpponentCards));
    const attackerHand = this.s.round?.attack === 'player' ? this.playerHandSize : this.hand.length;
    const opponentDraws = Math.max(0, 6 - attackerHand);
    return estimateRefillResources({
      unseenCards,
      hiddenOpponentCards,
      stockCount,
      opponentDraws,
      cpuCardsAfterAction,
      trumpSuit: this.trump,
      faceUpTrumpAvailable: !!this.s.trumpCard && !this.s.trumpTaken,
      faceUpTrumpSuit: this.s.trumpCard?.data?.suit || null,
    });
  }

  /** Public table cards can be worth taking when they strengthen rank groups. */
  _takeCollectionValue() {
    const counts = this.rankCountMap();
    const available = new Map();
    for (const pair of this.table || []) {
      if (pair.atk) available.set(pair.atk.data.rank, (available.get(pair.atk.data.rank) || 0) + 1);
      if (pair.def) available.set(pair.def.data.rank, (available.get(pair.def.data.rank) || 0) + 1);
    }
    // Unbeaten attack cards are already included in table. Reward ranks that
    // complete pairs/triples, but do not treat every taken card as a bonus.
    let value = 0;
    for (const [rank, count] of available) {
      const held = counts[rank] || 0;
      if (held >= 3) continue;
      const useful = Math.min(count, 3 - held);
      if (useful > 0) value += (held >= 2 ? 2.6 : held === 1 ? 1.8 : 0.35) + (useful - 1) * 0.8;
    }
    return Math.min(value, 5.5);
  }

  /** Change expert posture from public game state, not hidden card identities. */
  _expertTactic() {
    // Start shaping the hand before the stock is exhausted, not only in the
    // final handful of cards. _totalRemaining includes the face-up trump card.
    if (this.deckLeft <= Math.ceil((Number(this.s.deckSize) || 36) / 2)) return 'endgame';
    if (this.hand.length <= 2) return 'finish';
    if (this.playerHandSize <= 2) return 'press';
    if (this.hand.length >= this.playerHandSize + 3) return 'conserve';
    return 'tactical';
  }

  // Exact hidden-hand inference is possible only after the stock is empty.
  _isCardUnbeatable(card) {
    if (this.deckLeft > 0) return false;
    return this._opponentCanBeatProbability(card) === 0;
  }

  /* ============================================================
   * ЛОГИКА ПРИНЯТИЯ РЕШЕНИЙ
   * ============================================================ */

  pickCheapestBeater(atk) {
    const cands = this.hand.filter(c => canBeat(c, atk, this.trump));
    if (!cands.length) return null;
    cands.sort((a, b) => this.attackValue(a) - this.attackValue(b));
    return cands[0];
  }

  planDefenseAll(unbeaten) {
    const ordered = unbeaten.map(pair => ({
      pair,
      candidates: this.hand.filter(card => canBeat(card, pair.atk, this.trump)),
    }));
    if (ordered.some(item => !item.candidates.length)) return null;

    // Resolve the hardest attack first, then search all legal assignments.
    // This avoids a greedy early choice consuming the only card for a later attack.
    ordered.sort((a, b) => a.candidates.length - b.candidates.length ||
      this.attackValue(b.pair.atk) - this.attackValue(a.pair.atk));
    let bestPlan = null;
    let bestCost = Infinity;
    const endgameSearch = this.level >= 3 && this.deckLeft === 0;
    let evaluatedPlans = 0;
    const search = (index, remaining, picked, cost) => {
      if (cost >= bestCost) return;
      if (index === ordered.length) {
        let score = cost;
        // Don't commit to the cheapest initial cover blindly. In an empty-stock
        // endgame, a different legal card can leave a better set of answers for
        // the opponent's exact, countable throw-ins.
        if (endgameSearch && evaluatedPlans++ < 64) {
          const safeFollowUps = this._endgameCanCoverFollowUps(picked);
          if (safeFollowUps === false) score += 5;
        }
        if (score < bestCost) {
          bestCost = score;
          bestPlan = picked.slice();
        }
        return;
      }
      const { pair, candidates } = ordered[index];
      const choices = candidates.filter(card => remaining.has(card))
        .sort((a, b) => this._cardResourceCost(a) - this._cardResourceCost(b));
      for (const card of choices) {
        remaining.delete(card);
        picked.push({ atk: pair.atk, def: card });
        search(index + 1, remaining, picked, cost + this._cardResourceCost(card));
        picked.pop();
        remaining.add(card);
      }
    };
    search(0, new Set(this.hand), [], 0);
    return bestPlan;
  }

  decide() {
    const r = this.s.round;
    switch (r.phase) {
      case 'A_START':  return this._decideAttackFirst();
      case 'A_ADD':    return this._decideAdd();
      case 'A_DUMP':   return this._decideDump();
      case 'D_ACT':    return this._decideDefense();
    }
    return null;
  }

  _decideAttackFirst() {
    const hand = this.hand;
    if (!hand.length) return { type: 'pass' };

    const nonT = hand.filter(c => !this.isTrump(c));
    const pool = nonT.length ? nonT : hand;

    if (this.level === 1) {
      // Automaton-like novice: lead the lowest card, or start an attack with
      // a pair/triplet/quad when one is in hand. It does not hoard trumps and
      // may open with a trump; wasteLead adds simple unpredictable mistakes.
      if (Math.random() < NOVICE_PLAY_RATES.wasteLead) {
        return { type: 'attack', card: hand[Math.floor(Math.random() * hand.length)] };
      }
      const groups = new Map();
      for (const card of hand) groups.set(card.data.rank, (groups.get(card.data.rank) || 0) + 1);
      const pairRank = [...groups.entries()]
        .filter(([, count]) => count >= 2)
        .sort(([a], [b]) => RANK_VALUE[a] - RANK_VALUE[b])[0]?.[0];
      const candidates = pairRank
        ? hand.filter(item => item.data.rank === pairRank)
        : hand;
      const card = candidates.slice().sort((a, b) => this.rank(a) - this.rank(b))[0];
      return { type: 'attack', card };
    }

    if (this.level >= 3) {
      // Keep trumps out of routine leads while stock is available. Once the
      // stock is empty and the opponent has a short hand, however, include
      // every card: an unbeatable trump ace may be a forced attack, not a
      // resource to hoard while the opponent is close to finishing.
      const leadPool = this.deckLeft === 0 && this.playerHandSize <= 4 ? hand : pool;
      const tactic = this._expertTactic();
      const pressureWeight = tactic === 'finish' ? 6 : tactic === 'press' ? 5.5
        : tactic === 'conserve' ? 2.5 : tactic === 'endgame' ? 6 : 4;
      const resourceWeight = tactic === 'conserve' ? 0.85 : tactic === 'finish' ? 0.18
        : tactic === 'tactical' ? 0.58 : 0.32;
      const scoreLead = (card) => {
        const sameRank = hand.filter(other => other !== card && other.data.rank === card.data.rank).length;
        const usefulAdds = Math.min(sameRank, Math.max(0, this.playerHandSize - 1), 5);
        const noBeater = 1 - this._opponentCanBeatProbability(card);
        const endgameBonus = tactic === 'endgame' && noBeater >= 0.999999 ? 4 : 0;
        const transferRisk = this._opponentCanTranslateProbability(card);
        const transferPenalty = this.s.translateMode ? transferRisk * (tactic === 'endgame' ? 4 : 3) : 0;
        // A lead is safer when the opponent is unlikely to hold matching ranks
        // for a follow-up throw-in after defending it.
        const addRisk = this._opponentCanAddProbability([card]);
        const addPenalty = addRisk * (tactic === 'endgame' ? 3 : 2.2);
        const groupSize = sameRank + 1;
        const extraGroupCards = Math.min(5, groupSize - 1);
        const likelyForcedOverflow = Math.max(0, extraGroupCards - Math.max(0, this.playerHandSize - 1));
        // A matching-rank attack can be followed by the rest of the group.
        // Near the finish this may exceed the defender's remaining capacity;
        // don't hoard a triplet of aces just because each ace is individually
        // expensive to spend.
        const groupPressure = tactic === 'endgame' && this.playerHandSize <= 4
          ? extraGroupCards * 0.9 + likelyForcedOverflow * 3.5
          : tactic === 'press' ? extraGroupCards * 0.45 : 0;
        return noBeater * pressureWeight + usefulAdds * 1.4 + endgameBonus + groupPressure
          - this._cardResourceCost(card) * resourceWeight - transferPenalty - addPenalty;
      };
      const best = leadPool.slice().sort((a, b) => scoreLead(b) - scoreLead(a))[0];
      return { type: 'attack', card: best };
    }

    if (this.deckLeft === 0) {
      // Level 3 — использует подсчёт карт для поиска непобедимых
      if (this.level >= 3) {
        const unbeatable = pool.filter(c => this._isCardUnbeatable(c));
        if (unbeatable.length) {
          unbeatable.sort((a, b) => this.attackValue(b) - this.attackValue(a));
          return { type: 'attack', card: unbeatable[0] };
        }
      }
      // Level 1-2 (и level 3 без непобедимых) — по классике
      const sorted = pool.slice().sort((a, b) => this.rank(a) - this.rank(b));
      return { type: 'attack', card: sorted[0] };
    }

    // === LEVEL 2 и 3: серия карт одного ранга ===
    // Level 2 — пара (2+), Level 3 — тройка (3+)
    if (this.level >= 2) {
      const minGroupSize = (this.level >= 3) ? 3 : 2;
      const rankGroups = {};
      for (const c of pool) {
        rankGroups[c.data.rank] = (rankGroups[c.data.rank] || 0) + 1;
      }
      const groups = Object.entries(rankGroups)
        .filter(([_, n]) => n >= minGroupSize)
        .sort(([r1], [r2]) => RANK_VALUE[r1] - RANK_VALUE[r2]);

      if (groups.length) {
        const [rank] = groups[0];
        const groupCards = pool.filter(c => c.data.rank === rank);
        groupCards.sort((a, b) => this.rank(a) - this.rank(b));
        return { type: 'attack', card: groupCards[0] };
      }
    }

    // === СЕРЕДИНА: самая слабая карта ===
    const lowest = pool.reduce((min, c) =>
      this.rank(c) < this.rank(min) ? c : min, pool[0]);
    return { type: 'attack', card: lowest };
  }

  _decideAdd() {
    const r = this.s.round;
    if (this.defSize === 0) return { type: 'pass' };
    const alreadyCovered = r.table.filter(pair => pair.def).length;
    const potentialCapacity = Math.min(6, this.defSize + alreadyCovered);
    if (r.table.length >= potentialCapacity) return { type: 'pass' };

    if (this.s._devForceAIAdd) {
      const tR = tableRanks(r.table);
      const cands = this.hand.filter(c => canAddToTable(c, tR));
      if (!cands.length) return { type: 'pass' };
      cands.sort((a, b) => this.attackValue(a) - this.attackValue(b));
      return { type: 'attack', card: cands[0], dump: false };
    }

    const tR = tableRanks(r.table);
    const cands = this.hand.filter(c => canAddToTable(c, tR));
    if (!cands.length) return { type: 'pass' };

    const nonT = cands.filter(c => !this.isTrump(c));

    if (this.level === 1) {
      // Novice throws in any matching card, trumps included.
      if (Math.random() > NOVICE_PLAY_RATES.throwIn) return { type: 'pass' };
      const card = cands.slice().sort((a, b) => this.rank(a) - this.rank(b))[0];
      return { type: 'attack', card, dump: false };
    }

    let pool;
    if (this.deckLeft > 0) {
      if (!nonT.length) return { type: 'pass' };
      pool = nonT;
    } else {
      pool = nonT.length ? nonT : cands;
    }

    if (this.level >= 3 && pool.length) {
      const tactic = this._expertTactic();
      const pressureWeight = tactic === 'finish' ? 6 : tactic === 'press' ? 5.5
        : tactic === 'conserve' ? 2.2 : tactic === 'endgame' ? 5 : 3.8;
      const resourceWeight = tactic === 'conserve' ? 0.65 : 0.28;
      const scored = pool.map(card => {
        const noBeater = 1 - this._opponentCanBeatProbability(card);
        const sameRank = this.hand.filter(c => c !== card && c.data.rank === card.data.rank).length;
        return { card, noBeater, score: noBeater * pressureWeight + Math.min(sameRank, 3) * 0.45
          - this._cardResourceCost(card) * resourceWeight };
      }).sort((a, b) => b.score - a.score);
      const best = scored[0];
      // When comfortably ahead in cards, don't swell the table with an
      // attack the defender is very likely to beat; switch back to pressure
      // when close to finishing or when the opponent is nearly out of cards.
      if (tactic === 'conserve' && best.noBeater < 0.32) return { type: 'pass' };
      if (tactic === 'tactical' && best.noBeater < 0.16) return { type: 'pass' };
      return { type: 'attack', card: best.card, dump: false };
    }

    let chance = this.deckLeft === 0 ? 0.95 : (this.deckLeft < 6 ? 0.85 : 0.75);

    if (this.level === 1) {
      chance = 0.5;
    } else if (this.level === 2) {
      const sameRankCount = pool.filter(c => tR.has(c.data.rank)).length;
      if (sameRankCount >= 3) chance = 0.95;
      else if (sameRankCount === 2) chance = 0.85;
    } else {
      const sameRankCount = pool.filter(c => tR.has(c.data.rank)).length;
      if (sameRankCount >= 3) chance = 1.0;
      else if (sameRankCount === 2) chance = 0.95;
    }

    if (this.playerHandSize <= 2) chance = 1.0;

    if (Math.random() > chance) return { type: 'pass' };

    pool.sort((a, b) => this.attackValue(a) - this.attackValue(b));
    return { type: 'attack', card: pool[0], dump: false };
  }

  _decideDump() {
    const r = this.s.round;
    if (this.defSize === 0) return { type: 'done' };

    const tR = tableRanks(r.table);
    const cands = this.hand.filter(c => canAddToTable(c, tR));
    if (!cands.length) return { type: 'done' };

    // The defender has taken the current table; allow one potential extra
    // attack per card still in their hand, capped by the six-card table limit.
    const alreadyCovered = r.table.filter(pair => pair.def).length;
    const limit = r.dumpLimit ?? Math.min(6, alreadyCovered + this.defSize);
    if (r.table.length >= limit) return { type: 'done' };

    if (this.level === 1) {
      // Novice dumps any matching card, trumps included.
      const card = cands.slice().sort((a, b) => this.rank(a) - this.rank(b))[0];
      return { type: 'attack', card, dump: true };
    }

    const nonT = cands.filter(c => !this.isTrump(c));
    if (this.level >= 3) {
      const late = this._expertTactic() === 'endgame';
      let pool = nonT.filter(card => this.rank(card) <= 10);
      if (!pool.length && late && this.playerHandSize <= 2) {
        pool = nonT.filter(card => this.rank(card) < 14);
      }
      if (!pool.length) return { type: 'done' };
      pool.sort((a, b) => {
        const score = card => (1 - this._opponentCanBeatProbability(card)) * (this.playerHandSize <= 2 ? 4 : 1.5)
          - this._cardResourceCost(card) * (late ? 0.45 : 0.65);
        return score(b) - score(a);
      });
      return { type: 'attack', card: pool[0], dump: true };
    }

    if (this.deckLeft > 6 || (this.deckLeft > 0 && this.level < 3)) {
      if (!nonT.length) return { type: 'done' };
      nonT.sort((a, b) => this.attackValue(a) - this.attackValue(b));
      return { type: 'attack', card: nonT[0], dump: true };
    }

    const lowTrumps = cands.filter(c => this.isTrump(c) && this.rank(c) <= 10);
    const pool = nonT.length ? nonT : lowTrumps;
    if (!pool.length) return { type: 'done' };
    pool.sort((a, b) => this.attackValue(a) - this.attackValue(b));
    return { type: 'attack', card: pool[0], dump: true };
  }

  _decideDefense() {
    const r = this.s.round;
    const unbeaten = r.table.filter(p => p.atk && !p.def);
    if (!unbeaten.length) return { type: 'take' };

    if (this.level === 1 && this.s.translateMode && !r.anyBeaten) {
      // In transfer mode the novice always translates when legal,
      // including with a trump — otherwise the mode would make no sense.
      const atk = unbeaten[0].atk;
      const translators = this.hand.filter(c => canTranslate(c, atk, false, {
        unbeatenCount: unbeaten.length,
        opponentHandSize: this.playerHandSize,
      }));
      if (translators.length) {
        translators.sort((a, b) => this.attackValue(a) - this.attackValue(b));
        return { type: 'translate', card: translators[0] };
      }
    }

    if (this.level === 1) {
      // Beginners often miss a legal defense even when it is affordable.
      if (this.deckLeft > 0 && Math.random() < NOVICE_PLAY_RATES.missDefense) return { type: 'take' };
      // Simple greedy automaton: cover every card on the table with the
      // cheapest available beater; no long-range defense planning.
      const hand = this.hand.slice();
      const plan = [];
      for (const pair of unbeaten) {
        const beaters = hand.filter(c => canBeat(c, pair.atk, this.trump))
          .sort((a, b) => this.attackValue(a) - this.attackValue(b));
        if (!beaters.length) return { type: 'take' };
        const pick = beaters[0];
        hand.splice(hand.indexOf(pick), 1);
        plan.push({ atk: pair.atk, def: pick });
      }
      const first = plan[0];
      const pairIdx = r.table.findIndex(p => p.atk === first.atk);
      return { type: 'defense', card: first.def, pairIdx };
    }

    // === ПЕРЕВОД ===
    if (this.s.translateMode && !r.anyBeaten) {
      const firstAtk = unbeaten[0].atk;
      const translators = this.hand.filter(c => canTranslate(c, firstAtk, false, {
        unbeatenCount: unbeaten.length,
        opponentHandSize: this.playerHandSize,
      }));

      if (translators.length) {
        const nonT = translators.filter(c => !this.isTrump(c));
        const trumps = translators.filter(c => this.isTrump(c));
        const trumpsInHand = this.hand.filter(c => this.isTrump(c)).length;

        if (nonT.length && (this.level >= 3 || Math.random() < 0.75)) {
          nonT.sort((a, b) => this._cardResourceCost(a) - this._cardResourceCost(b));
          const bestTransfer = nonT[0];
          // Expert does not translate automatically: avoid spending a valuable
          // card or breaking a useful rank group merely to extend the attack.
          const requiredToCover = unbeaten.map(pair => pair.atk).concat(bestTransfer);
          const likelyCoverAll = this.playerHandSize >= requiredToCover.length
            ? requiredToCover.reduce((chance, card) => chance * this._opponentCanBeatProbability(card), 1)
            : 0;
          const transferCreatesPressure = this._expertTactic() === 'endgame' && likelyCoverAll < 0.65;
          if (this.level < 3 || (this._cardResourceCost(bestTransfer) <= 3.6 &&
              this._takeCollectionValue() < 2.5) || transferCreatesPressure) {
            return { type: 'translate', card: bestTransfer };
          }
        }

        if (trumps.length && trumpsInHand >= 3 && this.level >= 2) {
          const lowTrumps = trumps.filter(c => this.rank(c) < 11);
          if (lowTrumps.length && (this.deckLeft === 0 || this.playerHandSize <= 3)) {
            lowTrumps.sort((a, b) => this.attackValue(a) - this.attackValue(b));
            return { type: 'translate', card: lowTrumps[0] };
          }
        }
      }
    }

    // === ПЛАН ЗАЩИТЫ ===
    const plan = this.planDefenseAll(unbeaten);
    if (!plan) return { type: 'take' };

    // A completed defense that empties the CPU hand wins immediately when
    // the stock is empty. Never trade that forced finish for taking cards.
    // This check must precede the generic take-vs-defend cost model: the
    // latter can otherwise overvalue preserving high cards and miss mate.
    if (this.level >= 3 && this.deckLeft === 0 && plan.length === this.hand.length &&
        this.playerHandSize > 0) {
      const first = plan[0];
      const pairIdx = r.table.findIndex(p => p.atk === first.atk);
      return { type: 'defense', card: first.def, pairIdx };
    }

    // ============================================================
    // ЭКСПЕРТ: СРАВНЕНИЕ ЗАЩИТЫ И ВЗЯТИЯ
    // ============================================================
    const trumpsInHand = this.hand.filter(c => this.isTrump(c)).length;
    const rankCounts = this.rankCountMap();

    let trumpCost = 0;
    let highCost = 0;
    let pairBreaking = 0;
    let totalRank = 0;

    for (const { def } of plan) {
      if (this.isTrump(def)) trumpCost++;
      if (this.rank(def) >= 11) highCost++;
      if (rankCounts[def.data.rank] > 1) pairBreaking++;
      totalRank += this.rank(def);
    }

    // === РАЗНЫЕ ПОРОГИ ПО УРОВНЮ ===
    if (this.level === 1) {
      // Level 1 (новичок): часто берёт, плохо защищается
      if (Math.random() < 0.4) return { type: 'take' };
      if (trumpCost >= 2) return { type: 'take' };
    }
    else if (this.level === 2) {
      // Normal compares a few immediate resources, but does not use Expert's
      // opponent model, card-counting endgame, or full take-versus-defend plan.
      // Level 2 (норма): защищается охотнее, но экономит козыри
      if (trumpCost >= 3) return { type: 'take' };
      if (trumpCost === 2 && trumpsInHand < 3) return { type: 'take' };
      if (trumpCost === 1 && trumpsInHand < 2) return { type: 'take' };

      if (highCost >= 3) return { type: 'take' };
      if (highCost === 2 && plan.length >= 3 && totalRank >= 30) return { type: 'take' };

      if (pairBreaking >= 2) return { type: 'take' };
      if (plan.length >= 4) return { type: 'take' };
    }
    else {
      // Expert compares the resource cost of a legal defense with the likely
      // cost of taking. It no longer takes merely because one or two trumps
      // are involved, and protects a near-empty hand in the endgame.
      let defenseCost = plan.reduce((sum, item) => sum + this._cardResourceCost(item.def), 0);
      // Defending reveals more ranks that can be used for throw-ins. Account
      // for that follow-up pressure instead of evaluating only the current card.
      const postDefenseRanks = (this.table || []).flatMap(pair => [pair.atk, pair.def].filter(Boolean))
        .concat(plan.map(item => item.def));
      const endgameCanAnswerAdds = this._endgameCanCoverFollowUps(plan);
      const followupRisk = endgameCanAnswerAdds === true
        ? 0
        : this._opponentCanAddProbability(postDefenseRanks);
      defenseCost += followupRisk * (this.deckLeft === 0 ? 5 : this._expertTactic() === 'endgame' ? 3 : 2.2);
      // Compare not just the current cards but also the next refill. The player
      // refills first in this phase; a smaller defended CPU hand may reach more
      // unknown draws, including the public face-up trump at the stock's end.
      const tableCardCount = (this.table || []).reduce((count, pair) =>
        count + Number(!!pair.atk) + Number(!!pair.def), 0);
      const takeRefill = this._estimateRefillResources(this.hand.length + tableCardCount);
      const defendRefill = this._estimateRefillResources(this.hand.length - plan.length);
      const drawTrumpWeight = trumpsInHand <= 1 ? 1.8 : trumpsInHand <= 3 ? 1.25 : 0.75;
      const refillValue = outcome => outcome.expectedTrumpDraws * drawTrumpWeight
        + outcome.probabilityAtLeastOneTrump * 0.35;
      defenseCost -= refillValue(defendRefill);
      // Taking cards leaves less room to replenish and may also forfeit the
      // face-up trump; include that lost future resource in its effective cost.
      const takeRefillValue = refillValue(takeRefill);
      // Taking is a strategic option, not a failure state: the expert may keep
      // its strong cards and collect matching ranks from the visible table.
      let takeCost = 6.5 + plan.length * 1.2 - this._takeCollectionValue() - takeRefillValue;
      if (this.level >= 3 && this.deckLeft <= Math.ceil((Number(this.s.deckSize) || 36) / 2)) {
        // Taking cards is especially costly when the expert is already behind
        // on hand size: it extends the game while the opponent is closer to an
        // empty hand. Don't let rank-collection bonuses hide that race.
        const handDisadvantage = Math.max(0, this.hand.length - this.playerHandSize);
        takeCost += handDisadvantage * (this.deckLeft === 0 ? 2.4 : 1.6);
      }
      if (this.playerHandSize <= 2) takeCost += 2.4;
      if (this.hand.length <= 2) takeCost += 1.5;
      if (defenseCost > takeCost) return { type: 'take' };
    }

    const first = plan[0];
    const pairIdx = r.table.findIndex(p => p.atk === first.atk);
    return { type: 'defense', card: first.def, pairIdx };
  }
}