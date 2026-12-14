import { blockCount } from './scoring.js?v=1';
import {
  decodePublicResults, descendingKey, isRecord, orderedParticipants, publicResultsSchemaVersion,
  rankParticipants, validParticipant
} from './public-results.js?v=1';

export const categoryLabels = {
  general: 'General',
  femeni: 'Femení',
  masculi: 'Masculí'
};

export function readParticipant(document) {
  const { dorsal, name, category, results: storedResults } = document.data();
  const participant = { dorsal, name, category, results: storedResults ?? {} };
  if (!validParticipant(participant, document.id)) {
    throw new Error('Les dades del dorçal ' + document.id + ' tenen un format incorrecte.');
  }
  return participant;
}

function summarizeParticipant(participant, scoring) {
  const { dorsal, results } = participant;
  let completed = 0;
  let flashes = 0;
  let hardest = 0;
  for (const [block, outcome] of Object.entries(results)) {
    completed += 1;
    if (outcome === 'flash') flashes += 1;
    hardest = Math.max(hardest, scoring.pointsFor(Number(block), 'regular'));
  }

  const total = scoring.total(results);
  const sortKey = [
    descendingKey(total, Number.MAX_SAFE_INTEGER, 16),
    descendingKey(completed, blockCount, 2),
    descendingKey(flashes, blockCount, 2),
    descendingKey(hardest, Number.MAX_SAFE_INTEGER, 16),
    dorsal.padStart(20, '0')
  ].join('.');

  return { ...participant, total, sortKey };
}

export function groupRankings(rows) {
  return {
    general: rankParticipants(rows),
    femeni: rankParticipants(rows.filter(entry => entry.category === categoryLabels.femeni)),
    masculi: rankParticipants(rows.filter(entry => entry.category === categoryLabels.masculi))
  };
}

export function prepareRankings(participants, scoring) {
  const rows = orderedParticipants(Array.from(participants, participant => summarizeParticipant(participant, scoring)));
  return { rows, rankings: groupRankings(rows) };
}

async function sha256(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function hashContent(content) {
  const canonical = JSON.stringify(content, (_, value) => isRecord(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    : value);
  return sha256(canonical);
}

export async function makePublication(rows, scoring) {
  const content = {
    schemaVersion: publicResultsSchemaVersion,
    scoringVersion: await sha256(scoring.scoringJson),
    scoringJson: scoring.scoringJson,
    flashEnabled: scoring.flashEnabled,
    participantCount: rows.length,
    participants: Object.fromEntries(rows.map(row => [row.dorsal, row]))
  };
  return { ...content, contentHash: await hashContent(content) };
}

export async function readPublicationBaseline(data) {
  if (!data) return { publishedAt: null, hash: null };
  const { publishedAt, contentHash, ...content } = data;
  const milliseconds = publishedAt?.toMillis?.();
  const time = Number.isFinite(milliseconds) ? milliseconds : null;
  try {
    decodePublicResults(data);
  } catch {
    return { publishedAt: time, hash: null };
  }
  return { publishedAt: time, hash: await hashContent(content) === contentHash ? contentHash : null };
}
