import { useState, useCallback, useEffect, useRef } from 'react';
import { PseudonymousMessage } from '../types.internal';
import { Api, RetrieveData, getPollResponseCounts, inspectPoll } from '../utils';
import { parseMessageBody } from '../utils/Helpers';

/**
 * Parameters required for the useConversationMessages hook.
 */
export interface UseConversationMessagesParams {
  /** The ID of the current user participating in the conversation. */
  userId: string | null;
  /** The pseudonym of the current user, used to filter messages and replies. */
  pseudonym: string | null;
  /** The ID of the agent associated with the conversation, used to fetch assistant messages. */
  agentId: string | null;
  /** An array of agent IDs associated with the conversation, used to fetch all assistant messages. */
  agentIds: string[];
  /** The passcode for accessing chat messages in the conversation. */
  chatPasscode: string;
  /** Which channel group chat actually uses on the wire: 'pregame' or 'chat'. Defaults to 'chat'. */
  groupChatChannelName?: 'chat' | 'pregame';
  /** Whether the user has completed the initial join process for the conversation. */
  initialJoinComplete: boolean;
  /** A mutable reference to an array of introductory chat messages, used to prepend to fetched chat messages. */
  chatIntroRef: React.MutableRefObject<PseudonymousMessage[]>;
  /** A mutable reference to an array of introductory assistant messages, used to prepend to fetched assistant messages. */
  assistantIntroRef: React.MutableRefObject<PseudonymousMessage[]>;
  /** The unique identifier for the current conversation, used to fetch messages. */
  conversationId: string | undefined;
  /**
   * Hide/unhide verdicts an admin has applied optimistically and the server has not yet answered,
   * by message id. A fetch started before the answer would otherwise bring back the old flag.
   */
  pendingHiddenRef?: React.MutableRefObject<Map<string, boolean>>;
}

/**
 * Return type for the useConversationMessages hook.
 * Contains the state and functions for managing assistant and chat messages, poll counts, unread reply counts, and fetching messages.
 */
export interface UseConversationMessagesReturn {
  assistantMessages: PseudonymousMessage[];
  setAssistantMessages: React.Dispatch<React.SetStateAction<PseudonymousMessage[]>>;
  chatMessages: PseudonymousMessage[];
  setChatMessages: React.Dispatch<React.SetStateAction<PseudonymousMessage[]>>;
  pollCounts: Record<string, Record<string, number>>;
  setPollCounts: React.Dispatch<React.SetStateAction<Record<string, Record<string, number>>>>;
  unreadChatReplyCount: number;
  unreadAssistantReplyCount: number;
  messagesWithUnreadReplies: Set<string>;
  setMessagesWithUnreadReplies: React.Dispatch<React.SetStateAction<Set<string>>>;
  assistantMessagesWithUnreadReplies: Set<string>;
  setAssistantMessagesWithUnreadReplies: React.Dispatch<React.SetStateAction<Set<string>>>;
  fetchAllAssistantMessages: () => Promise<void>;
  fetchChatMessages: () => Promise<void>;
}
/**
 * Fetches replies for the given pseudonymous messages and inserts them into the message array, maintaining chronological order.
 * @param messages The array of pseudonymous messages for which to fetch and insert replies.
 * @returns A promise that resolves to an array of pseudonymous messages including the original messages and their fetched replies, sorted by creation date.
 */
async function fetchAndInsertReplies(messages: PseudonymousMessage[]): Promise<PseudonymousMessage[]> {
  const messagesWithReplies = messages.filter((msg) => msg.replyCount && msg.replyCount > 0);

  if (messagesWithReplies.length === 0) {
    return messages;
  }

  const repliesPromises = messagesWithReplies.map(async (msg) => {
    try {
      const replies = await RetrieveData(`messages/${msg.id}/replies`, Api.get().getAccessToken());
      if ('error' in replies) {
        console.error(`Error fetching replies for message ${msg.id}: ${replies.message?.message}`);
        return [];
      }
      return Array.isArray(replies) ? replies : [];
    } catch (error) {
      console.error(`Error fetching replies for message ${msg.id}:`, error);
      return [];
    }
  });

  const allRepliesArrays = await Promise.all(repliesPromises);
  const allReplies = allRepliesArrays.flat();

  const combinedMessages = [...messages, ...allReplies].sort((a, b) => {
    const dateA = new Date(a.createdAt!).getTime();
    const dateB = new Date(b.createdAt!).getTime();
    return dateA - dateB;
  });

  return combinedMessages;
}

