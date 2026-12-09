import React, { useEffect, useRef, useState, useCallback, useId, useMemo } from 'react';
import {
  ArrowDownward,
  Check,
  ChevronLeft,
  ChevronRight,
  Close,
  Pause,
  PlayArrow,
  Delete,
  ReportProblem,
  Download,
  History,
} from '@mui/icons-material';
import { Dialog, Button, Tooltip, useMediaQuery } from '@mui/material';
import { Socket } from 'socket.io-client';
import {
  PseudonymousMessage,
  TranscriptCatchUp,
  TranscriptChunkText,
  TranscriptSelection,
  UnpackCloseReason,
  UnpackConfirmPlace,
  UnpackPick,
  UnpackSelection,
  UnpackSent,
} from '../types.internal';
import { Api, RetrieveData, SendData } from '../utils';
import { trackFeatureUsage, trackConversationEvent } from '../utils/analytics';
import { insertMessageInOrder } from '../utils/messageModeration';
import { formatTime } from '../utils/catchUp';
import { useVisibilityAwareDuration } from '../hooks/useVisibilityAwareDuration';
import { BotIcon } from './BotIcon';
import { getAssistantAvatarStyle } from '../utils/avatarUtils';
import { normalizeAssistantPseudonym, parseMessageBody } from '../utils/Helpers';
import { PRESENTATION_TEXT } from '../utils/presentationText';
import { useBotName } from '../context/ConversationTypeContext';
import { useTranscriptSelection } from '../hooks/useTranscriptSelection';
import { UnpackPanel } from './UnpackPanel';
import { nextTappedPassages, passageChunkIds, passageLimitNote, UNPACK_MAX_PASSAGES } from '../utils/unpackPassage';

interface TranscriptProps {
  /** The time range to focus on in the transcript */
  focusTimeRange?: { start: Date; end: Date } | null;
  /** The socket instance for real-time updates */
  socket: Socket | null;
  /** The ID of the conversation */
  conversationId: string;
  /** The passcode for accessing the transcript */
  transcriptPasscode?: string;
  /**
   * The moderator channel's passcode, taken from the moderator link. The four controls are
   * authorized against it, so a page that renders them without it can only refuse. Leave it
   * unset wherever `showControls` is off: participants have no moderator passcode to send.
   */
  moderatorPasscode?: string;
  /** The category of messages to display */
  category?: string;
  /** Whether to show the transcript controls */
  showControls?: boolean;
  /** When true, hides the open/close toggle and fills the available container width */
  hideToggle?: boolean;
  /** Sets transcript text to the presentation view's size, for reading on a shared screen */
  presentation?: boolean;
  /**
   * Pass the `lastReconnectTime` value from `useSessionJoin`. When this
   * changes to a non-null value the transcript will re-fetch its message
   * history from the REST API to fill any gap that occurred while the socket
   * was disconnected.
   */
  lastReconnectTime?: number | null;
  /** Function to set an error message */
  setErrorMessage?: (message: string | null) => void;
  /**
   * Called with every loaded chunk whenever the list changes, even while the panel is closed.
   * Not called until the history has loaded, so an empty list means there is no transcript yet.
   */
  onMessagesChange?: (messages: PseudonymousMessage[]) => void;
  /**
   * Turns on the Unpacker: participants highlight a passage (tap one on a phone), or press Enter on a chunk, to
   * ask the assistant about it. Leave unset when the event's unpacker feature is off. Ignored in the presentation view.
   */
  unpack?: {
    /** Opens Private Chat from the catch-up banner. Leave out when Private Chat is already on screen. */
    onOpenPrivateChat?: () => void;
    /** Called once a passage's full description is sent to Private Chat. */
    onSent?: (sent: UnpackSent) => void;
    /** Where the "sent" confirmation shows. Defaults to the panel. */
    confirmIn?: UnpackConfirmPlace;
    /** Shows Catch me up in the header. */
    catchUp?: TranscriptCatchUp;
  };
}

/**
 * Transcript component - Sidebar style
 *
 * This component renders a live transcript of messages as a sidebar that spans full height.
 * Opens/closes with a toggle button at the top, displays as a thin sliver when closed.
 *
 * @param props - Props for the Transcript component
 */
const botColor = getAssistantAvatarStyle().avatarBg;
const botBadgeBackground = `color-mix(in srgb, ${botColor} 40%, transparent)`;

// A placeholder for a hidden chunk arrives with a null body.
const chunkText = (message: PseudonymousMessage): string => (message.body ? parseMessageBody(message.body).text : '');

const isUnpackableText = (text: string) => text.trim() !== '';

/** Where an arrow, Home or End key moves among `count` chunks from `index`, or null for any other key. */
const nextChunkIndex = (key: string, index: number, count: number): number | null => {
  const targets: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: count - 1 };
  return key in targets ? Math.max(0, Math.min(targets[key], count - 1)) : null;
};

// Matches Tailwind's lg breakpoint, where the page puts the transcript beside the chat instead of in its own tab.
const PHONE_WIDTH_QUERY = '(max-width: 1023.98px)';

// A finger that moves further than this between press and release was scrolling, not tapping.
const TAP_MOVE_TOLERANCE_PX = 10;

