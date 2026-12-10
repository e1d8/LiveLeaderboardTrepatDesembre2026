import { loadScoring, openFirestore } from './firestore-client.js';
import { blockCount, eventId } from './scoring.js?v=1';

export const categoryLabels = {
  general: 'General',
  femeni: 'Femení',
  masculi: 'Masculí'
};

function compareResults(left, right) {
  return right.total - left.total ||
    right.completed - left.completed ||
    right.flashes - left.flashes ||
    right.hardest - left.hardest;
}

function summarizeParticipant({ dorsal, name, category, results: storedResults }, scoring) {
  const results = storedResults ?? {};
  let completed = 0;
  let flashes = 0;
  let hardest = 0;

  for (let block = 1; block <= blockCount; block += 1) {
    const outcome = results[block];
    if (outcome !== 'regular' && outcome !== 'flash') continue;

    completed += 1;
    if (outcome === 'flash') flashes += 1;
    hardest = Math.max(hardest, scoring.pointsFor(block, 'regular'));
  }

  return { dorsal, name, category, total: scoring.total(results), completed, flashes, hardest };
}

function assignPositions(participants) {
  let position = 0;
  return participants.map((participant, index) => {
    if (index === 0 || compareResults(participants[index - 1], participant) !== 0) {
      position = index + 1;
    }

    const { dorsal, name, total } = participant;
    return { position, dorsal, name, total };
  });
}

export async function readRankings(client) {
  client ??= await openFirestore();
  const scoring = await loadScoring(client);
  const { db, sdk } = client;
  const snapshot = await sdk.getDocs(sdk.collection(db, 'events', eventId, 'participants'));

  const participants = snapshot.docs
    .map(document => summarizeParticipant(document.data(), scoring))
    .sort((left, right) => compareResults(left, right) ||
      left.dorsal.length - right.dorsal.length ||
      left.dorsal.localeCompare(right.dorsal));

  return {
    general: assignPositions(participants),
    femeni: assignPositions(participants.filter(entry => entry.category === categoryLabels.femeni)),
    masculi: assignPositions(participants.filter(entry => entry.category === categoryLabels.masculi))
  };
}
