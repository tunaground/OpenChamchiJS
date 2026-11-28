"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import styled from "styled-components";
import { PageLayout } from "@/components/layout";
import { TraceSidebar } from "@/components/sidebar/TraceSidebar";
import { buildFilterQuery, buildTraceUrl, type ResponseFilter } from "@/lib/utils/trace-url";
import {
  getInitialLoadedFromSeq,
  getNextLoadedFromSeq,
  getDisplayedLastSeq,
  getRefreshRange,
} from "@/lib/utils/load-more";
import { ResponseCard, ledgerGutterStyle } from "@/components/response";
import { ResponseFormSection } from "@/components/response/ResponseFormSection";
import { AnchorPreview, useAnchorStack } from "@/components/response/AnchorPreview";
import { ImageAttachment } from "@/components/response/ImageAttachment";
import { useResponseOptions } from "@/lib/hooks/useResponseOptions";
import { useChatMode } from "@/lib/hooks/useChatMode";
import { getInitialSyncedSeq, mergeResponses } from "@/lib/utils/chat-sync";
import { usePresence } from "@/lib/hooks/usePresence";
import { CHANNELS } from "@/lib/realtime";
import { useTranslations } from "next-intl";
import { parse, prerender, render, toOriginalFormat, type PrerenderedRoot } from "@/lib/tom";
import { useToast } from "@/components/Toast";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCode } from "@fortawesome/free-solid-svg-icons";
import { formatDateTime } from "@/lib/utils/date-formatter";
import { useThreadViewingHeartbeat } from "@/lib/hooks/useThreadViewingHeartbeat";
import { usePushWatchStore } from "@/lib/store/pushWatch";
import { getAnonId } from "@/lib/utils/anon-id";
import { isPageNearBottom, onPageScroll } from "@/lib/utils/page-scroll";
import { hasDraft } from "@/lib/utils/draft";
import CustomHtml from "@/components/CustomHtml";
import { iconButtonCss } from "@/components/layout/iconButton";
import { useThreadWatchToggle } from "@/components/sidebar/ThreadWatchButton";
import {
  ComposerDock,
  LoadMoreButton,
  LoadMoreRow,
  ThreadFilterBar,
  ThreadOpener,
  ThreadToolbarActions,
  ThreadViewBar,
} from "@/components/thread/ThreadChrome";

/* Full width with minimal side padding: AA and other wide posts need every column */
const Container = styled.div`
  width: 100%;
  padding: 1.6rem ${(props) => props.theme.ledgerPadding} 2.4rem;

  @media (max-width: ${(props) => props.theme.breakpoint}) {
    padding: 1.2rem 1rem 2rem;
  }
`;

const ResponsesSection = styled.section`
  display: flex;
  flex-direction: column;
`;

const RawContentButton = styled.button<{ $active: boolean }>`
  ${iconButtonCss}
  width: 2.6rem;
  height: 2.6rem;

  svg {
    width: 1.4rem;
    height: 1.4rem;
  }
`;

const AttachmentLink = styled.a`
  display: inline-flex;
  align-items: center;
  gap: 0.8rem;
  padding: 0.8rem 1.2rem;
  background: ${(props) => props.theme.surfaceHover};
  border: 1px solid ${(props) => props.theme.surfaceBorder};
  border-radius: 4px;
  color: ${(props) => props.theme.textPrimary};
  text-decoration: none;
  font-size: 1.4rem;

  &:hover {
    background: ${(props) => props.theme.surface};
  }
`;

const EmptyState = styled.div`
  text-align: center;
  padding: 4.8rem 0;
  color: ${(props) => props.theme.textSecondary};
`;

const Modal = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: ${(props) => props.theme.scrim};
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
`;

const ModalContent = styled.div`
  background: ${(props) => props.theme.paneRaised};
  border: 1px solid ${(props) => props.theme.lineStrong};
  border-radius: ${(props) => props.theme.radiusPane};
  box-shadow: ${(props) => props.theme.paneShadow};
  padding: 2.4rem;
  max-width: 40rem;
  width: 90%;
`;

const ModalTitle = styled.h2`
  font-size: 1.8rem;
  font-weight: 600;
  margin: 0 0 1.6rem 0;
  color: ${(props) => props.theme.textPrimary};
`;

const ModalDescription = styled.p`
  font-size: 1.4rem;
  color: ${(props) => props.theme.textSecondary};
  margin: 0 0 1.6rem 0;
`;

const ModalInput = styled.input`
  width: 100%;
  padding: 1rem 1.2rem;
  border: 1px solid ${(props) => props.theme.surfaceBorder};
  border-radius: 4px;
  font-size: 1.4rem;
  background: ${(props) => props.theme.background};
  color: ${(props) => props.theme.textPrimary};
  margin-bottom: 1.6rem;

  &:focus {
    outline: none;
    border-color: ${(props) => props.theme.textSecondary};
  }
`;

const ModalActions = styled.div`
  display: flex;
  gap: 1.2rem;
  justify-content: flex-end;
`;

const ModalButton = styled.button`
  height: 3.5rem;
  padding: 0 1.6rem;
  border-radius: 4px;
  font-size: 1.4rem;
  font-weight: 500;
  cursor: pointer;
`;

const CancelButton = styled(ModalButton)`
  background: transparent;
  border: 1px solid ${(props) => props.theme.surfaceBorder};
  color: ${(props) => props.theme.textPrimary};

  &:hover {
    background: ${(props) => props.theme.surfaceHover};
  }
