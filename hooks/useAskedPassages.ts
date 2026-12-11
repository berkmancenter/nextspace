import { useEffect, useMemo, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import {
  AskedPassage,
  AskedPassagesResponse,
  AskedPassagesStatus,
  ErrorMessage,
  TranscriptFeed,
  UnpackGroupPostEvent,
} from '../types.internal';
import { Api, RetrieveData } from '../utils';
import { parseMessageBody } from '../utils/Helpers';

// The server lists a passage from this many people, so a live count joins the list at the same point
const MIN_ASKERS = 2;

type GroupChatUpdates = Record<string, UnpackGroupPostEvent['status']>;

export interface UseAskedPassagesParams {
  /** Must already be in the moderator channel's room, where `unpack:groupPost` arrives. */
  socket: Socket | null;
  conversationId: string;
  moderatorPasscode: string;
  /** Whether the event's Unpacker is on. Nothing loads while it is off. */
  enabled: boolean;
  transcript: TranscriptFeed;
  /** From useSessionJoin. A new value loads the list again to fill the gap the socket missed. */
  lastReconnectTime?: number | null;
}

const byMostAsked = (a: AskedPassage, b: AskedPassage) => b.count - a.count || b.createdAt.localeCompare(a.createdAt);

/**
 * The transcript chunks 2 or more people sent an Unpacker ask about, most asked first. Starts from the server's list,
 * then follows the transcript's live ask counts and the moderator channel's Group Chat updates.
 */
export function useAskedPassages({
  socket,
  conversationId,
  moderatorPasscode,
  enabled,
  transcript,
  lastReconnectTime,
}: UseAskedPassagesParams) {
  const [status, setStatus] = useState<AskedPassagesStatus>('loading');
  const [loaded, setLoaded] = useState<AskedPassage[]>([]);
  const [groupChatUpdates, setGroupChatUpdates] = useState<GroupChatUpdates>({});
  const loadedOnceRef = useRef(false);
  // Each load in flight collects the updates that arrive before its response, since the response may predate them
  const updatesDuringLoadsRef = useRef(new Set<GroupChatUpdates>());

  const load = async () => {
    if (!enabled || !conversationId || !moderatorPasscode) return;
    const firstLoad = !loadedOnceRef.current;
    if (firstLoad) setStatus('loading');
    const arrivedDuringLoad: GroupChatUpdates = {};
    updatesDuringLoadsRef.current.add(arrivedDuringLoad);
    try {
      const response: AskedPassagesResponse | ErrorMessage = await RetrieveData(
        `unpack/${conversationId}/asked-passages?channel=moderator,${moderatorPasscode}`,
        Api.get().getAccessToken(),
      );
      if (!response || 'error' in response) {
        console.error('Could not load the passages people asked about:', response?.message);
        if (firstLoad) setStatus('failed');
        return;
      }
      loadedOnceRef.current = true;
      setLoaded(response.passages);
      setGroupChatUpdates(arrivedDuringLoad);
      setStatus('ready');
    } catch (error) {
      console.error('Could not load the passages people asked about:', error);
      if (firstLoad) setStatus('failed');
    } finally {
      updatesDuringLoadsRef.current.delete(arrivedDuringLoad);
    }
  };

  useEffect(() => {
    load();
  }, [enabled, conversationId, moderatorPasscode]);

  useEffect(() => {
    if (lastReconnectTime) load();
  }, [lastReconnectTime]);

  useEffect(() => {
    if (!socket || !enabled) return;
    const groupPostHandler = ({ chunkId, status: groupChat }: UnpackGroupPostEvent) => {
      updatesDuringLoadsRef.current.forEach((arrivedDuringLoad) => (arrivedDuringLoad[chunkId] = groupChat));
      setGroupChatUpdates((previous) => ({ ...previous, [chunkId]: groupChat }));
    };
    socket.on('unpack:groupPost', groupPostHandler);
    return () => {
      socket.off('unpack:groupPost', groupPostHandler);
    };
  }, [socket, enabled]);

  const passages = useMemo(() => {
    const chunkById = new Map(transcript.chunks.map((chunk) => [chunk.id, chunk]));
    const listed = new Map(loaded.map((passage) => [passage.chunkId, passage]));
    for (const [chunkId, liveCount] of Object.entries(transcript.askCounts ?? {})) {
      const passage = listed.get(chunkId);
      if (passage) {
        listed.set(chunkId, { ...passage, count: Math.max(passage.count, liveCount) });
        continue;
      }
      const chunk = chunkById.get(chunkId);
      if (liveCount < MIN_ASKERS || !chunk?.createdAt) continue;
      listed.set(chunkId, {
        chunkId,
        createdAt: new Date(chunk.createdAt).toISOString(),
        text: parseMessageBody(chunk.body).text,
        count: liveCount,
        groupChat: null,
      });
    }
    return [...listed.values()]
      .filter(({ chunkId }) => !transcript.historyLoaded || chunkById.has(chunkId))
      .map((passage) =>
        passage.chunkId in groupChatUpdates ? { ...passage, groupChat: groupChatUpdates[passage.chunkId] } : passage,
      )
      .sort(byMostAsked);
  }, [loaded, groupChatUpdates, transcript.chunks, transcript.askCounts, transcript.historyLoaded]);

  return { status, passages, retry: load };
}
