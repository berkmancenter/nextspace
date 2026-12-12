import { useRouter } from 'next/router';
import { UIEvent, useEffect, useRef, useState } from 'react';

import {
  PseudonymousMessage,
  ModeratorInsightsMessage,
  ModeratorMetricsMessage,
  ModeratorQuestionResultsMessage,
  ErrorMessage,
  AskedPassage,
  TranscriptFocus,
} from '../types.internal';
import { Api, GetChannelPasscode, RetrieveData, QueryParamsError, emitWithTokenRefresh } from '../utils';

import { Errors, ParamErrors, Transcript } from '../components/';
import { AskedPassages } from '../components/AskedPassages';
import { CheckAuthHeader, createConversationFromData, isFeatureEnabled, resolveConversationBotName } from '../utils/Helpers';
import { useSessionJoin } from '../hooks/useSessionJoin';
import { useTranscriptChunks } from '../hooks/useTranscriptChunks';
import { useAskedPassages } from '../hooks/useAskedPassages';
import { AuthType } from '../types.internal';
import { useAnalytics } from '../hooks/useAnalytics';
import { useSetConversationType, useSetBotName } from '../context/ConversationTypeContext';
import { trackConversationEvent } from '../utils/analytics';
import { deriveEventState } from '../utils/eventState';

export const getServerSideProps = async (context: { req: any }) => {
  return CheckAuthHeader(context.req.headers);
};

// Zoomed screens can stop a scroll a fraction of a pixel short of the bottom
const FEED_BOTTOM_SLACK_PX = 8;

// Which moderator-channel messages this view renders, shared by the initial fetch and the
// gap-reconnect refetch so the two never disagree on which message shapes to keep.
const isModeratorViewMessage = (message: PseudonymousMessage) =>
  message.channels![0] === 'moderator' &&
  (message.body.hasOwnProperty('insights') ||
    message.body.hasOwnProperty('metrics') ||
    message.body.type === 'questionResults');

