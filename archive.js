import { readArchivedResults } from './archive-reader.js?v=1';
import { groupRankings } from './results-reader.js?v=3';
import { setStatus, showRankings } from './ranking-view.js?v=1';

setStatus('S’està carregant la classificació final…', 'loading');
try {
  const { participants } = await readArchivedResults();
  showRankings(groupRankings(participants));
} catch {
  setStatus('No s’ha pogut carregar l’arxiu de resultats. Recarrega la pàgina per tornar-ho a provar.', 'error');
}
