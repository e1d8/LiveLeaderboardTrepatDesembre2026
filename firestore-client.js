import { firebaseConfig } from './firebase-config.js?v=1';
import { eventId } from './scoring.js?v=1';
import { publicResultsPath } from './public-results.js?v=1';

export const firebaseProjectId = firebaseConfig.projectId;

let connection;

export function openPublisherFirestore() {
  connection ??= connect().catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}

async function connect() {
  const [{ initializeApp, getApps }, realtime, lite] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore-lite.js')
  ]);
  const app = getApps().find(candidate => candidate.name === eventId) ?? initializeApp(firebaseConfig, eventId);
  const realtimeDb = realtime.getFirestore(app);
  const liteDb = lite.getFirestore(app);
  const current = lite.doc(liteDb, ...publicResultsPath);
  const metadata = { includeMetadataChanges: true };

  return {
    listenParticipants: (next, failed) =>
      realtime.onSnapshot(realtime.collection(realtimeDb, 'events', eventId, 'participants'), metadata, next, failed),
    listenScoring: (next, failed) =>
      realtime.onSnapshot(realtime.doc(realtimeDb, 'events', eventId), metadata, next, failed),
    readPublication: async () => (await lite.getDoc(current)).data() ?? null,
    writePublication: data => lite.setDoc(current, { ...data, publishedAt: lite.serverTimestamp() })
  };
}
