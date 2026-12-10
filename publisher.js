import { firebaseProjectId, openPublisherFirestore } from './firestore-client.js?v=2';
import { createScoring, eventId } from './scoring.js?v=2';
import { makePublication, prepareRankings, readParticipant, readPublicationBaseline } from './results-reader.js?v=2';

const interval = 5 * 60_000;
const lockName = 'trepat-publication-' + firebaseProjectId + '-' + eventId;
const stoppedKey = lockName + '-stopped';
const uncertainWriteErrors = ['aborted', 'cancelled', 'deadline-exceeded', 'internal', 'unknown', 'unavailable'];

export function createPublisher({ onStatus, onRankings }) {
  let lockRequest;
  let session;
  let pageActive = true;

  function idle(phase, detail = '') {
    onStatus({ phase, detail, canRetry: phase === 'blocked' || phase === 'error', canResume: phase === 'stopped' });
  }

  function start() {
    if (lockRequest || !pageActive) return;
    if (!navigator.locks || !globalThis.crypto?.subtle) {
      idle('unsupported', 'Obri LiveLeaderboard en un navegador compatible, per HTTPS o amb localhost.');
      return;
    }

    idle('starting');
    lockRequest = navigator.locks.request(lockName, { ifAvailable: true }, async lock => {
      if (!pageActive) return;
      if (localStorage.getItem(stoppedKey) === 'yes') {
        idle('stopped');
        return;
      }
      if (!lock) {
        idle('blocked');
        return;
      }

      session = createPublishingSession({ onStatus, onRankings });
      try {
        await session.run();
      } finally {
        session = undefined;
      }
    }).catch(error => {
      if (pageActive) idle('error', error.message);
    }).finally(() => {
      lockRequest = undefined;
    });
  }

  function retry() {
    if (lockRequest) void lockRequest.then(start);
    else start();
  }

  function resume() {
    try {
      localStorage.removeItem(stoppedKey);
      retry();
    } catch (error) {
      idle('error', error.message);
    }
  }

  window.addEventListener('pagehide', () => {
    pageActive = false;
    session?.stop();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    pageActive = true;
    retry();
  });

  return { start, retry, resume, finish: () => session?.finish() };
}

