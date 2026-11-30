// Pure probability helpers used by the expert's short-horizon decision planner.
// No deck order or hidden card identity is read: draws are estimated from the
// unseen-card pool, with the opponent's unknown hand size removed from stock.
export function hypergeometricChanceAtLeastOne(population, successes, draws) {
  const n = Math.max(0, Math.floor(population));
  const k = Math.max(0, Math.min(n, Math.floor(successes)));
  const d = Math.max(0, Math.min(n, Math.floor(draws)));
  if (!d || !k) return 0;
  if (d > n - k) return 1;
  let noSuccess = 1;
  for (let i = 0; i < d; i++) noSuccess *= (n - k - i) / (n - i);
  return 1 - noSuccess;
}

/**
 * Estimate what the CPU may pick up during next-round refill. Turn order is
 * caller supplied (attacker refills first); a still-available face-up trump is
 * treated as certain only if the draw window reaches the end of hidden stock.
 */
export function estimateRefillResources({
  unseenCards = [],
  hiddenOpponentCards = 0,
  stockCount = 0,
  opponentDraws = 0,
  cpuCardsAfterAction = 0,
  handTarget = 6,
  trumpSuit,
  faceUpTrumpAvailable = false,
  faceUpTrumpSuit = null,
} = {}) {
  const n = unseenCards.length;
  const hidden = Math.max(0, Math.min(n, Math.floor(hiddenOpponentCards)));
  const stock = Math.max(0, Math.min(Math.floor(stockCount), n - hidden));
  const firstDraws = Math.min(stock, Math.max(0, Math.floor(opponentDraws)));
  const cpuNeed = Math.max(0, Math.floor(handTarget - cpuCardsAfterAction));
  const hiddenStockLeft = Math.max(0, stock - firstDraws);
  const hiddenCpuDraws = Math.min(hiddenStockLeft, cpuNeed);
  const reachesFaceUpTrump = faceUpTrumpAvailable && faceUpTrumpSuit === trumpSuit &&
    cpuNeed > hiddenCpuDraws && firstDraws + hiddenCpuDraws >= stock;
  const exposedTrumpDrawn = reachesFaceUpTrump ? 1 : 0;
  const cpuDraws = hiddenCpuDraws + exposedTrumpDrawn;
  const trumpCount = unseenCards.reduce((count, card) => count + (card.suit === trumpSuit ? 1 : 0), 0);
  const expectedTrumpDraws = n ? hiddenCpuDraws * trumpCount / n : 0;
  const probabilityAtLeastOneTrump = reachesFaceUpTrump ? 1
    : hypergeometricChanceAtLeastOne(n, trumpCount, hiddenCpuDraws);
  return {
    opponentDraws: firstDraws,
    cpuDraws,
    expectedTrumpDraws: expectedTrumpDraws + exposedTrumpDrawn,
    probabilityAtLeastOneTrump,
    exposedTrumpDrawn,
  };
}
