import { useCallback, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { PseudonymousMessage, TranscriptFeed, TranscriptFeedEvent, UnpackCountEvent } from '../types.internal';
import { Api, RetrieveData } from '../utils';
import { insertMessageInOrder } from '../utils/messageModeration';

export interface UseTranscriptChunksParams {
  /** Pass null to stay off the transcript channel, such as on a page with no transcript passcode. */
  socket: Socket | null;
  conversationId: string;
  transcriptPasscode?: string;
  /** From useSessionJoin. A new value reloads the history to fill the gap the socket missed. */
  lastReconnectTime?: number | null;
  setErrorMessage?: (message: string | null) => void;
}

/** Loads the transcript history and keeps it current from the socket, for every panel on the page to share. */
export function useTranscriptChunks({
  socket,
  conversationId,
  transcriptPasscode,
  lastReconnectTime,
  setErrorMessage,
}: UseTranscriptChunksParams): TranscriptFeed {
  const [chunks, setChunks] = useState<PseudonymousMessage[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [transcriptActive, setTranscriptActive] = useState(false);
  const [askCounts, setAskCounts] = useState<Record<string, number>>({});
  // Each history fetch in flight collects the chunks the socket delivers before its response comes back.
  const fetchesInFlightRef = useRef(new Set<PseudonymousMessage[]>());
  const listenersRef = useRef(new Set<(event: TranscriptFeedEvent) => void>());

  const tell = (event: TranscriptFeedEvent) => listenersRef.current.forEach((listener) => listener(event));

  const listen = useCallback((listener: (event: TranscriptFeedEvent) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const fetchHistory = async (firstLoad: boolean) => {
    if (!conversationId || !Api.get().getAccessToken() || !transcriptPasscode) return;
    tell({ type: 'historyLoading' });
    const arrivedDuringFetch: PseudonymousMessage[] = [];
    fetchesInFlightRef.current.add(arrivedDuringFetch);

    try {
      const conversationResponse: any = await RetrieveData(`conversations/${conversationId}`, Api.get().getAccessToken());
      if (conversationResponse && !('error' in conversationResponse)) {
        setTranscriptActive(conversationResponse.transcript?.status === 'active');
      }

      const transcriptMessages = await RetrieveData(
        `messages/${conversationId}?channel=transcript,${transcriptPasscode}`,
        Api.get().getAccessToken(),
      );

      if (transcriptMessages && 'error' in transcriptMessages) {
        const refusal = transcriptMessages.message?.message || 'Failed to fetch transcript messages.';
        tell({ type: 'historyFailed', refusal, firstLoad });
        setErrorMessage?.(refusal);
        return;
      }

      if (Array.isArray(transcriptMessages)) {
        tell({ type: 'historyLoaded', chunks: transcriptMessages, firstLoad });
        // The server's list wins, so chunks deleted or hidden while the socket was down leave the page.
        setChunks(arrivedDuringFetch.reduce(insertMessageInOrder, transcriptMessages));
        setHistoryLoaded(true);
        return;
      }
      tell({ type: 'historyFailed', refusal: null, firstLoad });
    } catch (error) {
      console.error('Error fetching transcript data:', error);
      tell({ type: 'historyFailed', refusal: null, firstLoad });
      setErrorMessage?.(error as string);
    } finally {
      fetchesInFlightRef.current.delete(arrivedDuringFetch);
    }
  };

  useEffect(() => {
    fetchHistory(true);
  }, [conversationId, transcriptPasscode]);

  useEffect(() => {
    if (!lastReconnectTime) return;
    console.log('Transcript re-fetching history after gap-reconnect...');
    fetchHistory(false);
  }, [lastReconnectTime]);

  useEffect(() => {
    if (!socket || !conversationId || !Api.get().getAccessToken()) return;

    const channel = { name: 'transcript', passcode: transcriptPasscode || '' };

    const joinChannel = () => {
      try {
        // A re-join after a token refresh fails with the token the socket connected with.
        socket.emit('channel:join', { conversationId, token: Api.get().getAccessToken(), channel });
        console.log('Joined transcript channel', {
          conversationId,
          channel,
          socketId: socket.id,
          connected: socket.connected,
        });
      } catch (error) {
        console.error('Error joining transcript channel:', error);
      }
    };

    if (socket.connected) joinChannel();
    socket.on('connect', joinChannel);

    const messageHandler = (data: PseudonymousMessage) => {
      if (!data.channels?.includes('transcript')) return;
      console.log('New transcript message:', data);
      tell({ type: 'liveChunk' });
      fetchesInFlightRef.current.forEach((arrivedDuringFetch) => arrivedDuringFetch.push(data));
      setChunks((prev) => insertMessageInOrder(prev, data));
    };
    socket.on('message:new', messageHandler);

    const transcriptStatusHandler = (data: { status: 'active' | 'paused' | 'stopped' | 'deleted' }) => {
      console.log('Transcript status update:', data);
      if (data.status === 'deleted') {
        setChunks([]);
        setAskCounts({});
        return;
      }
      setTranscriptActive(data.status === 'active');
    };
    socket.on('transcript:status', transcriptStatusHandler);

    // The server announces each count from background work, so an older count can arrive after a newer one.
    const askCountHandler = ({ chunkId, count }: UnpackCountEvent) =>
      setAskCounts((previous) => ({ ...previous, [chunkId]: Math.max(previous[chunkId] ?? 0, count) }));
    socket.on('unpack:count', askCountHandler);

    const catchAllHandler = (eventName: string, ...args: any[]) => {
      console.log('Socket received event:', eventName, args);
    };
    socket.onAny(catchAllHandler);

    return () => {
      socket.off('connect', joinChannel);
      socket.off('message:new', messageHandler);
      socket.off('transcript:status', transcriptStatusHandler);
      socket.off('unpack:count', askCountHandler);
      socket.offAny(catchAllHandler);
    };
  }, [socket, conversationId, transcriptPasscode]);

  return { chunks, historyLoaded, transcriptActive, askCounts, listen };
}
