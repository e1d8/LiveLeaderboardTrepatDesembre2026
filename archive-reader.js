import { decodePublicResults } from './public-results.js?v=1';

export async function readArchivedResults() {
  const response = await fetch(new URL('./resultats-2026-12-12.json', import.meta.url));
  if (!response.ok) throw new Error('No s’ha pogut llegir el fitxer de resultats.');

  const archive = await response.json();
  const publishedAt = Date.parse(archive.publishedAt);
  return decodePublicResults({ ...archive, publishedAt: { toMillis: () => publishedAt } });
}
