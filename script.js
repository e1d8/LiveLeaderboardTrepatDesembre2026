import { createPublisher } from './publisher.js?v=1';
import { hasRankings, setStatus, showRankings } from './ranking-view.js?v=1';

const integer = new Intl.NumberFormat('ca-ES', { useGrouping: 'always' });
const publicationDialog = document.getElementById('publication-dialog');
const connectionIndicator = document.getElementById('connection-indicator');
const publicationIds = ['phase', 'detail', 'count', 'pending', 'participants', 'scoring', 'sync',
  'change', 'cycle', 'last', 'next', 'retry', 'resume', 'finish'];
const publicationFields = Object.fromEntries(publicationIds.map(id => [id, document.getElementById('publication-' + id)]));
const dateFormat = new Intl.DateTimeFormat('ca-ES', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Madrid'
});
const phases = {
  starting: 'S’està iniciant la publicació…',
  sync: 'S’estan sincronitzant les dades…',
  offline: 'A l’espera de dades confirmades pel servidor',
  waiting: 'Esperant el pròxim cicle',
  pending: 'Hi ha canvis pendents de publicar',
  calculating: 'S’està calculant la classificació…',
  writing: 'S’està publicant la classificació…',
  published: 'Classificació publicada',
  unchanged: 'L’últim cicle no tenia canvis',
  blocked: 'El publicador està actiu en una altra pestanya',
  error: 'Error de publicació o de sincronització',
  unsupported: 'El navegador no pot activar el publicador',
  stopped: 'Publicació aturada'
};
const streams = {
  initial: 'Inicialitzant', ready: 'Confirmada', cache: 'Dades de la memòria cau',
  pending: 'A l’espera de confirmació', invalid: 'Dades incorrectes', error: 'Error', stopped: 'Aturada'
};

let latestStatus = {};
let hasSynchronized = false;
let countdownTimer;

function showDate(value) {
  return value == null ? '—' : dateFormat.format(value);
}

function renderCountdown() {
  const { nextCycleAt } = latestStatus;
  if (nextCycleAt == null) {
    publicationFields.next.textContent = '—';
    return;
  }
  const remaining = Math.max(0, Math.ceil((nextCycleAt - Date.now()) / 1000));
  publicationFields.next.textContent = remaining === 0 && !latestStatus.synchronized
    ? 'A l’espera de sincronització'
    : Math.floor(remaining / 60) + ' min ' + String(remaining % 60).padStart(2, '0') + ' s';
}

function renderPublicationStatus() {
  const state = latestStatus;
  const phase = phases[state.phase] ?? phases.starting;
  if (publicationFields.phase.textContent !== phase) publicationFields.phase.textContent = phase;

  publicationFields.detail.textContent = state.detail ?? '';
  publicationFields.detail.hidden = !state.detail;
  publicationFields.count.textContent = state.participantCount == null ? '—' : integer.format(state.participantCount);
  publicationFields.pending.textContent = state.pending == null ? '—' : state.pending ? 'Sí' : 'No';
  publicationFields.participants.textContent = streams[state.participantStatus] ?? '—';
  publicationFields.scoring.textContent = streams[state.scoringStatus] ?? '—';
  publicationFields.sync.textContent = state.synchronized ? 'Confirmada pel servidor'
    : state.phase === 'stopped' ? 'Aturada' : state.synchronized === false ? 'Pendent de confirmar' : '—';
  publicationFields.change.textContent = showDate(state.lastChangeAt);
  publicationFields.cycle.textContent = showDate(state.lastCycleAt);
  publicationFields.last.textContent = showDate(state.lastPublishedAt);
  publicationFields.retry.hidden = !state.canRetry;
  publicationFields.resume.hidden = !state.canResume;
  publicationFields.finish.hidden = state.canResume || state.canRetry || state.phase === 'unsupported';
  publicationFields.finish.disabled = !state.canFinish;
  renderCountdown();
}

const publisher = createPublisher({
  onStatus(state) {
    latestStatus = state;
    hasSynchronized ||= state.synchronized === true;
    connectionIndicator.hidden = !(state.phase === 'offline' && (hasSynchronized || navigator.onLine === false));
    if (publicationDialog.open) renderPublicationStatus();
    if (!hasRankings()) {
      const unavailable = ['error', 'unsupported', 'blocked', 'stopped'].includes(state.phase);
      const message = unavailable ? 'Classificació no disponible.' : 'S’estan carregant els resultats…';
      setStatus(message, unavailable ? 'error' : 'loading');
    }
  },
  onRankings: showRankings
});

function openPublicationDialog() {
  renderPublicationStatus();
  publicationDialog.showModal();
  clearInterval(countdownTimer);
  countdownTimer = setInterval(renderCountdown, 1000);
}

document.addEventListener('click', event => {
  if (!publicationDialog.open && !publicationDialog.contains(event.target)) openPublicationDialog();
});
document.addEventListener('keydown', event => {
  if (!publicationDialog.open && event.key === 'Enter' && !event.repeat &&
      (event.target === document.body || event.target === document.documentElement)) {
    openPublicationDialog();
  }
});
publicationDialog.addEventListener('close', () => {
  if (!publicationDialog.open) clearInterval(countdownTimer);
});
publicationFields.retry.addEventListener('click', publisher.retry);
publicationFields.resume.addEventListener('click', publisher.resume);
publicationFields.finish.addEventListener('click', publisher.finish);

publisher.start();