function ModeratorScreen({ authType }: { authType: AuthType }) {
  const router = useRouter();

  // Initialize page-level analytics
  useAnalytics({ pageType: 'moderator' });

  const setConversationType = useSetConversationType();
  const setBotName = useSetBotName();

  /* Clear the shared conversation type and bot name when the event changes so the Quick
     Guide doesn't show stale commands/names while the new conversation loads.
     The cleanup also handles navigating from moderator → participant view:
     both pages share the same conversationId, so the dep-change effect won't
     fire on the new page — unmount cleanup is the only thing that clears it. */
  useEffect(() => {
    setConversationType(null);
    setBotName('Berkie');
    return () => {
      setConversationType(null);
      setBotName('Berkie');
    };
    // setConversationType and setBotName are context setters — stable references.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.query.conversationId]);

  const [generalError, setGeneralError] = useState<string | null>(null);
  const [paramsError, setParamsError] = useState<{ header: string; params: string[] } | null>(null);
  const [conversationName, setConversationName] = useState<string>('');
  const [messages, setMessages] = useState<PseudonymousMessage[]>([]);

  const [conversationActive, setConversationActive] = useState<boolean>(true);
  const [moderatorSupportEnabled, setModeratorSupportEnabled] = useState<boolean>(true);
  const [unpackerOn, setUnpackerOn] = useState<boolean>(false);
  const [eventEnded, setEventEnded] = useState<boolean>(false);
  const [passageFocus, setPassageFocus] = useState<TranscriptFocus | null>(null);
  // Survives clearing the focus, since Transcript won't scroll again to a request ID it has already shown
  const passageRequestIdRef = useRef(0);

  const [transcriptPasscode, setTranscriptPasscode] = useState<string>('');
  const [modPasscode, setModPasscode] = useState<string>('');
  const [messageFocusTimeRange, setMessageFocusTimeRange] = useState<{
    start: Date;
    end: Date;
  } | null>(null);

  const scrollViewRef = useRef<HTMLDivElement>(null);
  const feedAtBottomRef = useRef(true);

  const transcriptEnabled = !!transcriptPasscode;
  const askedPassagesShown = unpackerOn && transcriptEnabled;

  // Use custom hook for session joining
  const { socket, isConnected, errorMessage: sessionError, lastReconnectTime } = useSessionJoin();
  const transcript = useTranscriptChunks({
    socket: transcriptPasscode ? socket : null,
    conversationId: router.query.conversationId as string,
    transcriptPasscode,
    lastReconnectTime,
    setErrorMessage: setGeneralError,
  });
  const askedPassages = useAskedPassages({
    socket,
    conversationId: router.query.conversationId as string,
    moderatorPasscode: modPasscode,
    enabled: askedPassagesShown,
    transcript,
    lastReconnectTime,
  });

  useEffect(() => {
    if (!router.isReady || !socket || !Api.get().getAccessToken()) return;
    const queryError = QueryParamsError(router.query, 'moderator');
    if (queryError) {
      setParamsError(queryError);
      return;
    }

    const messageHandler = (data: PseudonymousMessage) => {
      console.log('New message:', data);
      if (data.channels![0] === 'moderator') {
        setMessages((prevMessages) => [...prevMessages, data]);
      }
    };

    // Attach listener immediately, before async fetch
    socket.on('message:new', messageHandler);

    async function fetchConversationData() {
      if (!router.isReady || !Api.get().getAccessToken()) return;

      const config = await Api.get().GetConfig();

      const transcriptPasscodeParam = GetChannelPasscode('transcript', router.query, setGeneralError);
      const modPasscodeParam = GetChannelPasscode('moderator', router.query, setGeneralError);

      // Store transcript passcode for Transcript component
      if (transcriptPasscodeParam) {
        setTranscriptPasscode(transcriptPasscodeParam);
      }

      // Store mod passcode so the join effect can use it (and re-use it on reconnect)
      if (modPasscodeParam) {
        setModPasscode(modPasscodeParam);
      }

      let moderatorChannelsQuery = `?channel=moderator,${modPasscodeParam}`;

      // Fetch conversation details
      const conversationResponse: any = await RetrieveData(
        `conversations/${router.query.conversationId}`,
        Api.get().getAccessToken(),
      );

      // Catch conversation not found
      if (
        !conversationResponse ||
        (conversationResponse &&
          'error' in conversationResponse &&
          conversationResponse.message?.message.includes('not found'))
      ) {
        setParamsError({ header: 'Conversation Not Found', params: [] });
        return;
      }

      if (conversationResponse && !('error' in conversationResponse)) {
        setConversationName(conversationResponse.name || '');
        setConversationActive(conversationResponse.active ?? true);
        setEventEnded(deriveEventState(conversationResponse) === 'past');
        const hasModeratorSupport = (conversationResponse.features ?? []).some(
          (f: { name: string; enabled: boolean }) => f.name === 'moderatorSupport' && f.enabled === true,
        );
        setModeratorSupportEnabled(hasModeratorSupport);
        // Needed so the Quick Guide can filter commands by type name —
        // the raw API response only carries a type ID, not the resolved object.
        const conversation = await createConversationFromData(conversationResponse);
        setConversationType(conversation.type);
        setUnpackerOn(isFeatureEnabled('unpacker', conversationResponse.features, conversation.type?.features));
        setBotName(resolveConversationBotName(conversation, config.conversationBotName));
      }

      // Fetch messages
      const conversationMessagesResponse: PseudonymousMessage[] | ErrorMessage = await RetrieveData(
        `messages/${router.query.conversationId}${moderatorChannelsQuery}`,
        Api.get().getAccessToken(),
      );

      if (conversationMessagesResponse && 'error' in conversationMessagesResponse) {
        // Catch conversation not found
        if (conversationMessagesResponse.message?.message.includes('not found'))
          setParamsError({ header: 'Conversation Not Found', params: [] });
        // Catch incorrect passcode
        else if (conversationMessagesResponse.message?.message.toLocaleLowerCase().includes('incorrect passcode'))
          setParamsError({ header: 'Incorrect Passcode', params: ['moderator'] });
        else setGeneralError(conversationMessagesResponse.message?.message || 'Failed to fetch conversation messages.');
        return;
      } else if (Array.isArray(conversationMessagesResponse)) {
        setMessages((conversationMessagesResponse as PseudonymousMessage[]).filter(isModeratorViewMessage));
      }

      // Conversation join is handled by the dedicated useEffect below,
      // which also re-joins on every socket reconnection.
    }

    fetchConversationData();

    // Cleanup
    return () => {
      socket?.off('message:new', messageHandler);
    };
  }, [router, socket]);

  // Re-fetch moderator message history when the socket reconnects after a
  // significant gap (user was on another tab/app for a while).
  useEffect(() => {
    if (!lastReconnectTime || !router.query.conversationId || !modPasscode) return;

    console.log('Moderator re-fetching message history after gap-reconnect...');
    RetrieveData(`messages/${router.query.conversationId}?channel=moderator,${modPasscode}`, Api.get().getAccessToken())
      .then((msgs) => {
        if (Array.isArray(msgs)) {
          setMessages((msgs as PseudonymousMessage[]).filter(isModeratorViewMessage));
        }
      })
      .catch((err) => console.error('Error re-fetching moderator messages:', err));
  }, [lastReconnectTime]);

  // Join the moderator channel once the passcode is known, and re-join on
  // every socket reconnection (e.g. after a token refresh or network drop).
  useEffect(() => {
    if (!socket || !router.query.conversationId || !modPasscode) return;

    const joinModerator = () => {
      // Always read the current token so re-joins after a refresh use the
      // new token rather than the one captured at socket-creation time.
      emitWithTokenRefresh(
        socket,
        'conversation:join',
        {
          conversationId: router.query.conversationId,
          token: Api.get().getAccessToken(),
          channel: { name: 'moderator', passcode: modPasscode },
        },
        () => console.log('Successfully joined moderator conversation'),
        (error) => console.error('Error sending conversation:join message:', error),
      );
    };

    // Initial join
    joinModerator();

    // Re-join on every subsequent reconnection (e.g. after token refresh)
    socket.on('connect', joinModerator);

    return () => {
      socket.off('connect', joinModerator);
    };
  }, [socket, router.query.conversationId, modPasscode]);

  useEffect(() => {
    if (!socket) return;
    const markEnded = () => setEventEnded(true);
    const markStarted = () => setEventEnded(false);
    socket.on('conversation:stopped', markEnded);
    socket.on('conversation:started', markStarted);
    return () => {
      socket.off('conversation:stopped', markEnded);
      socket.off('conversation:started', markStarted);
    };
  }, [socket]);

  const trackFeedPosition = (event: UIEvent<HTMLDivElement>) => {
    const feed = event.currentTarget;
    feedAtBottomRef.current = feed.scrollHeight - feed.scrollTop - feed.clientHeight < FEED_BOTTOM_SLACK_PX;
  };

  const keepNewestInView = () => {
    const feed = scrollViewRef.current;
    if (feed && feedAtBottomRef.current) feed.scrollTop = feed.scrollHeight;
  };

  useEffect(() => keepNewestInView(), [messages]);

  useEffect(() => {
    const feed = scrollViewRef.current;
    if (!feed || typeof ResizeObserver === 'undefined') return;
    // A browser keeps a shrinking box's distance from its top, so opening the drawer below would hide the newest cards
    const observer = new ResizeObserver(() => keepNewestInView());
    observer.observe(feed);
    return () => observer.disconnect();
  }, [paramsError]);

  const renderMessageBody = (message: PseudonymousMessage) => {
    // Check for insights array in body (handles multiple pseudonyms)
    if (message.body.hasOwnProperty('insights') && Array.isArray(message.body.insights)) {
      return (
        <div className="space-y-3">
          {(message as ModeratorInsightsMessage).body.insights.map((insight: any, index: number) => (
            <div
              key={index}
              className="border border-[#E5E7EB] rounded-xl bg-white p-3"
              style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}
            >
              <div className="flex items-center justify-between mb-1.5">
                {insight.source === 'participant' ? (
                  <span className="inline-flex items-center text-xs font-bold tracking-widest uppercase px-2 py-0.5 rounded-full bg-[#DDD6FE] text-[#4A0979]">
                    Question
                  </span>
                ) : (
                  <span className="inline-flex items-center text-xs font-bold tracking-widest uppercase px-2 py-0.5 rounded-full bg-[#EEEDFB] text-[#2E2BA8] border border-[#C8C6F2]">
                    AI Insight
                  </span>
                )}
              </div>
              <p className="text-base text-[#1F2937] leading-relaxed">{insight.value}</p>
              {insight.recommendations && insight.recommendations.length > 0 && (
                <div
                  className="mt-3 rounded-lg overflow-hidden"
                  style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.04)', border: '1px solid #E8C9A9' }}
                >
                  <div className="px-3 py-1.5 flex items-center gap-1.5 bg-[#B25B19]">
                    <span className="text-white font-bold text-xs uppercase tracking-widest">&#9654; Suggested Actions</span>
                  </div>
                  <ul className="bg-[#FBEEDE] divide-y divide-[#E8C9A9]">
                    {insight.recommendations.map((rec: string, rIdx: number) => (
                      <li key={rIdx} className="flex items-start gap-3 px-4 py-2.5">
                        <span className="mt-0.5 flex-shrink-0 w-5 h-5 rounded-full bg-[#B25B19] text-white text-xs font-bold flex items-center justify-center">
                          {rIdx + 1}
                        </span>
                        <span className="text-base font-medium text-[#6B3812]">{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      );
    } else if (message.body.hasOwnProperty('metrics') && Array.isArray(message.body.metrics)) {
      const metrics = message.body.metrics;
      const metricSpans = metrics.map((m: any, i: number) => {
        const lastInList = i === metrics.length - 1;
        // Create quoted name with proper formatting
        return (
          <span key={`metric-${i}`}>
            &ldquo;{m.name.toWellFormed()}&rdquo;
            {!lastInList ? ', ' : ''}
          </span>
        );
      });

      return (
        <div className="border border-[#E5E7EB] rounded-xl bg-white p-3" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="inline-flex items-center text-xs font-bold tracking-widest uppercase px-2 py-0.5 rounded-full bg-[#FAE8C6] text-[#7E6017]">
              Reaction
            </span>
          </div>
          <div className="text-medium-slate-blue font-bold text-base">
            The audience is expressing&nbsp;
            {metricSpans}.
          </div>
        </div>
      );
    } else if (message.body.type === 'questionResults') {
      const { questionType, question, results } = (message as ModeratorQuestionResultsMessage).body.questionResults;
      const isWarmUp = questionType === 'warmUpQuestion';
      const totalCount = results.reduce((sum: number, r: { count: number }) => sum + r.count, 0);
      const barColor = isWarmUp ? '#2F9E6B' : '#4338CA';

      return (
        <div className="border border-[#E5E7EB] rounded-xl bg-white p-3" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}>
          <div className="flex items-center gap-2 mb-1.5">
            {isWarmUp ? (
              <span className="inline-flex items-center text-xs font-bold tracking-widest uppercase px-2 py-0.5 rounded-full bg-[#D1F5E0] text-[#166B3D]">
                Warm-up Results
              </span>
            ) : (
              <span className="inline-flex items-center text-xs font-bold tracking-widest uppercase px-2 py-0.5 rounded-full bg-[#E0E7FF] text-[#3730A3]">
                Question Results
              </span>
            )}
          </div>
          <p className="text-base font-bold text-[#1F2937] mb-2">{question}</p>
          <div className="space-y-2.5">
            {results.map((result: { label: string; count: number; examples?: string[] }, i: number) => {
              const pct = totalCount > 0 ? Math.round((result.count / totalCount) * 100) : 0;
              return (
                <div key={`${result.label}-${i}`}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-medium text-[#1F2937]">{result.label}</span>
                    <span className="text-sm text-[#6B7280] flex-shrink-0">
                      {result.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#F3F4F6] overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: barColor }} />
                  </div>
                  {/* Warm-up answers are private prompt replies, not something participants agreed
                      to have quoted verbatim to the moderator — only the aggregate counts are shown. */}
                  {!isWarmUp && result.examples && result.examples.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5">
                      {result.examples.map((example: string, exIdx: number) => (
                        <li key={exIdx} className="text-sm text-[#6B7280] italic pl-3 border-l-2 border-[#E5E7EB]">
                          &ldquo;{example}&rdquo;
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    } else if (message.body.hasOwnProperty('preset') && message.body.hasOwnProperty('text')) {
      return <div>{(message.body as { text: string; preset: boolean }).text}</div>;
    } else {
      // Log unknown message formats to console instead of displaying
      console.log('Unknown message format:', message);
      return null;
    }
  };

  const selectPassage = (passage: AskedPassage) => {
    trackConversationEvent(
      router.query.conversationId as string,
      'moderator',
      'asked_passage_clicked',
      'jump_to_transcript',
    );
    setMessageFocusTimeRange(null);
    passageRequestIdRef.current += 1;
    setPassageFocus({ chunkIds: [passage.chunkId], requestId: passageRequestIdRef.current });
  };

  return (
    <div className="flex flex-col lg:flex-row h-[calc(100vh-96px)] overflow-hidden">
      {/* Display general or session error if present, if no parameter errors are present */}
      {(generalError || sessionError) && !paramsError && (
        <Errors generalError={generalError} sessionError={sessionError} setGeneralError={setGeneralError} />
      )}

      {/* Display parameter errors if present */}
      {paramsError ? (
        <ParamErrors paramsError={paramsError} />
      ) : (
        <>
          {/* Transcript view on top for mobile, right side for desktop - only render if enabled */}
          {transcriptEnabled && (
            <div className="lg:order-2">
              <Transcript
                category="moderator"
                focusTimeRange={messageFocusTimeRange}
                focusPassage={passageFocus}
                transcript={transcript}
                conversationId={router.query.conversationId as string}
                transcriptPasscode={transcriptPasscode}
                moderatorPasscode={modPasscode}
                showControls={true}
              />
            </div>
          )}

          {/* Main moderator content below transcript on mobile, left side on desktop */}
          <div className="flex-1 flex flex-col relative overflow-hidden lg:order-1">
            {/*  Insights/analytics view */}
            <div
              ref={scrollViewRef}
              onScroll={trackFeedPosition}
              className="min-h-0 flex-1 overflow-y-auto px-8 pt-4"
              id="scroll-view"
            >
              <div className="mt-2 max-w-full">
                <h2 className="text-2xl font-bold mb-4">
                  Hi Mod! Welcome to your&nbsp;
                  <span className="text-medium-slate-blue">{conversationName}</span>
                  &nbsp; event.
                </h2>
                {conversationActive && !moderatorSupportEnabled && (
                  <p className="font-medium mb-4">
                    Moderator question submission is not enabled for this conversation. No audience questions will be
                    received here.
                  </p>
                )}
                <div aria-live="polite">
                  {messages.length > 0
                    ? messages.map((message: ModeratorMetricsMessage, index) => (
                        <div
                          className={`flex flex-col lg:flex-row justify-start mb-4 p-3 ${
                            transcriptEnabled && 'cursor-pointer hover:bg-yellow-50'
                          }`}
                          key={index}
                          onClick={() => {
                            // Track metrics click-through
                            const conversationId = router.query.conversationId as string;
                            trackConversationEvent(conversationId, 'moderator', 'metrics_clicked', 'jump_to_transcript');

                            setPassageFocus(null);
                            // Set the time range for the transcript to focus on
                            setMessageFocusTimeRange({
                              start: new Date(message.body.timestamp.start),
                              end: new Date(message.body.timestamp.end),
                            });
                          }}
                        >
                          <span className="text-neutral-900 text-xs font-normal min-w-40">
                            {typeof message.body === 'object' && 'timestamp' in message.body && (
                              <>
                                {`${new Date(message.body.timestamp.start).toLocaleTimeString()} -`}
                                <br />
                                {`${new Date(message.body.timestamp.end).toLocaleTimeString()}`}
                              </>
                            )}
                          </span>
                          <div className="flex-1 min-w-0">{renderMessageBody(message)}</div>
                        </div>
                      ))
                    : moderatorSupportEnabled && <p>No messages yet.</p>}
                </div>
              </div>
            </div>
            {askedPassagesShown && (
              <AskedPassages
                conversationId={router.query.conversationId as string}
                status={askedPassages.status}
                passages={askedPassages.passages}
                onRetry={askedPassages.retry}
                eventEnded={eventEnded}
                selectedChunkId={passageFocus?.chunkIds[0] ?? null}
                onSelect={selectPassage}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default ModeratorScreen;
