import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AskedPassage,
  AskedPassagesResponse,
  AskedPassagesStatus,
  ErrorMessage,
  GroupChatUpdates,
  UnpackGroupPostEvent,
  UseAskedPassagesParams,
} from '../types.internal';
import { Api, RetrieveData } from '../utils';
import { parseMessageBody } from '../utils/Helpers';

// The server lists a passage from this many people, so a live count joins the list at the same point
const MIN_ASKERS = 2;

const byMostAsked = (a: AskedPassage, b: AskedPassage) => b.count - a.count || b.createdAt.localeCompare(a.createdAt);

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
  const reloadedForChunkIdsRef = useRef(new Set<string>());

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
      const listedIds = new Set(response.passages.map(({ chunkId }) => chunkId));
      // The response is newer than earlier updates only for the passages it lists
      setGroupChatUpdates((previous) => ({
        ...Object.fromEntries(Object.entries(previous).filter(([chunkId]) => !listedIds.has(chunkId))),
        ...arrivedDuringLoad,
      }));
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
    for (const [chunkId, liveCount] of Object.entries(transcript.askCounts)) {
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
      .filter(({ chunkId }) => {
        const chunk = chunkById.get(chunkId);
        // A caption a moderator hid stays on the page with no body
        if (chunk && chunk.body === null) return false;
        return !transcript.historyLoaded || !!chunk;
      })
      .map((passage) =>
        passage.chunkId in groupChatUpdates ? { ...passage, groupChat: groupChatUpdates[passage.chunkId] } : passage,
      )
      .sort(byMostAsked);
  }, [loaded, groupChatUpdates, transcript.chunks, transcript.askCounts, transcript.historyLoaded]);

  // A passage that joined from a live count has no Group Chat status yet, and the page may have missed its post
  useEffect(() => {
    if (status !== 'ready') return;
    const loadedIds = new Set(loaded.map(({ chunkId }) => chunkId));
    const joinedLive = passages.filter(
      ({ chunkId }) => !loadedIds.has(chunkId) && !reloadedForChunkIdsRef.current.has(chunkId),
    );
    if (joinedLive.length === 0) return;
    joinedLive.forEach(({ chunkId }) => reloadedForChunkIdsRef.current.add(chunkId));
    load();
  }, [status, loaded, passages]);

  return { status, passages, retry: load };
}
