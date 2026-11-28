import {
  createSyncState,
  noteLiveSeq,
  markSynced,
  hasGap,
  maxPendingSeq,
  getInitialSyncedSeq,
  mergeResponses,
} from "@/lib/utils/chat-sync";

describe("chat-sync", () => {
  describe("noteLiveSeq", () => {
    it("advances when the next seq arrives", () => {
      const state = noteLiveSeq(createSyncState(792), 793);
      expect(state.syncedSeq).toBe(793);
      expect(hasGap(state)).toBe(false);
    });

    it("reports a gap when a seq is skipped", () => {
      const state = noteLiveSeq(createSyncState(792), 794);
      expect(state.syncedSeq).toBe(792);
      expect(hasGap(state)).toBe(true);
      expect(maxPendingSeq(state)).toBe(794);
    });

    it("closes the gap when the missing seq arrives late", () => {
      let state = noteLiveSeq(createSyncState(792), 794);
      state = noteLiveSeq(state, 793);
      expect(state.syncedSeq).toBe(794);
      expect(hasGap(state)).toBe(false);
    });

    it("advances through several out-of-order seqs", () => {
      let state = createSyncState(10);
      for (const seq of [13, 12, 14, 11]) state = noteLiveSeq(state, seq);
      expect(state.syncedSeq).toBe(14);
      expect(hasGap(state)).toBe(false);
    });

    it("ignores seqs already covered", () => {
      const state = noteLiveSeq(createSyncState(792), 790);
      expect(state.syncedSeq).toBe(792);
      expect(hasGap(state)).toBe(false);
    });

    it("ignores a duplicate pending seq", () => {
      let state = noteLiveSeq(createSyncState(792), 794);
      state = noteLiveSeq(state, 794);
      expect(state.pending).toEqual([794]);
    });

    it("does not mutate the given state", () => {
      const initial = createSyncState(792);
      noteLiveSeq(initial, 794);
      expect(initial).toEqual({ syncedSeq: 792, pending: [] });
    });
  });

  describe("markSynced", () => {
    it("moves the mark up and drops pending seqs it covers", () => {
      // 793 is hidden: the fetch from 793 returned only 794
      const state = markSynced(noteLiveSeq(createSyncState(792), 794), 794);
      expect(state.syncedSeq).toBe(794);
      expect(hasGap(state)).toBe(false);
    });

    it("keeps advancing through pending seqs right above the mark", () => {
      let state = createSyncState(792);
      state = noteLiveSeq(state, 794);
      state = noteLiveSeq(state, 796); // arrived while the fetch was running
      state = noteLiveSeq(state, 795);
      state = markSynced(state, 794);
      expect(state.syncedSeq).toBe(796);
      expect(hasGap(state)).toBe(false);
    });

    it("leaves a gap that opened after the fetch", () => {
      let state = noteLiveSeq(createSyncState(792), 794);
      state = noteLiveSeq(state, 797);
      state = markSynced(state, 794);
      expect(state.syncedSeq).toBe(794);
      expect(hasGap(state)).toBe(true);
    });

    it("never moves the mark down", () => {
      expect(markSynced(createSyncState(792), 100).syncedSeq).toBe(792);
    });
  });

  describe("maxPendingSeq", () => {
    it("is 0 with nothing pending", () => {
      expect(maxPendingSeq(createSyncState(5))).toBe(0);
    });
  });

  describe("getInitialSyncedSeq", () => {
    const responses = [{ seq: 0 }, { seq: 790 }, { seq: 791 }];

    it("uses the last response on screen for an unfiltered recent view", () => {
      expect(getInitialSyncedSeq("recent", false, 795, responses)).toBe(791);
    });

    it("uses the last response on screen for an unfiltered all view", () => {
      expect(getInitialSyncedSeq("all", false, 795, responses)).toBe(791);
    });

    it("uses the thread's last seq when a filter hides responses", () => {
      expect(getInitialSyncedSeq("recent", true, 795, responses)).toBe(795);
    });

    it("uses the thread's last seq for a range view", () => {
      expect(getInitialSyncedSeq("5/10", false, 795, [{ seq: 0 }, { seq: 5 }])).toBe(795);
    });

    it("never goes below the last response on screen", () => {
      expect(getInitialSyncedSeq("5/10", false, 3, [{ seq: 0 }, { seq: 5 }])).toBe(5);
    });
  });

  describe("mergeResponses", () => {
    const r = (id: string, seq: number) => ({ id, seq });

    it("inserts a late response in seq order", () => {
      const prev = [r("a", 0), r("b", 792), r("d", 794)];
      expect(mergeResponses(prev, [r("c", 793)])).toEqual([
        r("a", 0),
        r("b", 792),
        r("c", 793),
        r("d", 794),
      ]);
    });

    it("returns the same array when nothing is new", () => {
      const prev = [r("a", 0), r("b", 1)];
      expect(mergeResponses(prev, [r("b", 1)])).toBe(prev);
    });

    it("drops duplicates within the incoming batch", () => {
      const prev = [r("a", 0)];
      expect(mergeResponses(prev, [r("b", 1), r("b", 1)])).toEqual([r("a", 0), r("b", 1)]);
    });
  });
});
