/**
 * Bookkeeping for chat mode, so a response that never arrives over the
 * realtime channel is still fetched.
 *
 * `syncedSeq` is the highest seq up to which the server has been asked:
 * everything at or below it was either rendered with the page or returned by
 * a range fetch. `pending` holds seqs that arrived live above it without the
 * ones in between.
 *
 * This rests on how seqs are assigned (lib/repositories/prisma/response.ts):
 * under a row lock on the thread, so once seq N exists every lower seq is
 * already committed. A fetch made after seeing N therefore settles everything
 * below N; a seq it does not return is hidden or deleted.
 */

export interface ChatSyncState {
  syncedSeq: number;
  /** Seqs received live above `syncedSeq`, ascending, without duplicates */
  pending: number[];
}

interface HasSeq {
  seq: number;
}

export function createSyncState(syncedSeq: number): ChatSyncState {
  return { syncedSeq, pending: [] };
}

/** Move `syncedSeq` up through pending seqs that directly follow it */
function advance(syncedSeq: number, pending: number[]): ChatSyncState {
  let next = syncedSeq;
  const rest = pending.filter((seq) => seq > next);
  while (rest.length > 0 && rest[0] === next + 1) {
    next = rest.shift()!;
  }
  return { syncedSeq: next, pending: rest };
}

/** Record a response that arrived over the realtime channel */
export function noteLiveSeq(state: ChatSyncState, seq: number): ChatSyncState {
  if (seq <= state.syncedSeq || state.pending.includes(seq)) {
    return state;
  }
  const pending = [...state.pending, seq].sort((a, b) => a - b);
  return advance(state.syncedSeq, pending);
}

/** Record that a fetch has covered everything up to `upTo` */
export function markSynced(state: ChatSyncState, upTo: number): ChatSyncState {
  return advance(Math.max(state.syncedSeq, upTo), state.pending);
}

/** True when a live response arrived without the ones before it */
export function hasGap(state: ChatSyncState): boolean {
  return state.pending.length > 0;
}

/** Highest seq received live but not yet covered, 0 when there is none */
export function maxPendingSeq(state: ChatSyncState): number {
  return state.pending.length > 0 ? state.pending[state.pending.length - 1] : 0;
}

/**
 * Where syncing starts for a freshly rendered page.
 *
 * An unfiltered "recent"/"all" view shows the tail of the thread, so the last
 * response on screen is what has really been covered (the first sync picks up
 * anything written while the page was rendering). A range view or an active
 * filter leaves responses out on purpose, so those start from the thread's
 * last seq instead of refetching what was left out.
 */
export function getInitialSyncedSeq(
  currentView: string,
  filtered: boolean,
  lastSeq: number,
  responses: HasSeq[]
): number {
  const displayed = responses.reduce((max, r) => (r.seq > max ? r.seq : max), 0);
  const showsTail = !filtered && (currentView === "recent" || currentView === "all");
  return showsTail ? displayed : Math.max(lastSeq, displayed);
}

/**
 * Add incoming responses to the list in seq order, skipping ones already
 * there. Returns `prev` itself when nothing was added.
 */
export function mergeResponses<T extends { id: string; seq: number }>(
  prev: T[],
  incoming: T[]
): T[] {
  const seen = new Set(prev.map((r) => r.id));
  const toAdd: T[] = [];
  for (const response of incoming) {
    if (!seen.has(response.id)) {
      seen.add(response.id);
      toAdd.push(response);
    }
  }
  if (toAdd.length === 0) return prev;
  return [...prev, ...toAdd].sort((a, b) => a.seq - b.seq);
}