function createPublishingSession({ onStatus, onRankings }) {
  let participants = new Map();
  let scoring;
  let participantStatus = 'initial';
  let scoringStatus = 'initial';
  let participantIssue = '';
  let scoringIssue = '';
  let revision = 0;
  let publishedRevision = -1;
  let syncEpoch = 0;
  let prepared;
  let renderedRevision = -1;
  let lastChangeAt;
  let lastCycleAt;
  let lastPublishedAt;
  let lastHash;
  let nextCycleAt;
  let timer;
  let timerDeadline;
  let inFlight;
  let stopped = false;
  let initializing = true;
  let reconciliationNeeded = false;
  let queued = false;
  let outcome = 'waiting';
  let detail = '';
  let client;
  const releases = [];
  let release;
  const sessionEnded = new Promise(resolve => { release = resolve; });

  function ready() {
    return !stopped && navigator.onLine !== false && participantStatus === 'ready' && scoringStatus === 'ready';
  }

  function phase() {
    if (stopped) return outcome;
    if (navigator.onLine === false || participantStatus === 'cache' || scoringStatus === 'cache') return 'offline';
    if (participantIssue || scoringIssue || outcome === 'error') return 'error';
    if (!ready()) return 'sync';
    if (inFlight) return outcome;
    if (publishedRevision !== revision) return 'pending';
    return outcome;
  }

  function notify() {
    onStatus({
      phase: phase(),
      detail: detail || participantIssue || scoringIssue,
      participantStatus,
      scoringStatus,
      synchronized: ready(),
      participantCount: participantStatus === 'initial' ? null : participants.size,
      pending: publishedRevision !== revision,
      lastChangeAt,
      lastCycleAt,
      lastPublishedAt,
      nextCycleAt: stopped ? null : nextCycleAt,
      canFinish: ready() && !inFlight,
      canResume: stopped && outcome === 'stopped',
      canRetry: stopped && outcome === 'error'
    });
  }

  function queueWork() {
    if (queued || stopped) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (stopped) return;
      if (ready() && renderedRevision !== revision) {
        try {
          const { rankings } = getPreparedRankings();
          renderedRevision = revision;
          onRankings(rankings);
        } catch (error) {
          outcome = 'error';
          detail = 'No s’ha pogut calcular la classificació. ' + error.message;
        }
      }
      notify();
      schedule();
    });
  }

  function getPreparedRankings() {
    if (prepared?.revision !== revision) {
      prepared = { ...prepareRankings(participants.values(), scoring), revision };
    }
    return prepared;
  }

  function markChange() {
    revision += 1;
    lastChangeAt = Date.now();
  }

  function snapshotStatus(snapshot) {
    if (snapshot.metadata.hasPendingWrites) return 'pending';
    return snapshot.metadata.fromCache ? 'cache' : 'ready';
  }

  function updateParticipants(snapshot) {
    if (stopped) return;
    const previousStatus = participantStatus;
    participantStatus = snapshotStatus(snapshot);
    if (participantStatus !== 'ready') {
      if (previousStatus === 'ready') syncEpoch += 1;
      queueWork();
      return;
    }

    try {
      const changes = previousStatus === 'ready' ? snapshot.docChanges() : null;
      if (!changes || changes.length) {
        const next = changes ? new Map(participants) : new Map();
        if (changes) {
          for (const { type, doc } of changes) {
            if (type === 'removed') next.delete(doc.id);
            else next.set(doc.id, readParticipant(doc));
          }
        } else {
          for (const doc of snapshot.docs) next.set(doc.id, readParticipant(doc));
        }

        if (next.size !== participants.size || Array.from(next).some(([id, entry]) =>
          JSON.stringify(entry) !== JSON.stringify(participants.get(id)))) {
          participants = next;
          markChange();
        }
      }
      participantIssue = '';
    } catch (error) {
      participantStatus = 'invalid';
      participantIssue = error.message;
      syncEpoch += 1;
    }
    queueWork();
  }

  function updateScoring(snapshot) {
    if (stopped) return;
    const previousStatus = scoringStatus;
    scoringStatus = snapshotStatus(snapshot);
    if (scoringStatus !== 'ready') {
      if (previousStatus === 'ready') syncEpoch += 1;
      queueWork();
      return;
    }

    try {
      const updated = createScoring(snapshot.data()?.scoringJson);
      if (updated.scoringJson !== scoring?.scoringJson) {
        scoring = updated;
        markChange();
      }
      scoringIssue = '';
    } catch {
      scoringStatus = 'invalid';
      scoringIssue = 'La configuració de puntuació és incompleta o incorrecta.';
      syncEpoch += 1;
    }
    queueWork();
  }

  function clearTimer() {
    clearTimeout(timer);
    timer = undefined;
    timerDeadline = undefined;
  }

  function schedule() {
    if (inFlight || stopped || nextCycleAt == null) return;
    const wait = nextCycleAt - Date.now();
    if (wait <= 0 && !ready()) {
      clearTimer();
      return;
    }
    if (timerDeadline === nextCycleAt) return;
    clearTimer();
    timerDeadline = nextCycleAt;
    timer = setTimeout(() => {
      clearTimer();
      if (ready()) beginCycle(false);
      else notify();
    }, Math.max(wait, 0));
  }

  function updateBaseline({ hash, publishedAt }) {
    lastHash = hash;
    lastPublishedAt = publishedAt;
  }

  function beginCycle(final) {
    if (!ready() || inFlight) return;
    const deadline = nextCycleAt;
    clearTimer();
    lastCycleAt = Date.now();
    if (deadline <= lastCycleAt) {
      const intervals = Math.floor((lastCycleAt - deadline) / interval) + 1;
      nextCycleAt = deadline + intervals * interval;
    }
    const epoch = syncEpoch;
    inFlight = Promise.resolve().then(() => cycle(final, epoch)).finally(() => {
      inFlight = undefined;
      if (stopped) release();
      else queueWork();
    });
    notify();

    async function cycle(isFinal, startedEpoch) {
      const canPublish = () => ready() && syncEpoch === startedEpoch;
      try {
        outcome = 'calculating';
        detail = '';
        notify();

        if (reconciliationNeeded) {
          updateBaseline(await readPublicationBaseline(await client.readPublication()));
          reconciliationNeeded = false;
        }
        if (!canPublish()) {
          if (!isFinal) nextCycleAt = deadline;
          outcome = 'waiting';
          return;
        }

        const captured = revision;
        if (publishedRevision !== captured) {
          const publication = await makePublication(getPreparedRankings().rows, scoring);
          if (!canPublish()) {
            if (!isFinal) nextCycleAt = deadline;
            outcome = 'waiting';
            return;
          }
          if (publication.contentHash !== lastHash) {
            if (!isFinal && lastPublishedAt != null && Date.now() < lastPublishedAt + interval) {
              nextCycleAt = lastPublishedAt + interval;
              outcome = 'waiting';
              return;
            }

            try {
              outcome = 'writing';
              notify();
              await client.writePublication(publication);
              if (stopped) return;
            } catch (error) {
              reconciliationNeeded = uncertainWriteErrors.includes(error.code);
              throw error;
            }

            lastHash = publication.contentHash;
            lastPublishedAt = Date.now();
            nextCycleAt = Math.max(nextCycleAt, lastPublishedAt + interval);
            outcome = 'published';
          } else {
            outcome = 'unchanged';
          }
          publishedRevision = captured;
        } else {
          outcome = 'unchanged';
        }

        if (isFinal && !stopped) {
          if (captured !== revision || !canPublish()) {
            detail = 'Han arribat canvis o s’ha interromput la sincronització. Torna a confirmar la publicació final.';
            return;
          }
          localStorage.setItem(stoppedKey, 'yes');
          stop('stopped');
        }
      } catch (error) {
        if (!stopped) {
          outcome = 'error';
          detail = 'No s’ha completat la publicació. ' + error.message;
        }
      }
    }
  }

  function connectionChanged(event) {
    if (event.type === 'offline') syncEpoch += 1;
    queueWork();
  }

  function recoverOverdueCycle() {
    if (document.visibilityState === 'visible' && nextCycleAt <= Date.now()) {
      clearTimer();
      queueWork();
    }
  }

  function listenerFailed(stream, error) {
    if (stopped) return;
    if (stream === 'participants') participantStatus = 'error';
    else scoringStatus = 'error';
    syncEpoch += 1;
    stop('error', 'S’ha interromput una subscripció. ' + error.message);
  }

  function stop(result = 'waiting', message = '') {
    if (stopped) return;
    stopped = true;
    outcome = result;
    detail = message;
    clearTimer();
    for (const dispose of releases) dispose();
    if (result === 'stopped') {
      participantStatus = 'stopped';
      scoringStatus = 'stopped';
    }
    notify();
    if (!initializing && !inFlight) release();
  }

  async function run() {
    try {
      notify();
      client = await openPublisherFirestore();
      if (stopped) return;
      const baseline = await readPublicationBaseline(await client.readPublication());
      if (stopped) return;
      updateBaseline(baseline);
      nextCycleAt = lastPublishedAt == null ? Date.now() : lastPublishedAt + interval;

      releases.push(client.listenParticipants(updateParticipants, error => listenerFailed('participants', error)));
      releases.push(client.listenScoring(updateScoring, error => listenerFailed('scoring', error)));
      window.addEventListener('online', connectionChanged);
      window.addEventListener('offline', connectionChanged);
      document.addEventListener('visibilitychange', recoverOverdueCycle);
      releases.push(() => {
        window.removeEventListener('online', connectionChanged);
        window.removeEventListener('offline', connectionChanged);
        document.removeEventListener('visibilitychange', recoverOverdueCycle);
      });
      queueWork();
    } catch (error) {
      stop('error', 'No s’ha pogut iniciar la publicació. ' + error.message);
    } finally {
      initializing = false;
      if (stopped && !inFlight) release();
    }
    return sessionEnded;
  }

  return { run, stop, finish: () => beginCycle(true) };
}