export function Transcript(props: TranscriptProps) {
  const botName = useBotName();
  const [messages, setMessages] = useState<PseudonymousMessage[]>([]);
  const [isOpen, setIsOpen] = useState<boolean>(true);
  const [focusedMessageIds, setFocusedMessageIds] = useState<string[]>([]);
  const [isAtBottom, setIsAtBottom] = useState<boolean>(true);
  const [isInManualScrollMode, setIsInManualScrollMode] = useState<boolean>(false);
  const [transcriptActive, setTranscriptActive] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean>(false);
  const [showPauseResumeConfirm, setShowPauseResumeConfirm] = useState<boolean>(false);
  const topRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const preserveScrollRef = useRef<{
    scrollHeight: number;
    scrollTop: number;
  } | null>(null);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // Each transcript fetch in flight collects the chunks the socket delivers before its response comes back.
  const fetchesInFlightRef = useRef(new Set<PseudonymousMessage[]>());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const unpackEnabled = !!props.unpack && !props.presentation;
  const catchUp = unpackEnabled ? props.unpack?.catchUp : undefined;
  const [unpackPick, setUnpackPick] = useState<UnpackPick | null>(null);
  const unpackOpenRef = useRef(false);
  unpackOpenRef.current = !!unpackPick;
  const [passageLimitShown, setPassageLimitShown] = useState(false);
  const isPhone = useMediaQuery(PHONE_WIDTH_QUERY, { noSsr: true });
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  // The one chunk Tab reaches; the arrow keys move between the rest.
  const [activeChunkId, setActiveChunkId] = useState<string | null>(null);
  const unpackHintId = useId();

  // Use visibility-aware duration hooks
  const transcriptOpenDuration = useVisibilityAwareDuration();
  const manualScrollDuration = useVisibilityAwareDuration();
  const autoScrollDuration = useVisibilityAwareDuration();

  const [historyLoaded, setHistoryLoaded] = useState(false);
  const { onMessagesChange } = props;
  useEffect(() => {
    if (historyLoaded) onMessagesChange?.(messages);
  }, [historyLoaded, messages, onMessagesChange]);

  const handleToggle = () => {
    const newOpenState = !isOpen;
    if (newOpenState) {
      // Opening transcript - start tracking duration
      transcriptOpenDuration.start();
      trackFeatureUsage('transcript', 'open');

      // Start autoscroll duration (transcript always opens at bottom)
      if (!isInManualScrollMode) {
        autoScrollDuration.start();
      }
    } else {
      // Closing transcript - stop tracking and get active duration
      const activeDuration = transcriptOpenDuration.stop();
      trackFeatureUsage('transcript', 'close', activeDuration);

      // Stop any active scroll duration tracking
      if (isInManualScrollMode) {
        manualScrollDuration.stop();
      } else {
        autoScrollDuration.stop();
      }
    }
    setIsOpen(newOpenState);
  };

  const applyFocusAndScroll = (messagesToFilter: PseudonymousMessage[], shouldScroll: boolean = false) => {
    if (!props.focusTimeRange || messagesToFilter.length === 0) {
      setFocusedMessageIds([]);
      return;
    }

    const messagesInRange = messagesToFilter.filter((message) => {
      if (!message.createdAt) return false;
      const messageTime = new Date(message.createdAt).getTime();
      return messageTime >= props.focusTimeRange!.start.getTime() && messageTime <= props.focusTimeRange!.end.getTime();
    });

    if (messagesInRange.length > 0) {
      const messageIds = messagesInRange.map((m) => m.id);
      setFocusedMessageIds(messageIds as string[]);

      if (shouldScroll) {
        const earliestMessage = messagesInRange[0];
        setTimeout(() => {
          document.getElementById(`transcript-message-${earliestMessage.id}`)?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
            inline: 'start',
          });
        }, 500);
      }
    } else {
      setFocusedMessageIds([]);
    }
  };

  const scrollToBottom = () => {
    topRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  // Helper function to check if scrolled to bottom
  const checkIsAtBottom = (container: HTMLElement): boolean => {
    return Math.abs(container.scrollTop) < 5;
  };

  // Helper function to get category with fallback
  const getCategory = (): string => {
    return props.category || 'transcript';
  };

  // Track manual scroll session start
  const trackManualScrollStart = useCallback(() => {
    if (!isInManualScrollMode) {
      // Stop autoscroll duration tracking
      const autoScrollTime = autoScrollDuration.stop();
      if (autoScrollTime > 0) {
        trackConversationEvent(props.conversationId, getCategory(), 'scroll_auto_end', 'user_initiated', autoScrollTime);
      }

      setIsInManualScrollMode(true);
      manualScrollDuration.start();
      trackConversationEvent(props.conversationId, getCategory(), 'scroll_manual', 'user_initiated');
    }
  }, [isInManualScrollMode, props.conversationId, manualScrollDuration, autoScrollDuration]);

  // Track return to autoscroll
  const trackReturnToAutoScroll = useCallback(() => {
    if (isInManualScrollMode) {
      const activeDuration = manualScrollDuration.stop();
      setIsInManualScrollMode(false);
      trackConversationEvent(props.conversationId, getCategory(), 'scroll_return_auto', 'user_initiated', activeDuration);

      // Start autoscroll duration tracking
      autoScrollDuration.start();
    }
  }, [isInManualScrollMode, props.conversationId, manualScrollDuration, autoScrollDuration]);

  const chunkTexts = useMemo<TranscriptChunkText[]>(
    () =>
      messages
        .filter((message) => message.id)
        .map((message) => ({ id: message.id!, text: chunkText(message), createdAt: message.createdAt })),
    [messages],
  );

  const handleTranscriptSelection = useCallback((selection: TranscriptSelection, via: 'pointer' | 'keyboard') => {
    setPassageLimitShown(false);
    setUnpackPick({ selection: selection.selection, focusPanel: via === 'pointer' });
  }, []);
  useTranscriptSelection(messagesContainerRef, unpackEnabled && isOpen && !isPhone, handleTranscriptSelection);

  const closeUnpackQuietly = () => {
    setUnpackPick(null);
    setPassageLimitShown(false);
  };

  useEffect(() => {
    if (!isOpen || !unpackEnabled) closeUnpackQuietly();
  }, [isOpen, unpackEnabled]);

  useEffect(() => {
    if (!unpackPick) return;
    const ids = new Set(chunkTexts.map(({ id }) => id));
    const { startMessageId, endMessageId } = unpackPick.selection;
    if (!ids.has(startMessageId) || !ids.has(endMessageId)) closeUnpackQuietly();
  }, [chunkTexts, unpackPick]);

  // On narrow screens the page hides the transcript with display: none when another tab opens.
  const hasUnpackPick = !!unpackPick;
  useEffect(() => {
    const root = rootRef.current;
    if (!hasUnpackPick || !root || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width === 0 && entry.contentRect.height === 0) closeUnpackQuietly();
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [hasUnpackPick]);

  const followingLiveAtUnpackOpenRef = useRef(false);
  const [newestInView, setNewestInView] = useState(true);
  const jumpingToLatestRef = useRef(false);
  useEffect(() => {
    const container = messagesContainerRef.current;
    jumpingToLatestRef.current = false;
    if (hasUnpackPick) {
      followingLiveAtUnpackOpenRef.current = !!container && checkIsAtBottom(container);
      setNewestInView(followingLiveAtUnpackOpenRef.current);
      return;
    }
    if (!followingLiveAtUnpackOpenRef.current) return;
    followingLiveAtUnpackOpenRef.current = false;
    scrollToBottom();
  }, [hasUnpackPick]);

  const jumpToLatest = () => {
    followingLiveAtUnpackOpenRef.current = true;
    jumpingToLatestRef.current = true;
    scrollToBottom();
    // The button goes away at the newest caption, which would drop focus to the page
    rootRef.current?.querySelector<HTMLElement>('[data-unpack-panel]')?.focus({ preventScroll: true });
  };

  const selectedChunkIds = useMemo(
    () => (unpackPick ? passageChunkIds(chunkTexts, unpackPick.selection) : []),
    [chunkTexts, unpackPick],
  );
  const pickedTooMany = selectedChunkIds.length > UNPACK_MAX_PASSAGES;
  const shownChunkIds = pickedTooMany ? [] : selectedChunkIds;

  const chunkElement = (id: string) => document.getElementById(`transcript-message-${id}`);
  const unpackableChunkIds = useMemo(
    () => chunkTexts.filter(({ text }) => isUnpackableText(text)).map(({ id }) => id),
    [chunkTexts],
  );
  const tabStopChunkId =
    activeChunkId && unpackableChunkIds.includes(activeChunkId)
      ? activeChunkId
      : (unpackableChunkIds[unpackableChunkIds.length - 1] ?? null);

  const wholeChunks = (ids: string[]): UnpackSelection => {
    const last = ids[ids.length - 1];
    const lastText = chunkTexts.find(({ id }) => id === last)?.text ?? '';
    return { startMessageId: ids[0], startOffset: 0, endMessageId: last, endOffset: lastText.length };
  };

  const openUnpackForChunk = (id: string) => {
    setPassageLimitShown(false);
    setUnpackPick({ selection: wholeChunks([id]), wholeChunks: true, focusPanel: true });
  };

  const tapChunk = (id: string) => {
    const { ids, overLimit } = nextTappedPassages(unpackPick?.tappedIds ?? [], id, unpackableChunkIds);
    setPassageLimitShown(overLimit);
    if (ids.length === 0) {
      setUnpackPick(null);
      return;
    }
    setUnpackPick({ selection: wholeChunks(ids), tappedIds: ids, wholeChunks: true, focusPanel: true });
  };

  const pickChunk = (id: string) => (isPhone ? tapChunk(id) : openUnpackForChunk(id));

  const focusChunk = (id: string) => {
    setActiveChunkId(id);
    chunkElement(id)?.focus();
  };

  const handleChunkKeyDown = (event: React.KeyboardEvent<HTMLDivElement>, message: PseudonymousMessage) => {
    if (event.target !== event.currentTarget) return;
    const hasModifier = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
    const next = hasModifier
      ? null
      : nextChunkIndex(event.key, unpackableChunkIds.indexOf(message.id!), unpackableChunkIds.length);
    if (next !== null) {
      event.preventDefault();
      focusChunk(unpackableChunkIds[next]);
      return;
    }
    if (event.key === 'Escape' && unpackPick) {
      event.preventDefault();
      // The page's own Escape listeners on window, such as leaving a slash command, would act on it too
      event.stopPropagation();
      closeUnpack('escape');
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    pickChunk(message.id!);
  };

  const handleChunkPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    pressRef.current = { x: event.clientX, y: event.clientY };
  };

  // Screen readers in browse mode send a click with no mouse button count instead of the Enter key. On a wide
  // screen a real click is left alone, since mouse users unpack by highlighting.
  const handleChunkClick = (event: React.MouseEvent<HTMLDivElement>, message: PseudonymousMessage) => {
    const press = pressRef.current;
    pressRef.current = null;
    if (event.detail === 0) {
      pickChunk(message.id!);
      return;
    }
    if (!isPhone) return;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_MOVE_TOLERANCE_PX) return;
    tapChunk(message.id!);
  };

  const closeUnpack = (reason: UnpackCloseReason) => {
    const firstId = selectedChunkIds[0] ?? unpackPick?.selection.startMessageId;
    const active = document.activeElement;
    const focusInPanel = !active || active === document.body || !!active.closest('[data-unpack-panel-root]');
    // Once sent, Private Chat replaced the transcript; a confirmation that timed out only takes focus it had.
    if (firstId && reason !== 'sent' && (reason !== 'timedOut' || focusInPanel)) {
      setActiveChunkId(firstId);
      chunkElement(firstId)?.focus();
    }
    closeUnpackQuietly();
  };

  const handleUnpackSent = (status: UnpackSent['status']) => {
    const saidAt = messages.find(({ id }) => id === selectedChunkIds[0])?.createdAt;
    props.unpack?.onSent?.({ status, saidAt });
  };

  const limitNote = passageLimitNote(botName);

  // Recording indicator component
  const RecordingIndicator = ({ size = 'w-3 h-3' }: { size?: string }) => (
    <div
      className={`${size} rounded-full ${transcriptActive ? 'bg-red-500' : 'bg-gray-400'}`}
      aria-label="Recording status indicator"
    />
  );

  /*
   * Query string that authorizes a transcript control. The moderator channel's passcode is
   * what the backend checks, since a moderator holds no admin rights; the transcript
   * passcode rides in every participant's link and grants nothing here. Empty when the page
   * has no moderator passcode, so a page without one sends a bare request.
   */
  const controlQuery = (): string =>
    props.moderatorPasscode ? `?channel=moderator,${encodeURIComponent(props.moderatorPasscode)}` : '';

  /*
   * Turns a refused control into something a moderator can act on. A 403 means the moderator
   * passcode was missing or wrong, so the message points at the link that carries it rather
   * than repeating the server's wording, which talks about channels and passcodes.
   */
  const describeFailure = (response: { status?: number; message?: unknown }, fallback: string): string => {
    if (response?.status === 403) {
      return 'You need a valid moderator link to control this recording. Ask the event organizer for the moderator link and open this page from it.';
    }
    return typeof response?.message === 'string' ? response.message : fallback;
  };

  // Handler for pausing transcript
  const handlePause = async () => {
    setShowPauseResumeConfirm(false);
    setError(null);
    try {
      const response = await SendData(
        `transcript/${props.conversationId}/pause${controlQuery()}`,
        {},
        Api.get().getAccessToken(),
      );
      if (response && response.error) {
        setError(describeFailure(response, 'Failed to pause transcript'));
      }
    } catch (error) {
      console.error('Error pausing transcript:', error);
      setError('Failed to pause transcript');
    }
  };

  // Handler for resuming transcript
  const handleResume = async () => {
    setShowPauseResumeConfirm(false);
    setError(null);
    try {
      const response = await SendData(
        `transcript/${props.conversationId}/resume${controlQuery()}`,
        {},
        Api.get().getAccessToken(),
      );
      if (response && response.error) {
        setError(describeFailure(response, 'Failed to resume transcript'));
      }
    } catch (error) {
      console.error('Error resuming transcript:', error);
      setError('Failed to resume transcript');
    }
  };

  // Handler for deleting transcript
  const handleDelete = async () => {
    setShowDeleteConfirm(false);
    setError(null);
    try {
      const response = await SendData(
        `transcript/${props.conversationId}${controlQuery()}`,
        {},
        Api.get().getAccessToken(),
        {
          method: 'DELETE',
        },
      );
      if (response && response.error) {
        setError(describeFailure(response, 'Failed to delete transcript'));
      }
    } catch (error) {
      console.error('Error deleting transcript:', error);
      setError('Failed to delete transcript');
    }
  };

  // Handler for downloading transcript
  const handleDownload = async () => {
    setError(null);
    try {
      // Fetch the formatted transcript text
      const textContent = await RetrieveData(
        `transcript/${props.conversationId}${controlQuery()}`,
        Api.get().getAccessToken(),
        'text',
      );

      // A refusal comes back as an error object rather than the transcript body.
      if (textContent && typeof textContent === 'object' && 'error' in textContent) {
        setError(describeFailure(textContent, 'Failed to fetch transcript for download'));
        return;
      }

      if (!textContent || typeof textContent !== 'string') {
        setError('Failed to fetch transcript for download');
        return;
      }

      // Create blob and download
      const blob = new Blob([textContent], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `transcript_${props.conversationId}_${new Date().toISOString().split('T')[0]}.txt`;

      // Trigger download
      document.body.appendChild(link);
      link.click();

      // Cleanup
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error downloading transcript:', error);
      setError('Failed to download transcript');
    }
  };

  // Throttled scroll handler
  const handleScroll = useCallback(() => {
    const container = messagesContainerRef.current;
    if (!container || !isOpen) return;
    const currentlyAtBottom = checkIsAtBottom(container);
    setNewestInView(currentlyAtBottom);
    if (currentlyAtBottom) jumpingToLatestRef.current = false;
    // Holding the view still for the Unpacker panel moves scrollTop, but the reader didn't scroll.
    if (unpackOpenRef.current) return;

    // Clear existing timeout
    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
    }

    // Update state immediately
    setIsAtBottom(currentlyAtBottom);

    // Debounce the analytics tracking to avoid too many events
    scrollTimeoutRef.current = setTimeout(() => {
      if (currentlyAtBottom && isInManualScrollMode) {
        trackReturnToAutoScroll();
      } else if (!currentlyAtBottom && !isInManualScrollMode) {
        trackManualScrollStart();
      }
    }, 150); // 150ms debounce
  }, [isOpen, isInManualScrollMode, trackManualScrollStart, trackReturnToAutoScroll]);

  // Preserve scroll position when new messages arrive
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (container && preserveScrollRef.current) {
      const { scrollHeight: oldScrollHeight, scrollTop: oldScrollTop } = preserveScrollRef.current;
      const newScrollHeight = container.scrollHeight;
      const heightDifference = newScrollHeight - oldScrollHeight;

      // Adjust scroll to maintain visual position
      container.scrollTop = oldScrollTop - heightDifference;
      preserveScrollRef.current = null; // Reset
    } else if (jumpingToLatestRef.current) {
      // A caption that arrives mid-scroll moves the newest one, so the smooth scroll falls short of it
      scrollToBottom();
    }
  }, [messages]);

  // Fetch conversation state and messages. Extracted so it can be called both
  // on initial mount and when a gap-reconnect signals missed messages.
  const fetchTranscriptData = async () => {
    if (!props.conversationId || !Api.get().getAccessToken() || !props.transcriptPasscode) return;
    // A position saved before a reconnect no longer matches the list this fetch is about to show.
    preserveScrollRef.current = null;
    const arrivedDuringFetch: PseudonymousMessage[] = [];
    fetchesInFlightRef.current.add(arrivedDuringFetch);

    try {
      const conversationResponse: any = await RetrieveData(
        `conversations/${props.conversationId}`,
        Api.get().getAccessToken(),
      );

      if (conversationResponse && !('error' in conversationResponse)) {
        setTranscriptActive(conversationResponse.transcript?.status === 'active');
      }

      const transcriptMessages = await RetrieveData(
        `messages/${props.conversationId}?channel=transcript,${props.transcriptPasscode}`,
        Api.get().getAccessToken(),
      );

      // Catch incorrect passcode
      if (transcriptMessages && 'error' in transcriptMessages) {
        setError(transcriptMessages.message?.message || 'Failed to fetch transcript messages.');
        if (props.setErrorMessage)
          props.setErrorMessage(transcriptMessages.message?.message || 'Failed to fetch transcript messages.');
        return;
      }

      if (Array.isArray(transcriptMessages)) {
        // The server's list wins, so chunks deleted or hidden while the socket was down leave the page.
        const container = messagesContainerRef.current;
        if (container && unpackOpenRef.current) {
          preserveScrollRef.current = { scrollHeight: container.scrollHeight, scrollTop: container.scrollTop };
        }
        setMessages(arrivedDuringFetch.reduce(insertMessageInOrder, transcriptMessages));
        setHistoryLoaded(true);

        if (props.focusTimeRange) {
          setTimeout(() => {
            applyFocusAndScroll(transcriptMessages);
          }, 0);
        } else if (isOpen && !unpackOpenRef.current) {
          scrollToBottom();
        }
      }
    } catch (error) {
      console.error('Error fetching transcript data:', error);

      if (props.setErrorMessage) props.setErrorMessage(error as string);
    } finally {
      fetchesInFlightRef.current.delete(arrivedDuringFetch);
    }
  };

  // Fetch initial conversation state and messages on mount
  useEffect(() => {
    if (!props.conversationId || !Api.get().getAccessToken() || !props.transcriptPasscode) return;

    const fetchInitialData = async () => {
      await fetchTranscriptData();

      // Start tracking durations on initial load (transcript starts open at bottom)
      if (isOpen) {
        transcriptOpenDuration.start();
        if (!isInManualScrollMode) {
          autoScrollDuration.start();
        }
      }
    };

    fetchInitialData();
  }, [props.conversationId, props.transcriptPasscode]);

  // Re-fetch message history when the socket reconnects after a significant gap
  // to fill any messages that arrived while the client was disconnected.
  useEffect(() => {
    if (!props.lastReconnectTime) return;
    console.log('Transcript re-fetching history after gap-reconnect...');
    fetchTranscriptData();
  }, [props.lastReconnectTime]);

  // Effect: Add scroll event listener
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container || !isOpen) return;

    container.addEventListener('scroll', handleScroll);

    // Cleanup
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, [isOpen, handleScroll]);

  // Effect: When focusTimeRange changes → auto-open + highlight + scroll to focus
  useEffect(() => {
    if (!props.focusTimeRange) {
      setFocusedMessageIds([]);
      return;
    }

    if (!isOpen) {
      setIsOpen(true);
    }

    applyFocusAndScroll(messages, true);

    // Track focus scroll event
    if (messages.length > 0) {
      trackConversationEvent(props.conversationId, getCategory(), 'scroll_to_focus', 'focus_triggered');
    }
  }, [props.focusTimeRange]);

  // Subscribe to transcript channel
  useEffect(() => {
    if (!props.socket || !props.conversationId || !Api.get().getAccessToken()) return;

    const channel = {
      name: 'transcript',
      passcode: props.transcriptPasscode || '',
    };

    const joinChannel = () => {
      try {
        // Always use the freshest available token so re-joins after token
        // refresh succeed rather than failing with an expired token.
        const freshToken = Api.get().getAccessToken();
        props.socket!.emit('channel:join', {
          conversationId: props.conversationId,
          token: freshToken,
          channel,
        });

        console.log('Joined transcript channel', {
          conversationId: props.conversationId,
          channel,
          socketId: props.socket!.id,
          connected: props.socket!.connected,
        });
      } catch (error) {
        console.error('Error joining transcript channel:', error);
      }
    };

    // Join immediately if already connected
    if (props.socket.connected) {
      joinChannel();
    }
    // Re-join on every (re)connect — covers both initial connection when the
    // socket isn't ready yet and subsequent reconnections after token refresh.
    props.socket.on('connect', joinChannel);

    const messageHandler = (data: PseudonymousMessage) => {
      if (data.channels && data.channels.includes('transcript')) {
        console.log('New transcript message:', data);
        // Capture scroll state before adding message
        const container = messagesContainerRef.current;
        if (container) {
          const wasAtBottom = Math.abs(container.scrollTop) < 5;
          // Auto-scroll pauses while the Unpacker panel is open, so the picked passages stay where the reader left them.
          if (!jumpingToLatestRef.current && (!wasAtBottom || unpackOpenRef.current)) {
            // Save scroll state to restore after render
            preserveScrollRef.current = {
              scrollHeight: container.scrollHeight,
              scrollTop: container.scrollTop,
            };
          } else {
            preserveScrollRef.current = null;
          }
        }

        fetchesInFlightRef.current.forEach((arrivedDuringFetch) => arrivedDuringFetch.push(data));
        setMessages((prev) => insertMessageInOrder(prev, data));
      }
    };

    props.socket.on('message:new', messageHandler);

    const transcriptStatusHandler = (data: { status: 'active' | 'paused' | 'stopped' | 'deleted' }) => {
      console.log('Transcript status update:', data);

      // Always handle deleted status - clear all messages
      if (data.status === 'deleted') {
        setMessages([]);
        return;
      }

      // Track active/paused status
      setTranscriptActive(data.status === 'active');
    };

    console.log('Setting up transcript:status listener', {
      socketId: props.socket.id,
      conversationId: props.conversationId,
    });
    props.socket.on('transcript:status', transcriptStatusHandler);

    // Add catch-all listener to see all events
    const catchAllHandler = (eventName: string, ...args: any[]) => {
      console.log('Socket received event:', eventName, args);
    };
    props.socket.onAny(catchAllHandler);

    return () => {
      // Use off (not once) to remove the persistent reconnect listener
      props.socket?.off('connect', joinChannel);
      props.socket?.off('message:new', messageHandler);
      props.socket?.off('transcript:status', transcriptStatusHandler);
      props.socket?.offAny(catchAllHandler);
    };
  }, [props.socket, props.conversationId, props.transcriptPasscode]);

  return (
    <div
      ref={rootRef}
      className={`bg-nx-transcript text-white dark:text-nx-text transition-all duration-300 ease-in-out flex flex-col ${
        props.hideToggle ? 'h-full w-full' : isOpen ? 'h-[40vh] lg:h-full lg:w-[33vw]' : 'flex-shrink-0 lg:h-full lg:w-16'
      }`}
    >
      {/* Header with toggle */}
      <div
        className={`border-b border-white/10 bg-nx-transcript relative before:absolute before:inset-0 before:bg-white/20 before:pointer-events-none dark:border-nx-border-subtle dark:bg-nx-raised dark:before:hidden flex-shrink-0 ${
          isOpen && props.showControls ? 'px-4 pt-2 pb-4' : 'px-4 py-2'
        }`}
      >
        {isOpen ? (
          <>
            <div className="flex items-center justify-between py-2">
              <div className="flex items-center gap-3">
                <RecordingIndicator />
                <h2 className="text-xl font-semibold tracking-wide">LIVE TRANSCRIPT</h2>
                {unpackEnabled && isPhone && unpackPick && (
                  <span className="text-xs text-[#C4B5FD]">{passageLimitShown ? 'Selecting' : 'Auto-scroll paused'}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {catchUp && <CatchUpButton catchUp={catchUp} />}
                {!props.hideToggle && (
                  <button
                    onClick={handleToggle}
                    className="text-white hover:bg-white/10 rounded p-1 transition-colors dark:text-nx-text dark:hover:bg-nx-active"
                    aria-label="Close transcript"
                  >
                    <ChevronRight className="transition-transform -rotate-270 lg:rotate-0" />
                  </button>
                )}
              </div>
            </div>
            {props.showControls && (
              <>
                <div className="w-full h-px bg-white/40 my-3 dark:bg-nx-border-strong" />
                <div className="flex gap-2">
                  <button
                    onClick={() => setShowPauseResumeConfirm(true)}
                    className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 border-2 border-white rounded-lg text-white hover:bg-white/10 transition-colors dark:border-nx-border-interactive dark:text-nx-text dark:hover:bg-nx-active"
                    aria-label={transcriptActive ? 'Pause recording' : 'Resume recording'}
                  >
                    {transcriptActive ? (
                      <>
                        <Pause className="w-4 h-4" />
                        <span className="text-sm font-medium">Pause</span>
                      </>
                    ) : (
                      <>
                        <PlayArrow className="w-4 h-4" />
                        <span className="text-sm font-medium">Resume</span>
                      </>
                    )}
                  </button>
                  <div className="flex-1 relative group">
                    <button
                      onClick={() => {
                        if (!transcriptActive) {
                          setShowDeleteConfirm(true);
                        }
                      }}
                      disabled={transcriptActive}
                      className={`w-full flex items-center justify-center gap-1.5 px-2 py-1.5 border-2 border-white rounded-lg text-white transition-colors dark:border-nx-border-interactive dark:text-nx-text ${
                        transcriptActive ? 'opacity-50 cursor-not-allowed' : 'hover:bg-white/10 dark:hover:bg-nx-active'
                      }`}
                      aria-label="Delete transcript"
                    >
                      <Delete className="w-4 h-4" />
                      <span className="text-sm font-medium">Delete</span>
                    </button>
                    {transcriptActive && (
                      <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-3 py-2 bg-gray-900 text-white text-sm rounded-lg opacity-0 dark:border dark:border-nx-border-interactive dark:bg-nx-active dark:text-nx-text group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                        Pause transcript before deleting
                        <div className="absolute top-full left-1/2 transform -translate-x-1/2 -mt-1 border-4 border-transparent border-t-gray-900 dark:border-t-nx-border-interactive"></div>
                      </div>
                    )}
                  </div>
                  <button
                    onClick={handleDownload}
                    className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 border-2 border-white rounded-lg text-white hover:bg-white/10 transition-colors dark:border-nx-border-interactive dark:text-nx-text dark:hover:bg-nx-active"
                    aria-label="Download transcript"
                  >
                    <Download className="w-4 h-4" />
                    <span className="text-sm font-medium">Download</span>
                  </button>
                </div>
                {error && (
                  <div role="alert" className="mt-3 p-3 bg-red-500/20 border border-red-500/50 rounded-lg">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm text-red-200">{error}</p>
                      <button
                        onClick={() => setError(null)}
                        className="text-red-200 hover:text-white transition-colors flex-shrink-0 dark:hover:text-nx-text"
                        aria-label="Dismiss error"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <div className="flex items-center justify-between lg:justify-center w-full">
            <div className="flex-1 flex items-center justify-center gap-2 lg:hidden">
              <RecordingIndicator size="w-2 h-2" />
              <div className="text-xs font-semibold tracking-widest">LIVE TRANSCRIPT</div>
            </div>
            <button
              onClick={handleToggle}
              className="text-white hover:bg-white/10 rounded p-1 transition-colors lg:mx-auto dark:text-nx-text dark:hover:bg-nx-active"
              aria-label="Open transcript"
            >
              <ChevronLeft className="transition-transform rotate-270 lg:rotate-0" />
            </button>
          </div>
        )}
      </div>

      {/* Vertical text when collapsed (desktop only) */}
      {!isOpen && (
        <div className="hidden lg:flex flex-1 items-center justify-center">
          <div className="transform -rotate-90 whitespace-nowrap text-xs font-semibold tracking-widest flex items-center gap-2">
            <RecordingIndicator size="w-2 h-2" />
            LIVE TRANSCRIPT
          </div>
        </div>
      )}

      {catchUp?.unreadAnswer && isOpen && (
        <CatchUpReadyBanner
          answer={catchUp.unreadAnswer}
          botName={botName}
          onOpenPrivateChat={props.unpack?.onOpenPrivateChat}
        />
      )}

      {unpackEnabled && isOpen && !unpackPick && (
        <p className="m-0 flex-shrink-0 border-b border-[#3B2160] bg-[#2A0F45] px-4 py-2.5 text-[13px] leading-[1.4] text-[#DDD6FE]">
          {isPhone ? 'Tap' : 'Select'} any passage and {botName} will unpack it while you keep listening.
        </p>
      )}

      {/* Messages */}
      {/* Scroll anchoring is off because new chunks are inserted at the bottom, and the browser would push the
          view up instead of following them. preserveScrollRef keeps the reader's place when scrolled up. */}
      {isOpen && (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={messagesContainerRef}
            className="flex-1 overflow-y-auto overflow-x-hidden p-4 flex flex-col-reverse min-h-0 [overflow-anchor:none] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-nx-scroll-track [&::-webkit-scrollbar-thumb]:bg-nx-scroll-thumb [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:hover:bg-nx-scroll-thumb-hover"
          >
            <div ref={topRef} />
            {/* Browsers select text in page order, so chunks stay oldest first inside this one wrapper. The
              container's flex-col-reverse then only pins the wrapper to the bottom. */}
            <div>
              {messages.map((message, i) => {
                const isBot = message.fromAgent;
                const canUnpack = unpackEnabled && !!message.id && isUnpackableText(chunkText(message));
                const isPicked = !!message.id && shownChunkIds.includes(message.id);
                const isFirstPicked = isPicked && message.id === shownChunkIds[0];
                const isLastPicked = isPicked && message.id === shownChunkIds[shownChunkIds.length - 1];

                return (
                  <React.Fragment key={message.id || `message-${i}`}>
                    <div
                      id={`transcript-message-${message.id}`}
                      data-message-id={message.id}
                      className={`mb-4 ${focusedMessageIds.includes(message.id!) ? 'bg-nx-focus-row dark:shadow-[inset_4px_0_0_var(--nx-border-interactive)]' : ''} ${canUnpack ? `rounded ${isPhone ? 'cursor-pointer' : 'cursor-text'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white` : ''}`}
                      {...(canUnpack && {
                        tabIndex: message.id === tabStopChunkId ? 0 : -1,
                        role: 'button',
                        'aria-pressed': isPicked,
                        'aria-describedby': unpackHintId,
                        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => handleChunkKeyDown(event, message),
                        onPointerDown: handleChunkPointerDown,
                        onClick: (event: React.MouseEvent<HTMLDivElement>) => handleChunkClick(event, message),
                        onFocus: () => setActiveChunkId(message.id!),
                      })}
                    >
                      <div
                        className="flex items-center gap-2 text-gray-300 text-sm mb-1"
                        style={props.presentation ? PRESENTATION_TEXT.meta : undefined}
                      >
                        <span>{message.createdAt ? formatTime(new Date(message.createdAt)) : ''}</span>
                        {isFirstPicked && (
                          <span
                            className={`flex items-center gap-1 rounded-full bg-[#A5B4FC] py-0.5 pr-2.5 pl-2 font-bold text-[#200434] ${isPhone ? 'text-[11px]' : 'text-xs'}`}
                          >
                            <ArrowDownward sx={{ fontSize: 13 }} aria-hidden="true" />
                            {shownChunkIds.length > 1
                              ? `Unpacking ${shownChunkIds.length} passages below`
                              : 'Unpacking below'}
                          </span>
                        )}
                        {isBot && (
                          <span
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded-full text-xs font-semibold"
                            style={{ backgroundColor: botBadgeBackground, color: 'var(--nx-transcript-badge-fg)' }}
                          >
                            <BotIcon size={12} color="var(--nx-transcript-badge-fg)" />
                            {normalizeAssistantPseudonym(message, botName)}
                          </span>
                        )}
                      </div>
                      <p
                        data-chunk-text
                        className="text-white text-base dark:text-nx-text"
                        style={props.presentation ? PRESENTATION_TEXT.message : undefined}
                      >
                        {isPicked && unpackPick?.wholeChunks ? (
                          <mark className="rounded-[3px] bg-[#4845D2] px-0.5 py-px text-white shadow-[0_0_0_2px_#A5B4FC] [box-decoration-break:clone]">
                            {chunkText(message)}
                          </mark>
                        ) : (
                          chunkText(message)
                        )}
                      </p>
                    </div>
                    {isPhone && isLastPicked && (
                      <div role="status" className="mb-4">
                        {passageLimitShown && (
                          <div className="relative mt-1 flex flex-col gap-1 rounded-xl bg-white px-3.5 py-3 text-[#0B0D0E] shadow-[0_6px_18px_rgba(0,0,0,0.4)]">
                            <span aria-hidden="true" className="absolute -top-1.5 left-6 h-3 w-3 rotate-45 bg-white" />
                            <p className="m-0 text-sm font-bold">{limitNote.title}</p>
                            <p className="m-0 text-[13px] leading-[1.4] text-[#374151]">{limitNote.detail}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
          {unpackPick && !newestInView && (
            <button
              type="button"
              onClick={jumpToLatest}
              className="absolute bottom-3.5 left-1/2 flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border-0 bg-[#EDE9FE] px-4 text-sm font-semibold text-[#312E81] shadow-[0_4px_12px_rgba(0,0,0,0.35)] hover:bg-[#DDD6FE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Jump to latest
              <ArrowDownward sx={{ fontSize: 15 }} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {unpackEnabled && (
        <>
          <span id={unpackHintId} hidden>
            Press Enter to unpack this with {botName}. Use the arrow keys to move between passages.
          </span>
          {isOpen && unpackPick && (
            <UnpackPanel
              conversationId={props.conversationId}
              transcriptPasscode={props.transcriptPasscode}
              selection={unpackPick.selection}
              chunks={chunkTexts}
              confirmIn={props.unpack?.confirmIn ?? 'panel'}
              focusOnOpen={unpackPick.focusPanel}
              onSent={handleUnpackSent}
              onClose={closeUnpack}
            />
          )}
        </>
      )}

      {/* Delete Confirmation Modal */}
      <Dialog
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        aria-labelledby="delete-dialog-title"
        aria-describedby="delete-dialog-description"
        slotProps={{
          paper: {
            sx: {
              borderRadius: '16px',
              padding: '32px 24px',
              maxWidth: '440px',
              textAlign: 'center',
            },
          },
        }}
      >
        <div className="flex flex-col items-center gap-4">
          <div className="w-16 h-16 rounded-full border-2 border-red-400 flex items-center justify-center">
            <ReportProblem sx={{ fontSize: 40, color: 'var(--nx-danger-icon)' }} />
          </div>
          <h2 className="text-2xl font-bold text-gray-900">Delete transcription?</h2>
          <p className="text-gray-600 text-base leading-relaxed max-w-sm">
            This will permanently delete the transcription feed for all participants and cannot be undone.
          </p>
          <div className="flex flex-col gap-3 w-full mt-2">
            <Button
              onClick={handleDelete}
              variant="contained"
              sx={{
                backgroundColor: 'var(--nx-danger-bg)',
                color: 'var(--nx-danger-fg)',
                padding: '12px 24px',
                borderRadius: '8px',
                textTransform: 'none',
                fontSize: '16px',
                fontWeight: 600,
                '&:hover': {
                  backgroundColor: 'var(--nx-danger-hover-bg)',
                },
              }}
              autoFocus
            >
              Yes, Delete
            </Button>
            <Button
              onClick={() => setShowDeleteConfirm(false)}
              sx={{
                color: 'var(--nx-dialog-cancel)',
                textTransform: 'none',
                fontSize: '16px',
                fontWeight: 500,
                textDecoration: 'underline',
                '&:hover': {
                  backgroundColor: 'transparent',
                  textDecoration: 'underline',
                },
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Pause/Resume Confirmation Modal */}
      <Dialog
        open={showPauseResumeConfirm}
        onClose={() => setShowPauseResumeConfirm(false)}
        aria-labelledby="pause-resume-dialog-title"
        aria-describedby="pause-resume-dialog-description"
        slotProps={{
          paper: {
            sx: {
              borderRadius: '16px',
              padding: '32px 24px',
              maxWidth: '440px',
              textAlign: 'center',
            },
          },
        }}
      >
        <div className="flex flex-col items-center gap-4">
          <div className="w-16 h-16 rounded-full border-2 border-red-400 flex items-center justify-center">
            <ReportProblem sx={{ fontSize: 40, color: 'var(--nx-danger-icon)' }} />
          </div>
          <h2 className="text-2xl font-bold text-gray-900">
            {transcriptActive ? 'Pause transcription?' : 'Resume transcription?'}
          </h2>
          <p className="text-gray-600 text-base leading-relaxed max-w-sm">
            {transcriptActive
              ? "This will pause the transcription feed for all participants and will affect the bot's ability to engage."
              : 'This will resume the transcription feed for all participants.'}
          </p>
          <div className="flex flex-col gap-3 w-full mt-2">
            <Button
              onClick={transcriptActive ? handlePause : handleResume}
              variant="contained"
              sx={{
                backgroundColor: 'var(--nx-danger-bg)',
                color: 'var(--nx-danger-fg)',
                padding: '12px 24px',
                borderRadius: '8px',
                textTransform: 'none',
                fontSize: '16px',
                fontWeight: 600,
                '&:hover': {
                  backgroundColor: 'var(--nx-danger-hover-bg)',
                },
              }}
              autoFocus
            >
              {transcriptActive ? 'Yes, Pause' : 'Yes, Resume'}
            </Button>
            <Button
              onClick={() => setShowPauseResumeConfirm(false)}
              sx={{
                color: 'var(--nx-dialog-cancel)',
                textTransform: 'none',
                fontSize: '16px',
                fontWeight: 500,
                textDecoration: 'underline',
                '&:hover': {
                  backgroundColor: 'transparent',
                  textDecoration: 'underline',
                },
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

const CATCH_UP_HELP_TEXT = 'A short summary of the last 60 seconds, in your Private Chat. Only you see it.';

// MUI's default is small white text on translucent gray, which is hard to read over the dark transcript.
const catchUpTooltipSlotProps = {
  tooltip: {
    sx: {
      maxWidth: 260,
      padding: '8px 12px',
      backgroundColor: '#FFFFFF',
      color: '#1F2937',
      border: '1px solid #A5B4FC',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
      fontSize: 13,
      lineHeight: 1.45,
      fontWeight: 400,
    },
  },
  arrow: { sx: { color: '#FFFFFF', '&::before': { border: '1px solid #A5B4FC' } } },
};

const CatchUpButton = ({ catchUp }: { catchUp: TranscriptCatchUp }) => {
  const inert = catchUp.sent || !!catchUp.waiting;
  // Browsers' default focus rings fall under 3:1 against the transcript header, so draw the app's own ring.
  return (
    // describeChild keeps "Catch me up" as the button's name; otherwise the tooltip text replaces it.
    <Tooltip title={CATCH_UP_HELP_TEXT} describeChild arrow slotProps={catchUpTooltipSlotProps}>
      <button
        type="button"
        aria-disabled={inert}
        onClick={() => !inert && catchUp.onCatchUp()}
        className={`flex h-9 items-center gap-1.5 rounded-full border-0 px-3.5 text-[13px] focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-solid focus-visible:outline-[#B5AAEF] ${
          catchUp.sent
            ? 'bg-[#A5B4FC] font-bold text-[#200434]'
            : `bg-[#EDE9FE] font-semibold text-[#312E81] ${inert ? 'opacity-60' : 'hover:bg-white'}`
        } ${inert ? 'cursor-default' : 'cursor-pointer'}`}
      >
        {catchUp.sent ? (
          <Check sx={{ fontSize: 16 }} aria-hidden="true" />
        ) : (
          <History sx={{ fontSize: 16 }} aria-hidden="true" />
        )}
        {catchUp.sent ? 'Sent to Private Chat' : 'Catch me up'}
      </button>
    </Tooltip>
  );
};

const CatchUpReadyBanner = ({
  answer,
  botName,
  onOpenPrivateChat,
}: {
  answer: NonNullable<TranscriptCatchUp['unreadAnswer']>;
  botName: string;
  onOpenPrivateChat?: () => void;
}) => {
  const [title, detail] =
    answer.refusal !== null
      ? [`${botName} couldn't catch you up`, answer.refusal]
      : [
          'Your catch-up is ready in Private Chat',
          answer.earlierSpeech
            ? 'Nothing was said in the last 60 seconds, so it covers what was said just before.'
            : 'A summary of the last 60 seconds. Only you can see it.',
        ];
  // Not a live region: the page announces the answer itself, even when this panel is hidden.
  return (
    <div className="flex flex-shrink-0 items-center justify-between gap-3 bg-[#EDE9FE] px-4 py-3 text-[#312E81]">
      <p className="m-0 flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs text-gray-600">{detail}</span>
      </p>
      {onOpenPrivateChat && (
        <button
          type="button"
          onClick={onOpenPrivateChat}
          className="flex-shrink-0 cursor-pointer rounded-lg border-0 bg-[#4845D2] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#3330A8]"
        >
          Open Private Chat
        </button>
      )}
    </div>
  );
};
