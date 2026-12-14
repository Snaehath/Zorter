// Lets the search box on Home hand its query to the Search screen, which runs
// it on open. One window, one pending query, read once.
let pending: string | null = null;

export function handOffSearch(query: string): void {
  pending = query.trim() || null;
}

export function takeSearch(): string | null {
  const q = pending;
  pending = null;
  return q;
}