`;

const ConfirmButton = styled(ModalButton)`
  background: ${(props) => props.theme.error};
  border: none;
  color: white;

  &:hover {
    opacity: 0.9;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const RevertButton = styled(ModalButton)`
  background: transparent;
  border: 1px solid ${(props) => props.theme.surfaceBorder};
  color: ${(props) => props.theme.textPrimary};

  &:hover {
    background: ${(props) => props.theme.surfaceHover};
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const ErrorMessage = styled.p`
  font-size: 1.3rem;
  color: ${(props) => props.theme.error};
  margin: -0.8rem 0 1.6rem 0;
`;

const ManageModalContent = styled(ModalContent)`
  max-width: 60rem;
  max-height: 90vh;
  overflow-y: auto;
`;

const ManageResponseCards = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-height: 60vh;
  overflow-y: auto;
`;

const ManageResponseCard = styled.div`
  background: ${(props) => props.theme.surface};
  border: 1px solid ${(props) => props.theme.surfaceBorder};
  border-radius: 8px;
  padding: 1.2rem;
`;

const ManageResponseCardHeader = styled.div`
  display: flex;
  align-items: center;
  gap: 1rem;
  margin-bottom: 0.8rem;
  flex-wrap: wrap;
`;

const ManageResponseCardContent = styled.div`
  font-size: 1.3rem;
  color: ${(props) => props.theme.textPrimary};
  margin-bottom: 0.8rem;
  word-break: break-word;
  white-space: pre-wrap;
  max-height: 8rem;
  overflow: hidden;
`;

const ManageResponseCardActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.8rem;
  align-items: center;
`;

const StatusBadge = styled.span<{ $visible: boolean }>`
  display: inline-block;
  padding: 0.2rem 0.8rem;
  border-radius: 4px;
  font-size: 1.2rem;
  font-weight: 500;
  background: ${(props) => props.$visible ? "#22c55e" : "#f59e0b"};
  color: white;
`;

const ActionButton = styled.button`
  padding: 0.4rem 0.8rem;
  background: transparent;
  color: ${(props) => props.theme.textPrimary};
  border: 1px solid ${(props) => props.theme.surfaceBorder};
  border-radius: 4px;
  font-size: 1.2rem;
  cursor: pointer;

  &:hover {
    background: ${(props) => props.theme.surfaceHover};
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const UnlockSection = styled.div`
  display: flex;
  gap: 1rem;
  align-items: center;
`;

const UnlockInput = styled(ModalInput)`
  margin-bottom: 0;
  flex: 1;
`;

const UnlockButton = styled(ConfirmButton)`
  background: ${(props) => props.theme.buttonPrimary};
`;

interface ThreadData {
  id: number;
  boardId: string;
  title: string;
  username: string;
  ended: boolean;
  top: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ResponseData {
  id: string;
  seq: number;
  username: string;
  authorId: string;
  content: string;
  attachment: string | null;
  createdAt: string;
}

interface Labels {
  backToList: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  ended: string;
  top: string;
  noResponses: string;
  usernamePlaceholder: string;
  contentPlaceholder: string;
  submit: string;
  submitting: string;
  threadEnded: string;
  deleteResponse: string;
  deleteModalTitle: string;
  deleteModalDescription: string;
  passwordPlaceholder: string;
  cancel: string;
  confirm: string;
  invalidPassword: string;
  serverBusy: string;
  requestFailed: string;
  manageResponses: string;
  manageModalTitle: string;
  manageModalDescription: string;
  seq: string;
  content: string;
  status: string;
  actions: string;
  visible: string;
  hidden: string;
  restore: string;
  hide: string;
  noHiddenResponses: string;
  close: string;
  unlock: string;
  foreignIpBlocked: string;
  ipRangeBlocked: string;
  verifiedOnly: string;
  writeLocked: string;
  unknownError: string;
  selectImage: string;
  removeImage: string;
  viewSource: string;
  copied: string;
  loadMore: string;
  loadingMore: string;
  refresh: string;
  refreshing: string;
  reload: string;
  reloadConfirm: string;
  noNewResponses: string;
  ban: string;
  unban: string;
  show: string;
  threadBanned: string;
  banned: string;
}

interface AuthLabels {
  login: string;
  logout: string;
}

interface SidebarLabels {
  navigation: string;
  backToBoard: string;
  manageThread: string;
  viewAll: string;
  viewRecent: string;
  prev: string;
  next: string;
  scrollUp: string;
  scrollDown: string;
  boards: string;
  filter: string;
}

interface CustomLink {
  id: string;
  label: string;
  url: string;
}

interface ThreadDetailContentProps {
  thread: ThreadData;
  boards: { id: string; name: string }[];
  defaultUsername: string;
  tripcodeSalt?: string;
  showUserCount: boolean;
  realtimeEnabled: boolean;
  storageEnabled: boolean;
  uploadMaxSize: number;
  isLoggedIn: boolean;
  canAccessAdmin: boolean;
  canManageResponses: boolean;
  authLabels: AuthLabels;
  responses: ResponseData[];
  currentView: string;
  lastSeq: number;
  responsesPerPage: number;
  maxResponsesPerThread: number;
  labels: Labels;
  sidebarLabels: SidebarLabels;
  customLinks?: CustomLink[];
  threadCustomHtml?: string | null;
  filter?: ResponseFilter;
  filterActive?: boolean;
}

export function ThreadDetailContent({
  thread,
  boards,
  defaultUsername,
  tripcodeSalt,
  showUserCount,
  realtimeEnabled,
  storageEnabled,
  uploadMaxSize,
  isLoggedIn,
  canAccessAdmin,
  canManageResponses,
  authLabels,
  responses: initialResponses,
  currentView,
  lastSeq,
  responsesPerPage,
  maxResponsesPerThread,
  labels,
  sidebarLabels,
  customLinks,
  threadCustomHtml,
  filter,
  filterActive = true,
}: ThreadDetailContentProps) {
  const router = useRouter();
  const [responses, setResponses] = useState(initialResponses);
  // Lower bound of the seq range already covered (see lib/utils/load-more)
  const [loadedFromSeq, setLoadedFromSeq] = useState<number | null>(() =>
    getInitialLoadedFromSeq(currentView, initialResponses)
  );
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const pageEndRef = useRef<HTMLDivElement>(null);
  const [previewSlot, setPreviewSlot] = useState<HTMLDivElement | null>(null);
  const isAtBottomRef = useRef(true);
  const wasAtBottomRef = useRef(false);
  const initialScrollDone = useRef(false);
  const { showToast } = useToast();

  const alwaysBottomRef = useRef(false);

  // Capture scroll position before DOM changes, then update responses
  const addResponses = useCallback((updater: (prev: ResponseData[]) => ResponseData[]) => {
    wasAtBottomRef.current = isPageNearBottom(100);
    setResponses(updater);
  }, []);

  // Query string carrying the active focus filter (empty when inactive)
  const activeFilterQuery = useMemo(
    () => (filterActive ? buildFilterQuery(filter, true) : ""),
    [filter, filterActive]
  );

  // Check if there are more responses to load
  const hasMoreToLoad = loadedFromSeq !== null && loadedFromSeq > 1;

  // Load more responses: the last `count` responses below the covered range,
  // respecting the active focus filter
  const loadMoreResponses = useCallback(
    async (count: number) => {
      if (!hasMoreToLoad || isLoadingMore || loadedFromSeq === null) return;

      setIsLoadingMore(true);
      try {
        const endSeq = loadedFromSeq - 1;
        const query = `startSeq=1&endSeq=${endSeq}&limit=${count}${activeFilterQuery ? `&${activeFilterQuery}` : ""}`;

        const res = await fetch(
          `/api/boards/${thread.boardId}/threads/${thread.id}/responses?${query}`
        );

        if (res.ok) {
          const data = (await res.json()) as ResponseData[];
          setLoadedFromSeq(getNextLoadedFromSeq(data, count));
          // Merge new responses: insert after seq 0, dedupe by id
          setResponses((prev) => {
            const existingIds = new Set(prev.map((r) => r.id));
            const seq0Response = prev.find((r) => r.seq === 0);
            const otherResponses = prev.filter((r) => r.seq > 0);
            // Only add responses that don't already exist
            const newResponses = (data as ResponseData[]).filter(
              (r) => !existingIds.has(r.id)
            );
            // Sort by seq
            const merged = [...otherResponses, ...newResponses].sort(
              (a, b) => a.seq - b.seq
            );
            return seq0Response ? [seq0Response, ...merged] : merged;
          });
        }
      } catch (error) {
        console.error("Failed to load more responses:", error);
      } finally {
        setIsLoadingMore(false);
      }
    },
    [hasMoreToLoad, isLoadingMore, loadedFromSeq, activeFilterQuery, thread.boardId, thread.id]
  );

  // Response options
  const {
    options: responseOptions,
    toggleOption,
    isGlobalActive,
    hasThreadOverride,
    resetAllThreadOptions,
  } = useResponseOptions(thread.boardId, thread.id);

  // Sync alwaysBottom ref for autoResize callback
  alwaysBottomRef.current = responseOptions.alwaysBottom;

  // Highest seq known (drives the composer's next number and the gutter width)
  const currentLastSeq = useMemo(() => {
    if (responses.length === 0) return lastSeq;
    return Math.max(lastSeq, ...responses.map((r) => r.seq));
  }, [responses, lastSeq]);

  // Fetch responses below the last one on screen; returns how many were added
  const fetchNewResponses = useCallback(async (): Promise<number> => {
    try {
      const { startSeq, endSeq } = getRefreshRange(
        getDisplayedLastSeq(responses),
        maxResponsesPerThread
      );
      const res = await fetch(
        `/api/boards/${thread.boardId}/threads/${thread.id}/responses?startSeq=${startSeq}&endSeq=${endSeq}${activeFilterQuery ? `&${activeFilterQuery}` : ""}`
      );
      if (res.ok) {
        const data = await res.json();
        const existingIds = new Set(responses.map((r) => r.id));
        const newResponses = (data as ResponseData[]).filter((r) => !existingIds.has(r.id));
        if (newResponses.length > 0) {
          addResponses((prev) => {
            const prevIds = new Set(prev.map((r) => r.id));
            const toAdd = newResponses.filter((r) => !prevIds.has(r.id));
            if (toAdd.length === 0) return prev;
            return [...prev, ...toAdd].sort((a, b) => a.seq - b.seq);
          });
        }
        return newResponses.length;
      }
    } catch (error) {
      console.error("Failed to fetch new responses:", error);
    }
    return 0;
  }, [thread.boardId, thread.id, responses, maxResponsesPerThread, activeFilterQuery, addResponses]);

  // "Refresh" button: like "load more", but downward from the last reply on screen
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      const added = await fetchNewResponses();
      if (added === 0) showToast(labels.noNewResponses);
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, fetchNewResponses, showToast, labels.noNewResponses]);

  // Reload the whole page (the toolbar button); unsent reply text would be lost, so ask first
  const handleReload = useCallback(() => {
    if (hasDraft() && !window.confirm(labels.reloadConfirm)) return;
    window.location.reload();
  }, [labels.reloadConfirm]);

  // Suppress web push for this thread while it is on screen
  const isWatched = usePushWatchStore((state) =>
    state.items.some((item) => item.threadId === thread.id)
  );
  useThreadViewingHeartbeat(thread.id, isLoggedIn && isWatched);

  // Anonymous ID for identifying own messages in chat mode
  const anonId = useMemo(() => getAnonId(), []);

  // Filter navigation handlers (stay on the current view, only the query changes)
  const navigateWithFilter = useCallback((nextFilter: ResponseFilter | undefined, nextActive: boolean) => {
    router.push(buildTraceUrl(thread.boardId, thread.id, currentView, nextFilter, nextActive));
  }, [router, thread.boardId, thread.id, currentView]);

  const handleUsernameFilter = useCallback((username: string) => {
    const existingUsernames = filter?.usernames || [];
    const newUsernames = existingUsernames.includes(username)
      ? existingUsernames
      : [...existingUsernames, username];
    navigateWithFilter({ usernames: newUsernames, authorIds: filter?.authorIds }, filterActive);
  }, [navigateWithFilter, filter, filterActive]);

  const handleAuthorIdFilter = useCallback((authorId: string) => {
    const existingAuthorIds = filter?.authorIds || [];
    const newAuthorIds = existingAuthorIds.includes(authorId)
      ? existingAuthorIds
      : [...existingAuthorIds, authorId];
    navigateWithFilter({ usernames: filter?.usernames, authorIds: newAuthorIds }, filterActive);
  }, [navigateWithFilter, filter, filterActive]);

  // Filter removal handlers
  const handleRemoveUsernameFilter = useCallback((usernameToRemove: string) => {
    navigateWithFilter({
      usernames: filter?.usernames?.filter(u => u !== usernameToRemove),
      authorIds: filter?.authorIds,
    }, filterActive);
  }, [navigateWithFilter, filter, filterActive]);

  const handleRemoveAuthorIdFilter = useCallback((authorIdToRemove: string) => {
    navigateWithFilter({
      usernames: filter?.usernames,
      authorIds: filter?.authorIds?.filter(a => a !== authorIdToRemove),
    }, filterActive);
  }, [navigateWithFilter, filter, filterActive]);

  // Toggle filter active state
  const handleToggleFilterActive = useCallback(() => {
    navigateWithFilter(filter, !filterActive);
  }, [navigateWithFilter, filter, filterActive]);

  // Chat mode: live and fetched responses arrive here, in any order
  const handleChatResponses = useCallback((incoming: ResponseData[]) => {
    // Apply filter for chat mode if active (only when filterActive is true)
    const matching =
      filterActive && filter
        ? incoming.filter(
            (r) =>
              filter.usernames?.includes(r.username) ||
              filter.authorIds?.includes(r.authorId)
          )
        : incoming;
    if (matching.length === 0) return;

    addResponses((prev) => mergeResponses(prev, matching));
  }, [filter, filterActive, addResponses]);

  // Seq the rendered page covers; chat mode fetches from there on
  const initialSyncedSeq = useMemo(
    () => getInitialSyncedSeq(currentView, filterActive && !!filter, lastSeq, initialResponses),
    [currentView, filterActive, filter, lastSeq, initialResponses]
  );

  // Chat mode hook
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { isConnected: _isChatConnected, error: _chatError, sync: syncChat } = useChatMode(
    responseOptions.chatMode,
    thread.boardId,
    thread.id,
    initialSyncedSeq,
    initialResponses,
    handleChatResponses
  );

  // Presence tracking for user counter (thread level for /trace page)
  // Only enabled if board.showUserCount is true
  const threadChannel = CHANNELS.thread(thread.id);
  const { memberCount: threadMemberCount } = usePresence(threadChannel, showUserCount);

  // Also enter board-level presence so index page aggregates trace users
  const boardChannel = CHANNELS.board(thread.boardId);
  usePresence(boardChannel, showUserCount);

  // Anchor preview stack (using shared hook)
  const {
    anchorStack,
    handleAnchorClick,
    closeAnchorPreview,
    anchorPrerenderedContents,
  } = useAnchorStack();

  // Raw content toggle state
  const [rawContentIds, setRawContentIds] = useState<Set<string>>(new Set());

  const toggleRawContent = useCallback((id: string) => {
    setRawContentIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  // Manage modal state
  const [manageModalOpen, setManageModalOpen] = useState(false);
  const [managePassword, setManagePassword] = useState("");
  const [manageUnlocked, setManageUnlocked] = useState(false);
  const [manageUnlockedByAdmin, setManageUnlockedByAdmin] = useState(false);
  const [manageError, setManageError] = useState("");
  const [allResponses, setAllResponses] = useState<(ResponseData & { visible: boolean })[]>([]);
  const [loadingResponses, setLoadingResponses] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [selectedResponseIds, setSelectedResponseIds] = useState<Set<string>>(new Set());
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkBanning, setBulkBanning] = useState(false);
  const [bulkShowing, setBulkShowing] = useState(false);
  const [bulkUnbanning, setBulkUnbanning] = useState(false);
  const [bannedAuthorIds, setBannedAuthorIds] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    setResponses(initialResponses);
    setLoadedFromSeq(getInitialLoadedFromSeq(currentView, initialResponses));
  }, [initialResponses, currentView]);

  // Track scroll position to detect if user is at bottom
  useEffect(() => {
    const handleScroll = () => {
      // Consider "at bottom" if within 100px of the bottom
      isAtBottomRef.current = isPageNearBottom(100);
    };

    // Check initial position
    handleScroll();
    return onPageScroll(handleScroll);
  }, []);

  // alwaysBottom: scroll to bottom on initial page load
  useEffect(() => {
    if (!initialScrollDone.current && responseOptions.alwaysBottom && pageEndRef.current) {
      initialScrollDone.current = true;
      pageEndRef.current.scrollIntoView({ behavior: "instant" });
    }
  }, [responseOptions.alwaysBottom]);

  // Scroll to bottom when responses change, only if user was at bottom before the update
  useEffect(() => {
    if (!pageEndRef.current) return;
    if (responseOptions.alwaysBottom && wasAtBottomRef.current) {
      pageEndRef.current.scrollIntoView({ behavior: "instant" });
    }
  }, [responseOptions.alwaysBottom, responses]);

  // Prerender TOM content for all responses
  const prerenderedContents = useMemo(() => {
    const map = new Map<string, PrerenderedRoot>();
    for (const response of responses) {
      try {
        const parsed = parse(response.content);
        const prerendered = prerender(parsed);
        map.set(response.id, prerendered);
      } catch {
        // Fallback: treat content as plain text if parsing fails
        const fallback = parse(response.content.replace(/[[\]]/g, ""));
        map.set(response.id, prerender(fallback));
      }
    }
    return map;
  }, [responses]);

  const t = useTranslations();

  // Stable copy callback
  const handleCopy = useCallback(() => {
    showToast(labels.copied);
  }, [showToast, labels.copied]);

  // Stable attachment renderer
  const attachmentRenderer = useCallback((src: string) =>
    src.match(/\.(jpg|jpeg|png|gif|webp)$/i) ||
    src.includes("/storage/") ? (
      <ImageAttachment src={src} />
    ) : (
      <AttachmentLink
        href={src}
        target="_blank"
        rel="noopener noreferrer"
      >
        📎 Attachment
      </AttachmentLink>
    ), []);

  // Memoize TOM render results
  const renderedContents = useMemo(() => {
    const map = new Map<string, React.ReactNode>();
    for (const response of responses) {
      const prerendered = prerenderedContents.get(response.id);
      if (prerendered) {
        const mainKey = `main:${response.id}`;
        map.set(response.id, render(prerendered, {
          boardId: thread.boardId,
          threadId: thread.id,
          responseId: mainKey,
          setAnchorInfo: handleAnchorClick,
          t,
          onCopy: handleCopy,
        }));
      }
    }
    return map;
  }, [prerenderedContents, responses, thread.boardId, thread.id, handleAnchorClick, t, handleCopy]);

  // Manage modal handlers
  const openManageModal = async () => {
    setManageModalOpen(true);
    setManagePassword("");
    setManageError("");
    setAllResponses([]);

    // If user has manage permission, skip password and load responses directly
    if (canManageResponses) {
      setManageUnlocked(true);
      setManageUnlockedByAdmin(true);
      setLoadingResponses(true);

      try {
        const [res, bansRes] = await Promise.all([
          fetch(
            `/api/boards/${thread.boardId}/threads/${thread.id}/responses?includeHidden=true&limit=10000`
          ),
          fetch(
            `/api/boards/${thread.boardId}/threads/${thread.id}/bans`
          ),
        ]);
        if (res.ok) {
          const data = await res.json();
          setAllResponses(data.filter((r: ResponseData & { visible: boolean }) => r.seq !== 0));
        }
        if (bansRes.ok) {
          const bans = await bansRes.json();
          const map = new Map<string, string>();
          bans.forEach((b: { id: string; authorId: string }) => map.set(b.authorId, b.id));
          setBannedAuthorIds(map);
        }
      } catch (e) {
        setManageError(`Network error: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setLoadingResponses(false);
      }
    } else {
      setManageUnlocked(false);
      setManageUnlockedByAdmin(false);
    }
  };

  const closeManageModal = () => {
    setManageModalOpen(false);
    setManagePassword("");
    setManageUnlocked(false);
    setManageUnlockedByAdmin(false);
    setManageError("");
    setAllResponses([]);
    setSelectedResponseIds(new Set());
    setLastSelectedIndex(null);
  };

  const unlockManage = async () => {
    if (!managePassword.trim()) return;

    setLoadingResponses(true);
    setManageError("");

    try {
      // Password-based unlock (for non-admin users)
      const res = await fetch(
        `/api/boards/${thread.boardId}/threads/${thread.id}/responses?includeHidden=true&limit=10000`,
        {
          headers: {
            "X-Thread-Password": btoa(encodeURIComponent(managePassword)),
          },
        }
      );

      if (res.ok) {
        const [data, bansRes] = await Promise.all([
          res.json(),
          fetch(`/api/boards/${thread.boardId}/threads/${thread.id}/bans`, {
            headers: { "X-Thread-Password": btoa(encodeURIComponent(managePassword)) },
          }),
        ]);
        // Filter out seq 0 (thread body) - it cannot be modified via this modal
        setAllResponses(data.filter((r: ResponseData & { visible: boolean }) => r.seq !== 0));
        if (bansRes.ok) {
          const bans = await bansRes.json();
          const map = new Map<string, string>();
          bans.forEach((b: { id: string; authorId: string }) => map.set(b.authorId, b.id));
          setBannedAuthorIds(map);
        }
        setManageUnlocked(true);
        setManageUnlockedByAdmin(false); // Password-based unlock
      } else {
        // 429: the server turned the password check away, the password may be right
        setManageError(res.status === 429 ? labels.serverBusy : labels.invalidPassword);
      }
    } catch (e) {
      setManageError(`Network error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoadingResponses(false);
    }
  };

  // A management request that did not go through. 429 means the server turned
  // the password check away because too many were waiting.
  const notifyFailure = (res: Response) => {
    showToast(res.status === 429 ? labels.serverBusy : labels.requestFailed);
  };

  const toggleVisibility = async (responseId: string, currentVisible: boolean) => {
    setTogglingId(responseId);

    try {
      // If unlocked by admin, use admin API (no password needed)
      // Otherwise, use password-based API
      const body = manageUnlockedByAdmin
        ? { visible: !currentVisible }
        : { password: managePassword, visible: !currentVisible };

      const res = await fetch(
        `/api/boards/${thread.boardId}/threads/${thread.id}/responses/${responseId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );

      if (res.ok) {
        // Update local state
        setAllResponses((prev) =>
          prev.map((r) =>
            r.id === responseId ? { ...r, visible: !currentVisible } : r
          )
        );
        // Refresh the page to update main view
        router.refresh();
      } else {
        notifyFailure(res);
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleResponseCheckboxClick = (index: number, e: React.MouseEvent<HTMLInputElement>) => {
    const id = allResponses[index].id;
    const newSet = new Set(selectedResponseIds);

    if (e.shiftKey && lastSelectedIndex !== null) {
      // Shift+click: select range
      const start = Math.min(lastSelectedIndex, index);
      const end = Math.max(lastSelectedIndex, index);
      for (let i = start; i <= end; i++) {
        newSet.add(allResponses[i].id);
      }
    } else {
      // Normal click: toggle single item
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      setLastSelectedIndex(index);
    }

    setSelectedResponseIds(newSet);
  };

  const toggleAllResponses = () => {
    if (selectedResponseIds.size === allResponses.length) {
      setSelectedResponseIds(new Set());
    } else {
      setSelectedResponseIds(new Set(allResponses.map((r) => r.id)));
    }
    setLastSelectedIndex(null);
  };

  // One request for the whole selection: the server checks the password
  // (or permission) once instead of once per response.
  const setSelectedVisible = async (visible: boolean) => {
    const ids = Array.from(selectedResponseIds);
    // If unlocked by admin, use admin API (no password needed)
    // Otherwise, use password-based API
    const body = manageUnlockedByAdmin
      ? { ids, visible }
      : { ids, visible, password: managePassword };

    const res = await fetch(
      `/api/boards/${thread.boardId}/threads/${thread.id}/responses`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    if (!res.ok) {
      notifyFailure(res);
      return;
    }

    // Update local state
    const changed = new Set(ids);
    setAllResponses((prev) =>
      prev.map((r) => (changed.has(r.id) && r.seq !== 0 ? { ...r, visible } : r))
    );
    setSelectedResponseIds(new Set());
    router.refresh();
  };

  const handleBulkHide = async () => {
    if (selectedResponseIds.size === 0) return;
    setBulkDeleting(true);
    try {
      await setSelectedVisible(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleBulkShow = async () => {
    if (selectedResponseIds.size === 0) return;
    setBulkShowing(true);
    try {
      await setSelectedVisible(true);
    } finally {
      setBulkShowing(false);
    }
  };

  const handleBulkBan = async () => {
    if (selectedResponseIds.size === 0) return;
    setBulkBanning(true);
    try {
      const authorIdSet = new Set<string>();
      for (const id of selectedResponseIds) {
        const response = allResponses.find((r) => r.id === id);
        if (response) authorIdSet.add(response.authorId);
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (managePassword) {
        headers["X-Thread-Password"] = btoa(encodeURIComponent(managePassword));
      }
      const res = await fetch(
        `/api/boards/${thread.boardId}/threads/${thread.id}/bans`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ authorIds: [...authorIdSet] }),
        }
      );
      if (res.ok) {
        const bans = await res.json();
        setBannedAuthorIds((prev) => {
          const map = new Map(prev);
          for (const ban of bans as { id: string; authorId: string }[]) {
            map.set(ban.authorId, ban.id);
          }
          return map;
        });
        setSelectedResponseIds(new Set());
        showToast(labels.ban);
      } else {
        notifyFailure(res);
      }
    } finally {
      setBulkBanning(false);
    }
  };

  const handleBulkUnban = async () => {
    if (selectedResponseIds.size === 0) return;
    setBulkUnbanning(true);
    try {
      const authorIdSet = new Set<string>();
      for (const id of selectedResponseIds) {
        const response = allResponses.find((r) => r.id === id);
        if (response) authorIdSet.add(response.authorId);
      }

      const banIds: string[] = [];
      const authorIdsToRemove: string[] = [];
      for (const authorId of authorIdSet) {
        const banId = bannedAuthorIds.get(authorId);
        if (banId) {
          authorIdsToRemove.push(authorId);
          banIds.push(banId);
        }
      }
      if (banIds.length === 0) {
        setSelectedResponseIds(new Set());
        return;
      }

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (managePassword) {
        headers["X-Thread-Password"] = btoa(encodeURIComponent(managePassword));
      }

      // One request for the whole selection
      const res = await fetch(
        `/api/boards/${thread.boardId}/threads/${thread.id}/bans`,
        { method: "DELETE", headers, body: JSON.stringify({ banIds }) }
      );
      if (!res.ok) {
        notifyFailure(res);
        return;
      }

      setBannedAuthorIds((prev) => {
        const map = new Map(prev);
        for (const authorId of authorIdsToRemove) {
          map.delete(authorId);
        }
        return map;
      });
      setSelectedResponseIds(new Set());
    } finally {
      setBulkUnbanning(false);
    }
  };

  const handleSingleBan = async (authorId: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (managePassword) {
      headers["X-Thread-Password"] = btoa(encodeURIComponent(managePassword));
    }
    const res = await fetch(
      `/api/boards/${thread.boardId}/threads/${thread.id}/bans`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ authorIds: [authorId] }),
      }
    );
    if (res.ok) {
      const bans = await res.json();
      setBannedAuthorIds((prev) => {
        const map = new Map(prev);
        for (const ban of bans as { id: string; authorId: string }[]) {
          map.set(ban.authorId, ban.id);
        }
        return map;
      });
    } else {
      notifyFailure(res);
    }
  };

  const handleUnban = async (authorId: string) => {
    const banId = bannedAuthorIds.get(authorId);
    if (!banId) return;
    const headers: Record<string, string> = {};
    if (managePassword) {
      headers["X-Thread-Password"] = btoa(encodeURIComponent(managePassword));
    }
    const res = await fetch(
      `/api/boards/${thread.boardId}/threads/${thread.id}/bans/${banId}`,
      { method: "DELETE", headers }
    );
    if (res.ok) {
      setBannedAuthorIds((prev) => {
        const map = new Map(prev);
        map.delete(authorId);
        return map;
      });
    } else {
      notifyFailure(res);
    }
  };

  const sidebar = (
    <TraceSidebar
      threadId={thread.id}
      boardId={thread.boardId}
      currentView={currentView}
      lastSeq={lastSeq}
      responsesPerPage={responsesPerPage}
      boards={boards}
      customLinks={customLinks}
      labels={sidebarLabels}
      filter={filter}
      filterActive={filterActive}
    />
  );

  const watchToggle = useThreadWatchToggle(thread.id, isLoggedIn);
  const boardName = boards.find((board) => board.id === thread.boardId)?.name ?? thread.boardId;

  return (
    <PageLayout
      title={thread.title}
      parent={{ label: boardName, href: `/index/${thread.boardId}` }}
      subtitle={lastSeq}
      toolbarActions={
        <ThreadToolbarActions
          onReload={handleReload}
          watch={watchToggle}
          onManage={openManageModal}
          labels={{
            reload: labels.reload,
            manage: sidebarLabels.manageThread,
            scrollUp: sidebarLabels.scrollUp,
            scrollDown: sidebarLabels.scrollDown,
          }}
        />
      }
      sidebar={sidebar}
      isLoggedIn={isLoggedIn}
      canAccessAdmin={canAccessAdmin}
      authLabels={authLabels}
      userCount={showUserCount ? threadMemberCount : undefined}
      footer={
        <ComposerDock style={ledgerGutterStyle(currentLastSeq + 1)}>
          <ResponseFormSection
            thread={thread}
            defaultUsername={defaultUsername}
            tripcodeSalt={tripcodeSalt}
            responseOptions={responseOptions}
            toggleOption={toggleOption}
            isGlobalActive={isGlobalActive}
            hasThreadOverride={hasThreadOverride}
            resetAllThreadOptions={resetAllThreadOptions}
            realtimeEnabled={realtimeEnabled}
            storageEnabled={storageEnabled}
            uploadMaxSize={uploadMaxSize}
            currentLastSeq={currentLastSeq}
            anonId={anonId}
            labels={labels}
            alwaysBottomRef={alwaysBottomRef}
            isAtBottomRef={isAtBottomRef}
            pageEndRef={pageEndRef}
            onSubmitSuccess={responseOptions.chatMode ? syncChat : fetchNewResponses}
            onRefresh={handleRefresh}
            refreshing={isRefreshing}
            previewSlot={previewSlot}
          />
        </ComposerDock>
      }
    >
      <Container style={ledgerGutterStyle(currentLastSeq)}>
        <ThreadOpener
          threadId={thread.id}
          title={thread.title}
          top={thread.top}
          ended={thread.ended}
          meta={[
            { label: labels.author, value: thread.username },
            { label: labels.createdAt, value: formatDateTime(thread.createdAt) },
            { label: labels.updatedAt, value: formatDateTime(thread.updatedAt) },
          ]}
          labels={{ top: labels.top, ended: labels.ended }}
        />
        <ThreadViewBar
          boardId={thread.boardId}
          threadId={thread.id}
          currentView={currentView}
          lastSeq={lastSeq}
          responsesPerPage={responsesPerPage}
          filter={filter}
          filterActive={filterActive}
          labels={sidebarLabels}
        />
        <ThreadFilterBar
          filter={filter}
          filterActive={filterActive}
          onRemoveUsername={handleRemoveUsernameFilter}
          onRemoveAuthorId={handleRemoveAuthorIdFilter}
          onToggleActive={handleToggleFilterActive}
          labels={{
            filter: sidebarLabels.filter,
            username: t("threadDetail.filterUsername"),
            authorId: t("threadDetail.filterAuthorId"),
            pause: t("threadDetail.filterPause"),
            resume: t("threadDetail.filterResume"),
            remove: t("threadDetail.filterRemove"),
          }}
        />

        <ResponsesSection>
        {responses.length === 0 ? (
          <EmptyState>{labels.noResponses}</EmptyState>
        ) : (
          responses.map((response) => {
            // Create unique key for main responses
            const mainKey = `main:${response.id}`;
            return (
            <div key={response.id}>
              {/* Anchor Preview Stack - shown above the source response */}
              <AnchorPreview
                anchorStack={anchorStack}
                sourceKey={mainKey}
                prerenderedContents={anchorPrerenderedContents}
                onAnchorClick={handleAnchorClick}
                onClose={closeAnchorPreview}
                closeLabel={labels.close}
                onCopy={handleCopy}
              />
              <ResponseCard
                response={response}
                boardId={thread.boardId}
                threadId={thread.id}
                onCopy={handleCopy}
                onUsernameClick={handleUsernameFilter}
                onAuthorIdClick={handleAuthorIdFilter}
                showRawContent={rawContentIds.has(response.id)}
                rawContent={toOriginalFormat(response.content)}
                headerActions={
                  <RawContentButton
                    $active={rawContentIds.has(response.id)}
                    onClick={() => toggleRawContent(response.id)}
                    title={labels.viewSource}
                  >
                    <FontAwesomeIcon icon={faCode} />
                  </RawContentButton>
                }
                attachmentRenderer={attachmentRenderer}
                prerenderedContent={renderedContents.get(response.id)}
              />
              {/* Custom HTML slot - shown after seq 0 */}
              {response.seq === 0 && threadCustomHtml && (
                <CustomHtml html={threadCustomHtml} style={{ margin: "1.2rem 0" }} />
              )}
              {/* Load More button - shown after seq 0 */}
              {response.seq === 0 && hasMoreToLoad && (
                <LoadMoreRow>
                  <LoadMoreButton
                    $primary
                    onClick={() => loadMoreResponses(10)}
                    disabled={isLoadingMore}
                  >
                    {isLoadingMore ? labels.loadingMore : labels.loadMore}
                  </LoadMoreButton>
                  {[50, 100, 200, 500, 1000].map((count) => (
                    <LoadMoreButton
                      key={count}
                      onClick={() => loadMoreResponses(count)}
                      disabled={isLoadingMore}
                    >
                      {count}
                    </LoadMoreButton>
                  ))}
                </LoadMoreRow>
              )}
            </div>
            );
          })
        )}
      </ResponsesSection>

      {/* The composer's live preview, as the response it will become */}
      <div ref={setPreviewSlot} />

      </Container>

      <div ref={pageEndRef} />

      {/* Manage Responses Modal */}
      {manageModalOpen && (
        <Modal onClick={closeManageModal}>
          <ManageModalContent onClick={(e) => e.stopPropagation()}>
            <ModalTitle>{labels.manageModalTitle}</ModalTitle>

            {loadingResponses ? (
              <ModalDescription style={{ textAlign: "center" }}>Loading...</ModalDescription>
            ) : !manageUnlocked ? (
              <>
                <ModalDescription>{labels.manageModalDescription}</ModalDescription>
                <UnlockSection>
                  <UnlockInput
                    type="password"
                    value={managePassword}
                    onChange={(e) => setManagePassword(e.target.value)}
                    placeholder={labels.passwordPlaceholder}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && managePassword.trim()) {
                        unlockManage();
                      }
                    }}
                  />
                  <UnlockButton
                    onClick={unlockManage}
                    disabled={loadingResponses || !managePassword.trim()}
                  >
                    {labels.unlock}
                  </UnlockButton>
                </UnlockSection>
                {manageError && <ErrorMessage style={{ marginTop: "1rem" }}>{manageError}</ErrorMessage>}
              </>
            ) : (
              <>
                {allResponses.length === 0 ? (
                  <ModalDescription>{labels.noHiddenResponses}</ModalDescription>
                ) : (
                  <>
                    <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "1.6rem" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={selectedResponseIds.size === allResponses.length && allResponses.length > 0}
                          onChange={toggleAllResponses}
                          style={{ width: "1.6rem", height: "1.6rem" }}
                        />
                        <span style={{ fontSize: "1.2rem" }}>전체 선택</span>
                      </label>
                      <ConfirmButton onClick={handleBulkHide} disabled={bulkDeleting}>
                        {labels.hide} ({selectedResponseIds.size})
                      </ConfirmButton>
                      <ConfirmButton onClick={handleBulkBan} disabled={bulkBanning}>
                        {labels.ban} ({selectedResponseIds.size})
                      </ConfirmButton>
                      <RevertButton onClick={handleBulkShow} disabled={bulkShowing}>
                        {labels.show} ({selectedResponseIds.size})
                      </RevertButton>
                      <RevertButton onClick={handleBulkUnban} disabled={bulkUnbanning}>
                        {labels.unban} ({selectedResponseIds.size})
                      </RevertButton>
                    </div>
                    <ManageResponseCards>
                      {allResponses.map((response, index) => (
                        <ManageResponseCard key={response.id}>
                          <ManageResponseCardHeader>
                            <input
                              type="checkbox"
                              checked={selectedResponseIds.has(response.id)}
                              onClick={(e) => handleResponseCheckboxClick(index, e)}
                              readOnly
                              style={{ width: "1.6rem", height: "1.6rem", cursor: "pointer" }}
                            />
                            <span style={{ fontWeight: 500 }}>#{response.seq}</span>
                            <span>{response.username}</span>
                            <span style={{ fontSize: "1.1rem", color: "gray" }}>({response.authorId})</span>
                            <StatusBadge $visible={response.visible}>
                              {response.visible ? labels.visible : labels.hidden}
                            </StatusBadge>
                            {bannedAuthorIds.has(response.authorId) && (
                              <StatusBadge $visible={false}>
                                {labels.banned}
                              </StatusBadge>
                            )}
                          </ManageResponseCardHeader>
                          <ManageResponseCardContent>
                            {response.content.substring(0, 200)}
                            {response.content.length > 200 && "..."}
                          </ManageResponseCardContent>
                          <ManageResponseCardActions>
                            <ActionButton
                              onClick={() => toggleVisibility(response.id, response.visible)}
                              disabled={togglingId === response.id}
                            >
                              {response.visible ? labels.hide : labels.restore}
                            </ActionButton>
                            {bannedAuthorIds.has(response.authorId) ? (
                              <ActionButton onClick={() => handleUnban(response.authorId)}>
                                {labels.unban}
                              </ActionButton>
                            ) : (
                              <ActionButton onClick={() => handleSingleBan(response.authorId)}>
                                {labels.ban}
                              </ActionButton>
                            )}
                          </ManageResponseCardActions>
                        </ManageResponseCard>
                      ))}
                    </ManageResponseCards>
                  </>
                )}
              </>
            )}

            <ModalActions style={{ marginTop: "2rem" }}>
              <CancelButton onClick={closeManageModal}>
                {labels.close}
              </CancelButton>
            </ModalActions>
          </ManageModalContent>
        </Modal>
      )}
    </PageLayout>
  );
}
