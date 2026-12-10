export const eventId = 'trepat-open-2026';
export const blockCount = 30;

export function createScoring(scoringJson) {
  if (typeof scoringJson !== 'string') throw new Error('Falta el camp scoringJson.');
  const config = JSON.parse(scoringJson);
  if (!config || typeof config.flashEnabled !== 'boolean' || !Array.isArray(config.blocks) ||
      config.blocks.length !== blockCount || !config.blocks.every(validPoints) ||
      !Number.isSafeInteger(config.blocks.reduce((sum, [, flash]) => sum + flash, 0))) {
    throw new Error('La configuració de puntuació no és vàlida.');
  }
  const { flashEnabled, blocks } = config;

  function pointsFor(block, outcome) {
    const points = blocks[block - 1];
    if (!points || (outcome !== 'regular' && outcome !== 'flash')) return 0;
    return points[flashEnabled && outcome === 'flash' ? 1 : 0];
  }

  function total(results) {
    return blocks.reduce((sum, _, index) => sum + pointsFor(index + 1, results[index + 1]), 0);
  }

  return { flashEnabled, pointsFor, total, scoringJson: JSON.stringify({ flashEnabled, blocks }) };
}

function validPoints(pair) {
  if (!Array.isArray(pair) || pair.length !== 2) return false;
  const [regular, flash] = pair;
  return Number.isSafeInteger(regular) && Number.isSafeInteger(flash) && regular > 0 && flash >= regular;
}
