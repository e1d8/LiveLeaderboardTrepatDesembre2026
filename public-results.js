import { blockCount, eventId } from './scoring.js?v=1';

export const publicResultsPath = ['events', eventId, 'publicResults', 'current'];
export const publicResultsSchemaVersion = 1;

const dorsalPattern = /^[1-9][0-9]{0,19}$/;
const sortKeyPattern = /^\d{16}\.\d{2}\.\d{2}\.\d{16}\.\d{20}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const categories = ['Femení', 'Masculí', 'Altre'];

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validParticipant({ dorsal, name, category, results }, key) {
  return dorsal === key && typeof dorsal === 'string' && dorsalPattern.test(dorsal) &&
    typeof name === 'string' && name.trim() === name && name.length >= 1 && Array.from(name).length <= 30 &&
    categories.includes(category) && isRecord(results) &&
    Object.entries(results).every(([block, outcome]) =>
      Number.isInteger(Number(block)) && Number(block) >= 1 && Number(block) <= blockCount &&
      String(Number(block)) === block && (outcome === 'flash' || outcome === 'regular'));
}

export function descendingKey(value, limit, width) {
  return String(limit - value).padStart(width, '0');
}

export function orderedParticipants(participants) {
  return [...participants].sort((left, right) => left.sortKey < right.sortKey ? -1 : Number(left.sortKey > right.sortKey));
}

export function rankParticipants(participants) {
  let previous;
  let position = 0;
  return participants.map((participant, index) => {
    const rank = participant.sortKey.slice(0, -21);
    if (rank !== previous) position = index + 1;
    previous = rank;
    return { ...participant, position };
  });
}

export function decodePublicResults(data) {
  const { schemaVersion, scoringVersion, scoringJson, publishedAt, flashEnabled, participantCount, contentHash } = data;
  const milliseconds = publishedAt?.toMillis?.();
  const invalid = 'La classificació publicada té un format incorrecte.';
  if (schemaVersion !== publicResultsSchemaVersion || !Number.isFinite(milliseconds) ||
      typeof flashEnabled !== 'boolean' || typeof scoringJson !== 'string' ||
      typeof scoringVersion !== 'string' || !hashPattern.test(scoringVersion) ||
      typeof contentHash !== 'string' || !hashPattern.test(contentHash) ||
      !isRecord(data.participants) || !Number.isSafeInteger(participantCount)) {
    throw new Error(invalid);
  }

  const participants = Object.entries(data.participants).map(([key, participant]) => {
    if (!isRecord(participant) || !validParticipant(participant, key) ||
        !Number.isSafeInteger(participant.total) || participant.total < 0 ||
        typeof participant.sortKey !== 'string' || !sortKeyPattern.test(participant.sortKey) ||
        !participant.sortKey.startsWith(descendingKey(participant.total, Number.MAX_SAFE_INTEGER, 16) + '.') ||
        !participant.sortKey.endsWith('.' + key.padStart(20, '0'))) {
      throw new Error(invalid);
    }
    const { dorsal, name, category, results, total, sortKey } = participant;
    return { dorsal, name, category, results, total, sortKey };
  });
  if (participants.length !== participantCount) throw new Error(invalid);

  return { participants: orderedParticipants(participants), flashEnabled, publishedAt: new Date(milliseconds) };
}

export async function readPublicResults({ db, sdk }) {
  const snapshot = await sdk.getDoc(sdk.doc(db, ...publicResultsPath));
  return snapshot.exists() ? decodePublicResults(snapshot.data()) : null;
}
