"use client";

import { useEffect, useRef, useCallback, useState } from "react";
import { getSubscriber, CHANNELS, EVENTS } from "@/lib/realtime";
import {
  createSyncState,
  noteLiveSeq,
  markSynced,
  hasGap,
  maxPendingSeq,
} from "@/lib/utils/chat-sync";

interface ResponseData {
  id: string;
  threadId: number;
  seq: number;
  username: string;
  authorId: string;
  userId: string | null;
  content: string;
  attachment: string | null;
  visible: boolean;
  deleted: boolean;
  createdAt: string;
}

interface UseChatModeResult {
  isConnected: boolean;
  error: Error | null;
  /** Fetch whatever the realtime channel has not delivered */
  sync: () => Promise<void>;
}

// A response that arrives ahead of the one before it usually just overtook it
// on the way; wait this long for the missing one before fetching it
const GAP_SYNC_DELAY = 300;
// Safety net for losses nothing else signals (a failed publish of the last
// response, a socket that looks open but is dead)
const SAFETY_SYNC_INTERVAL = 60000;
// Upper bound for "everything after"; seq never gets near it
const MAX_SEQ = 999999;

/**
 * Chat mode: show new responses as they are written.
 *
 * The realtime channel only makes responses appear quickly; it may drop,
 * reorder or miss them (reconnects, publish failures, deploys). What keeps
 * the list complete is `sync`, a range fetch from the last seq known to be
 * covered (see lib/utils/chat-sync). It runs after subscribing, on every
 * reconnection, when a live response arrives without the ones before it, when
 * the tab becomes visible or the network returns, once a minute, and whenever
 * the caller asks (after posting).
 *
 * @param enabled - Whether chat mode is enabled
 * @param boardId - Board ID for the range fetch
 * @param threadId - Thread ID to subscribe to
 * @param initialSyncedSeq - Seq the rendered page covers (getInitialSyncedSeq)
 * @param resetKey - Changes when the caller's response list is replaced by a
 *   fresh render; syncing starts over from `initialSyncedSeq`
 * @param onResponses - Receives live and fetched responses, possibly out of
 *   order and possibly already known; the caller merges them
 */
export function useChatMode(
  enabled: boolean,
  boardId: string,
  threadId: number,
  initialSyncedSeq: number,
  resetKey: unknown,
  onResponses: (responses: ResponseData[]) => void
): UseChatModeResult {
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const stateRef = useRef(createSyncState(initialSyncedSeq));
  // Bumped on reset so a fetch that started before it is discarded
  const generationRef = useRef(0);
  const enabledRef = useRef(enabled);
  const initialSyncedSeqRef = useRef(initialSyncedSeq);
  const onResponsesRef = useRef(onResponses);
  const syncingRef = useRef(false);
  const resyncRef = useRef(false);
  const gapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    enabledRef.current = enabled;
    initialSyncedSeqRef.current = initialSyncedSeq;
    onResponsesRef.current = onResponses;
  }, [enabled, initialSyncedSeq, onResponses]);

  // One fetch at a time; a request made meanwhile runs right after
  const sync = useCallback(async () => {
    if (!enabledRef.current) return;
    if (syncingRef.current) {
      resyncRef.current = true;
      return;
    }
    syncingRef.current = true;
    try {
      do {
        resyncRef.current = false;
        const generation = generationRef.current;
        const fromSeq = stateRef.current.syncedSeq + 1;
        // Seqs seen live before the fetch: everything below them is committed,
        // so the fetch settles the range up to the highest one
        const seenSeq = maxPendingSeq(stateRef.current);

        const res = await fetch(
          `/api/boards/${boardId}/threads/${threadId}/responses?startSeq=${fromSeq}&endSeq=${MAX_SEQ}`
        );
        if (!res.ok) break;
        const data: ResponseData[] = await res.json();
        if (generation !== generationRef.current) continue;

        // The API prepends the thread body (seq 0) to range results
        const fetched = data.filter((r) => r.seq >= fromSeq);
        if (fetched.length > 0 && enabledRef.current) {
          onResponsesRef.current(fetched);
        }
        const fetchedSeq = fetched.reduce((max, r) => Math.max(max, r.seq), 0);
        stateRef.current = markSynced(stateRef.current, Math.max(fetchedSeq, seenSeq));
      } while (resyncRef.current && enabledRef.current);
    } catch (err) {
      console.error("Failed to sync responses:", err);
    } finally {
      syncingRef.current = false;
    }
  }, [boardId, threadId]);

  // Start over when the thread or the caller's response list changes
  useEffect(() => {
    generationRef.current += 1;
    stateRef.current = createSyncState(initialSyncedSeqRef.current);
    if (syncingRef.current) resyncRef.current = true;
    void sync();
  }, [threadId, resetKey, sync]);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let subscribed = false;
    let subscriber: ReturnType<typeof getSubscriber>;
    try {
      subscriber = getSubscriber();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    const channel = CHANNELS.thread(threadId);

    const handleLive = (data: unknown) => {
      const response = data as ResponseData;
      onResponsesRef.current([response]);
      stateRef.current = noteLiveSeq(stateRef.current, response.seq);
      if (hasGap(stateRef.current) && !gapTimerRef.current) {
        gapTimerRef.current = setTimeout(() => {
          gapTimerRef.current = null;
          if (hasGap(stateRef.current)) void sync();
        }, GAP_SYNC_DELAY);
      }
    };

    // Subscribe first, then fetch, so nothing falls between the two
    const handleConnected = () => {
      if (cancelled) return;
      if (!subscribed) {
        subscriber.subscribe(channel, EVENTS.NEW_RESPONSE, handleLive);
        subscribed = true;
      }
      setError(null);
      setIsConnected(true);
      void sync();
    };

    const offConnectionChange = subscriber.onConnectionChange((connected) => {
      if (connected) {
        handleConnected();
      } else if (!cancelled) {
        setIsConnected(false);
      }
    });

    // The adapter keeps retrying on its own; a later success reaches
    // handleConnected through the connection listener
    subscriber
      .connect()
      .then(handleConnected)
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
        setIsConnected(false);
      });

    const handleVisibility = () => {
      if (document.visibilityState === "visible") void sync();
    };
    const handleOnline = () => {
      void sync();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);
    const safetyTimer = setInterval(() => {
      if (document.visibilityState === "visible") void sync();
    }, SAFETY_SYNC_INTERVAL);

    return () => {
      cancelled = true;
      offConnectionChange();
      // The connection is shared with presence tracking: leave it open
      if (subscribed) subscriber.unsubscribe(channel);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
      clearInterval(safetyTimer);
      if (gapTimerRef.current) {
        clearTimeout(gapTimerRef.current);
        gapTimerRef.current = null;
      }
      setIsConnected(false);
      setError(null);
    };
  }, [enabled, threadId, sync]);

  return {
    isConnected,
    error,
    sync,
  };
}
