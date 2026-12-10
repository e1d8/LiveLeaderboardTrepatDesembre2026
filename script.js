import { categoryLabels } from './results-reader.js?v=2';
import { createPublisher } from './publisher.js?v=1';

const slideDuration = 12_000;
const categories = Object.keys(categoryLabels);
const integer = new Intl.NumberFormat('ca-ES', { useGrouping: 'always' });
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const stage = document.getElementById('stage');
const slide = document.getElementById('slide');
const table = slide.querySelector('.ranking');
const rankingRow = document.getElementById('ranking-row');
const emptyRow = document.getElementById('empty-row');
const dataStatus = document.getElementById('data-status');
const board = stage.parentElement;

let rankings;
let pages;
let categoryIndex = 0;
let pageIndex = 0;
let leaving = false;
let layoutPending = false;
let layoutFrame = 0;

function createRows(participants) {
  const rows = document.createDocumentFragment();
  for (const { position, name, total } of participants) {
    const row = rankingRow.content.firstElementChild.cloneNode(true);
    const rank = row.querySelector('.rank-position');
    rank.textContent = integer.format(position);
    rank.toggleAttribute('data-leading', position === 1);
    row.querySelector('.participant-name').textContent = name;
    row.querySelector('.rank-points').textContent = integer.format(total);
    rows.append(row);
  }
  return rows;
}

function paginate(measurement, category, availableHeight) {
  const participants = rankings[category];
  if (participants.length === 0) return [[]];

  const body = measurement.tBodies[0];
  measurement.querySelector('.category-name').textContent = categoryLabels[category];
  measurement.querySelector('.page-number').textContent = `Pàgina ${participants.length} de ${participants.length}`;
  body.replaceChildren(createRows(participants));

  // Measure wrapped names with the same width, fonts and columns as the visible table.
  const rowsHeight = availableHeight - measurement.caption.getBoundingClientRect().height
    - measurement.tHead.getBoundingClientRect().height;
  const sections = [];
  let start = 0;
  let height = 0;

  for (const [index, row] of Array.from(body.rows).entries()) {
    const rowHeight = row.getBoundingClientRect().height;
    if (index > start && height + rowHeight > rowsHeight) {
      sections.push(participants.slice(start, index));
      start = index;
      height = 0;
    }
    height += rowHeight;
  }

  sections.push(participants.slice(start));
  return sections;
}

function renderSlide() {
  const category = categories[categoryIndex];
  const categoryPages = pages[categoryIndex];
  const participants = categoryPages[pageIndex];
  const pageNumber = table.querySelector('.page-number');
  const body = table.tBodies[0];

  table.querySelector('.category-name').textContent = categoryLabels[category];
  pageNumber.textContent = `Pàgina ${integer.format(pageIndex + 1)} de ${integer.format(categoryPages.length)}`;
  pageNumber.hidden = categoryPages.length === 1;
  table.tHead.hidden = participants.length === 0;

  if (participants.length > 0) {
    body.replaceChildren(createRows(participants));
  } else {
    const row = emptyRow.content.firstElementChild.cloneNode(true);
    row.firstElementChild.textContent = category === 'general'
      ? 'Encara no hi ha participants.'
      : 'Encara no hi ha participants en esta categoria.';
    body.replaceChildren(row);
  }

  slide.hidden = false;
}

function updateLayout() {
  layoutPending = false;
  const firstDorsal = pages?.[categoryIndex][pageIndex][0]?.dorsal;
  const availableHeight = stage.getBoundingClientRect().height;
  const measurement = table.cloneNode(true);
  measurement.classList.add('measurement');
  measurement.setAttribute('aria-hidden', 'true');
  measurement.tHead.hidden = false;
  measurement.querySelector('.page-number').hidden = false;
  stage.append(measurement);
  pages = categories.map(category => paginate(measurement, category, availableHeight));
  measurement.remove();

  const categoryPages = pages[categoryIndex];
  const anchoredPage = categoryPages.findIndex(page => page.some(entry => entry.dorsal === firstDorsal));
  pageIndex = anchoredPage >= 0 ? anchoredPage : Math.min(pageIndex, categoryPages.length - 1);

  const firstSlide = slide.hidden;
  renderSlide();
  if (firstSlide) void enterSlide();
}

function queueLayout() {
  if (!rankings) return;
  layoutPending = true;
  if (leaving || layoutFrame) return;

  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0;
    if (layoutPending && !leaving) updateLayout();
  });
}

async function animateSlide(keyframes, duration) {
  if (reducedMotion.matches || typeof slide.animate !== 'function') return;

  const animation = slide.animate(keyframes, {
    duration,
    easing: 'cubic-bezier(.22, .61, .36, 1)',
    fill: 'both'
  });
  await animation.finished;
  animation.cancel();
}

async function enterSlide() {
  await animateSlide([
    { opacity: 0, transform: 'translateY(.55rem)' },
    { opacity: 1, transform: 'none' }
  ], 280);
  setTimeout(advanceSlide, slideDuration);
}

async function advanceSlide() {
  leaving = true;
  await animateSlide([
    { opacity: 1, transform: 'none' },
    { opacity: 0, transform: 'translateY(-.45rem)' }
  ], 200);

  pageIndex += 1;
  if (pageIndex >= pages[categoryIndex].length) {
    categoryIndex = (categoryIndex + 1) % categories.length;
    pageIndex = 0;
  }

  leaving = false;
  if (layoutPending) updateLayout();
  else renderSlide();
  await enterSlide();
}

function setStatus(message, state) {
  dataStatus.textContent = message;
  dataStatus.dataset.state = state;
}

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
    if (!rankings) {
      const unavailable = ['error', 'unsupported', 'blocked', 'stopped'].includes(state.phase);
      const message = unavailable ? 'Classificació no disponible.' : 'S’estan carregant els resultats…';
      setStatus(message, unavailable ? 'error' : 'loading');
    }
  },
  onRankings(values) {
    rankings = values;
    board.dataset.ready = '';
    setStatus('', 'ready');
    queueLayout();
  }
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

new ResizeObserver(queueLayout).observe(stage);
document.fonts.addEventListener('loadingdone', queueLayout);
publisher.start();