/**
 * Custom hook to manage conversation messages, including assistant and chat messages, poll counts, and unread reply counts.
 * See {@link UseConversationMessagesParams} for parameter details.
 * @returns An object containing state and functions for managing messages and their related data.
 */
/**
 * A json message's body as an object, or null. A body that is not valid JSON is skipped rather than thrown, because the
 * parse error quotes part of the message text and would end up in the error log.
 */
const jsonBody = (message: PseudonymousMessage): any => {
  if (message.bodyType !== 'json') return null;
  if (typeof message.body !== 'string') return message.body;
  try {
    return JSON.parse(message.body);
  } catch {
    return null;
  }
};

export function useConversationMessages({
  userId,
  pseudonym,
  agentId,
  agentIds,
  chatPasscode,
  groupChatChannelName = 'chat',
  initialJoinComplete,
  chatIntroRef,
  assistantIntroRef,
  conversationId,
  pendingHiddenRef,
}: UseConversationMessagesParams): UseConversationMessagesReturn {
  const [assistantMessages, setAssistantMessages] = useState<PseudonymousMessage[]>([]);
  const [chatMessages, setChatMessages] = useState<PseudonymousMessage[]>([]);
  const [pollCounts, setPollCounts] = useState<Record<string, Record<string, number>>>({});
  const [chatPreviousReplyCounts, setChatPreviousReplyCounts] = useState<Map<string, number>>(new Map());
  const [assistantPreviousReplyCounts, setAssistantPreviousReplyCounts] = useState<Map<string, number>>(new Map());
  const [messagesWithUnreadReplies, setMessagesWithUnreadReplies] = useState<Set<string>>(new Set());
  const [assistantMessagesWithUnreadReplies, setAssistantMessagesWithUnreadReplies] = useState<Set<string>>(new Set());
  // Mirrors groupChatChannelName for fetchChatMessages' in-flight requests: a pregame history
  // fetch still running when the channel switches to chat would otherwise resolve last and
  // overwrite the live channel's history with stale pregame messages.
  const groupChatChannelNameRef = useRef(groupChatChannelName);
  useEffect(() => {
    groupChatChannelNameRef.current = groupChatChannelName;
  }, [groupChatChannelName]);

  const trackReplyCountChanges = (
    messages: PseudonymousMessage[],
    replyFilter: (reply: PseudonymousMessage) => boolean,
    previousReplyCounts: Map<string, number>,
    currentUnreadSet: Set<string>,
  ): { newReplyCounts: Map<string, number>; updatedUnreadSet: Set<string> } => {
    const threadMap = new Map<string, PseudonymousMessage[]>();
    messages
      .filter((m) => m.parentMessage)
      .forEach((reply) => {
        const parentId = reply.parentMessage!;
        if (!threadMap.has(parentId)) threadMap.set(parentId, []);
        threadMap.get(parentId)!.push(reply);
      });

    const updatedUnreadSet = new Set(currentUnreadSet);
    const newReplyCounts = new Map<string, number>();

    threadMap.forEach((replies, parentId) => {
      const countableReplies = replies.filter(replyFilter);
      const currentCount = countableReplies.length;
      const previousCount = previousReplyCounts.get(parentId);

      newReplyCounts.set(parentId, currentCount);

      if (previousCount !== undefined && currentCount > previousCount) {
        updatedUnreadSet.add(parentId);
      }
    });

    return { newReplyCounts, updatedUnreadSet };
  };

  const loadPollData = async (messages: PseudonymousMessage[]) => {
    const pollMessages = messages.filter((m) => {
      const body = jsonBody(m);
      return body?.type === 'poll' && body?.whenResultsVisible === 'always';
    });
    if (pollMessages.length === 0) return;

    await Promise.all(
      pollMessages.map(async (m) => {
        const body = jsonBody(m);
        const [counts, pollData] = await Promise.all([getPollResponseCounts(body.pollId), inspectPoll(body.pollId)]);
        setPollCounts((prev) => ({ ...prev, [body.pollId]: counts }));
        if (pollData?.choices) {
          const selected = pollData.choices.find((c: any) => c.isSelected);
          if (selected) body.initialVotedChoice = selected.text;
        }
      }),
    );
  };

  const fetchAllAssistantMessages = useCallback(async (): Promise<void> => {
    if (!userId || !agentId || !conversationId) return;

    try {
      const allFetched = await Promise.all(
        agentIds.map((id) =>
          RetrieveData(`messages/${conversationId}?channel=direct-${userId}-${id}`, Api.get().getAccessToken()),
        ),
      );

      let allMessages = allFetched
        .flatMap((result) => (Array.isArray(result) ? result : []))
        .filter((m) => parseMessageBody(m.body)?.type !== 'intro');

      allMessages.sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime());

      if (allMessages.length > 0) {
        const messagesWithReplies = await fetchAndInsertReplies(allMessages);
        setAssistantMessages([...assistantIntroRef.current, ...messagesWithReplies]);
      }
    } catch (error) {
      console.error('Error fetching assistant messages:', error);
    }
  }, [userId, agentId, agentIds, conversationId, assistantIntroRef]);

  const fetchChatMessages = useCallback(async (): Promise<void> => {
    const fetchedForChannel = groupChatChannelName;
    try {
      const fetched = await RetrieveData(
        `messages/${conversationId}?channel=${groupChatChannelName},${chatPasscode}`,
        Api.get().getAccessToken(),
      );
      // The channel switched (e.g. pregame -> chat) while this request was in flight; applying
      // its result now would overwrite the live channel's history with stale pregame messages.
      if (fetchedForChannel !== groupChatChannelNameRef.current) return;

      if (Array.isArray(fetched)) {
        const nonIntros = fetched.filter((m) => parseMessageBody(m.body)?.type !== 'intro');
        const messagesWithReplies = await fetchAndInsertReplies(nonIntros);
        await loadPollData(messagesWithReplies);
        // The fetch may have been answered before the server saw an admin's hide or unhide still in
        // flight, so that verdict stays on top of what was read.
        const pending = pendingHiddenRef?.current;
        const settled = pending?.size
          ? messagesWithReplies.map((m) => {
              if (!m.id || !pending.has(m.id) || Boolean(m.hidden) === pending.get(m.id)) return m;
              const { hidden: _read, ...rest } = m;
              return pending.get(m.id) ? { ...rest, hidden: true } : rest;
            })
          : messagesWithReplies;
        setChatMessages([...chatIntroRef.current, ...settled]);
      }
    } catch (error) {
      console.error('Error fetching chat messages:', error);
    }
  }, [conversationId, chatPasscode, groupChatChannelName, chatIntroRef, pendingHiddenRef]);

  useEffect(() => {
    const { newReplyCounts, updatedUnreadSet } = trackReplyCountChanges(
      chatMessages,
      (r) => r.pseudonym !== pseudonym,
      chatPreviousReplyCounts,
      messagesWithUnreadReplies,
    );

    setChatPreviousReplyCounts(newReplyCounts);
    setMessagesWithUnreadReplies(updatedUnreadSet);
    // chatPreviousReplyCounts and messagesWithUnreadReplies are intentionally omitted:
    // adding them would cause an infinite loop since this effect updates both.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatMessages, pseudonym]);

  useEffect(() => {
    const { newReplyCounts, updatedUnreadSet } = trackReplyCountChanges(
      assistantMessages,
      (r) => r.fromAgent,
      assistantPreviousReplyCounts,
      assistantMessagesWithUnreadReplies,
    );

    setAssistantPreviousReplyCounts(newReplyCounts);
    setAssistantMessagesWithUnreadReplies(updatedUnreadSet);
    // assistantPreviousReplyCounts and assistantMessagesWithUnreadReplies are intentionally
    // omitted: adding them would cause an infinite loop since this effect updates both.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistantMessages, pseudonym]);

  useEffect(() => {
    if (!chatPasscode || !conversationId || !initialJoinComplete) return;
    fetchChatMessages();
  }, [chatPasscode, conversationId, fetchChatMessages, initialJoinComplete]);

  useEffect(() => {
    if (!initialJoinComplete) return;
    fetchAllAssistantMessages();
  }, [fetchAllAssistantMessages, initialJoinComplete]);

  return {
    assistantMessages,
    setAssistantMessages,
    chatMessages,
    setChatMessages,
    pollCounts,
    setPollCounts,
    unreadChatReplyCount: messagesWithUnreadReplies.size,
    unreadAssistantReplyCount: assistantMessagesWithUnreadReplies.size,
    messagesWithUnreadReplies,
    setMessagesWithUnreadReplies,
    assistantMessagesWithUnreadReplies,
    setAssistantMessagesWithUnreadReplies,
    fetchAllAssistantMessages,
    fetchChatMessages,
  };
}
