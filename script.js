import { ConfigurationError } from './firestore-client.js';
import { categoryLabels, readRankings } from './results-reader.js';

const slideDuration = 12_000;
const refreshInterval = 5 * 60_000;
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
let refreshing = false;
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

async function refreshRankings() {
  if (refreshing) return;
  refreshing = true;

  try {
    rankings = await readRankings();
    board.dataset.ready = '';
    setStatus('', 'ready');
  } catch (error) {
    if (rankings) {
      setStatus('No s’han pogut actualitzar els resultats. Es mostra l’última classificació disponible.', 'error');
    } else {
      const message = error instanceof ConfigurationError ? error.message : 'No s’han pogut carregar els resultats.';
      setStatus(`${message} Es tornarà a provar automàticament.`, 'error');
    }
  } finally {
    refreshing = false;
    queueLayout();
  }
}

new ResizeObserver(queueLayout).observe(stage);
document.fonts.addEventListener('loadingdone', queueLayout);
setStatus('S’estan carregant els resultats…', 'loading');
setInterval(refreshRankings, refreshInterval);
void refreshRankings();
