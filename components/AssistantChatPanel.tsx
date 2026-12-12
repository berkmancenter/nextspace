import React, { memo, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme, useMediaQuery, Button, IconButton, Tooltip } from '@mui/material';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import {
  AssistantMessage,
  UserMessage,
  JargonClarificationMessage,
  UnpackExplanationMessage,
  CatchUpSummaryMessage,
} from '../components/messages';
import { MessageInput } from './MessageInput';
import { SlashCommand, createSlashCommandEnhancer } from './enhancers/slashCommandEnhancer';
import {
  ControlledInputConfig,
  PseudonymousMessage,
  FeedbackConfig,
  TranscriptPassageRef,
  UnpackExplanation,
  UnpackShareOutcome,
  CatchUpControl,
} from '../types.internal';
import { getAvatarStyle, getAssistantAvatarStyle } from '../utils/avatarUtils';
import { useAutoScroll } from '../hooks/useAutoScroll';
import { getTimestampVisibility, parseMessageBody } from '../utils/Helpers';
import { buildCatchUpRequest, describeCatchUpRequest, formatTime, pickCatchUpChunks } from '../utils/catchUp';
import { indexUnpackVisuals, isUnpackVisual } from '../utils/unpackPassage';
import { components } from '../types';
import { BotIcon } from './BotIcon';
import { MediaLightbox } from './MediaLightbox';
import { ThreadedMessage } from './ThreadedMessage';
import { ThreadPanel } from './ThreadPanel';
import { ModSuggestButton } from './messages/ModSuggestButton';

type UnpackRequestBody = components['schemas']['UnpackRequestBody'];

const privateChatMessageElementId = (messageId: string) => `private-chat-message-${messageId}`;

// Early catch-up answers reused this type with mode lastMinute; only passage explanations get the card.
const isPassageCard = (message: PseudonymousMessage) =>
  message.body?.type === 'unpack_explanation' && (message.body as UnpackExplanation).mode === 'passage';

interface AssistantChatPanelProps {
  messages: PseudonymousMessage[];
  pseudonym: string | null;
  pseudonymFunFact?: string;
  waitingForResponse: boolean;
  controlledMode: ControlledInputConfig | null;
  slashCommands: SlashCommand[];
  eventName?: string;
  botName: string;
  inputValue?: string;
  onInputChange?: (value: string) => void;
  onSendMessage: (message: string, parentMessageId?: string) => Promise<boolean>;
  onExitControlledMode: () => void;
  onPromptSelect: (prompt: string, promptMessageId?: string) => void;
  userId: string | null;
  feedbackConfig?: FeedbackConfig;
  messagesWithUnreadReplies?: Set<string>;
  onMarkAsRead?: (messageId: string) => void;
  inactive?: boolean;
  /** Called with no argument for a fresh catch-up, or with the failed request to resend it. */
  onCatchUp?: (retryOf?: UnpackRequestBody) => void;
  /** Leave out to hide the Catch me up button. Separate from `onCatchUp`, which Try again uses. */
  catchUp?: CatchUpControl;
  /**
   * Looked up by ID to list the passages in a catch-up request. Leave out when the page has no
   * transcript loaded: Try again is then hidden for a typed catch-up, which needs passages to pick.
   */
  transcriptChunks?: PseudonymousMessage[];
  /** Puts keyboard focus in the message box when the panel opens. */
  focusInputOnMount?: boolean;
  /** Leave out to hide "Share to Group Chat" on explanation cards. */
  onShareUnpackToGroupChat?: (messageId: string) => Promise<UnpackShareOutcome>;
  /** Opens Group Chat at a post, from a card that was shared or a note that it was already explained. */
  onOpenGroupChatPost?: (messageId: string) => void;
  /** Earlier share outcomes by card message ID, kept by the page so they outlast this panel. */
  unpackShareOutcomes?: Record<string, UnpackShareOutcome>;
  /** Shown above the messages, outside their live region so it isn't read twice. */
  notice?: ReactNode;
  /** A card to scroll to and focus once it has loaded, such as one the Unpacker preview links to. */
  focusMessageId?: string | null;
  /** Called once the card in focusMessageId has been scrolled to, so the same link can be followed again. */
  onFocusMessageHandled?: () => void;
  /** Offered only on cards and summaries whose first passage is in transcriptChunks. */
  onShowInTranscript?: (passage: TranscriptPassageRef) => void;
}

export const AssistantChatPanel = memo(function AssistantChatPanel({
  messages,
  pseudonym,
  pseudonymFunFact,
  waitingForResponse,
  controlledMode,
  slashCommands,
  eventName,
  botName,
  inputValue,
  onInputChange,
  onSendMessage,
  onExitControlledMode,
  onPromptSelect,
  userId,
  feedbackConfig,
  messagesWithUnreadReplies = new Set(),
  onMarkAsRead,
  inactive = false,
  onCatchUp,
  catchUp,
  transcriptChunks,
  focusInputOnMount = false,
  onShareUnpackToGroupChat,
  onOpenGroupChatPost,
  unpackShareOutcomes,
  notice,
  focusMessageId,
  onFocusMessageHandled,
  onShowInTranscript,
}: AssistantChatPanelProps) {
  const [inputFocusRequest, setInputFocusRequest] = useState(0);
  const transcriptChunksById = useMemo(
    () => new Map((transcriptChunks ?? []).map((chunk) => [chunk.id, chunk])),
    [transcriptChunks],
  );
  const showableInTranscript = (chunkIds: string[] | undefined) =>
    onShowInTranscript && chunkIds?.length && transcriptChunksById.has(chunkIds[0]) ? onShowInTranscript : undefined;
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [inputHidden, setInputHidden] = useState(false);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  // Lightbox state for images and mindmaps
  const [lightboxState, setLightboxState] = useState<{
    isOpen: boolean;
    mediaType: 'image' | 'mindmap';
    mediaSrc: string;
    mimeType?: string;
  }>({
    isOpen: false,
    mediaType: 'image',
    mediaSrc: '',
    mimeType: undefined,
  });

  // Lightbox handlers
  const handleImageClick = useCallback((src: string, mimeType: string) => {
    setLightboxState({
      isOpen: true,
      mediaType: 'image',
      mediaSrc: src,
      mimeType,
    });
  }, []);

  const handleMarkmapClick = useCallback((markdown: string) => {
    setLightboxState({
      isOpen: true,
      mediaType: 'mindmap',
      mediaSrc: markdown,
      mimeType: undefined,
    });
  }, []);

  const handleLightboxClose = useCallback(() => {
    setLightboxState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  // Create enhancers for assistant mode (slash commands only)
  const enhancers = useMemo(() => {
    const registered = [];
    if (slashCommands.length > 0) {
      registered.push(createSlashCommandEnhancer(slashCommands));
    }
    return registered;
  }, [slashCommands]);

  // Collect user message IDs for which the assistant has suggested moderator escalation
  const moderatorSuggestedIds = new Set<string>(
    messages
      .filter((msg) => {
        if (typeof msg.body === 'object' && msg.body !== null) {
          const bodyObj = msg.body as Record<string, any>;
          return bodyObj.moderatorSuggested === true && bodyObj.message;
        }
        return false;
      })
      .map((msg) => (msg.body as any).message as string),
  );

  const submittedIds = new Set<string>(
    messages
      .filter((msg) => {
        if (typeof msg.body === 'object' && msg.body !== null) {
          return (msg.body as any).type === 'moderator_submitted' && (msg.body as any).message;
        }
        return false;
      })
      .map((msg) => (msg.body as any).message as string),
  );

  // Helper to check if a message is a prompt response
  const isPromptResponse = (msg: PseudonymousMessage): boolean => {
    return !!msg.answersPrompt;
  };

  const isModeratorSubmitted = (msg: PseudonymousMessage): boolean => {
    if (typeof msg.body === 'object' && msg.body !== null) {
      return (msg.body as any).type === 'moderator_submitted';
    }
    return false;
  };

  const isEscalateCommand = (msg: PseudonymousMessage): boolean => {
    return typeof msg.body === 'object' && msg.body !== null && (msg.body as any).command === 'escalate';
  };

  // Organize messages into threads
  const unpackVisuals = useMemo(() => indexUnpackVisuals(messages), [messages]);
  const parentMessages = messages
    .filter((m) => !m.parentMessage)
    .filter((m) => !isUnpackVisual(m))
    .filter((m) => !isPromptResponse(m))
    .filter((m) => !isModeratorSubmitted(m))
    .filter((m) => !isEscalateCommand(m));
  const timestampVisibility = getTimestampVisibility(parentMessages);

  // Auto-scroll based on parent messages only (not threaded replies)
  // A full explanation is taller than the screen, so the bottom of the chat would open it at its last line.
  const { messagesEndRef, messagesContainerRef, scrollToTopOf } = useAutoScroll(parentMessages, (loaded) => {
    const newest = loaded[loaded.length - 1];
    if (!newest?.id || !isPassageCard(newest)) return null;
    return document.getElementById(privateChatMessageElementId(newest.id));
  });

  // Runs after the auto-scroll above, so the card stays in view.
  const focusMessageLoaded = !!focusMessageId && parentMessages.some((message) => message.id === focusMessageId);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Focusing the message box would raise a touch screen's keyboard over the chat, so the heading takes focus.
  const isTouchScreen = useMediaQuery('(pointer: coarse)', { noSsr: true });
  useEffect(() => {
    if (focusInputOnMount && isTouchScreen) headingRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!focusMessageId) return;
    // The control that sent the reader here is gone, so focus waits on the heading rather than the page.
    if (!focusMessageLoaded) {
      headingRef.current?.focus({ preventScroll: true });
      return;
    }
    const element = document.getElementById(privateChatMessageElementId(focusMessageId));
    if (element) {
      scrollToTopOf(element);
      element.focus({ preventScroll: true });
    }
    onFocusMessageHandled?.();
  }, [focusMessageId, focusMessageLoaded, onFocusMessageHandled, scrollToTopOf]);

  const threadMap = new Map<string, PseudonymousMessage[]>();
  messages
    .filter((m) => m.parentMessage)
    .filter((m) => !isPromptResponse(m))
    .forEach((reply) => {
      const parentId = reply.parentMessage!;
      if (!threadMap.has(parentId)) {
        threadMap.set(parentId, []);
      }
      threadMap.get(parentId)!.push(reply);
    });

  // Sort replies by createdAt
  threadMap.forEach((replies) => {
    replies.sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime());
  });

  // Thread handlers
  const handleOpenThread = (messageId: string) => {
    setSelectedThreadId(messageId);
  };

  const handleCloseThread = () => {
    setSelectedThreadId(null);
  };

  const handleSendReply = (text: string, parentId: string) => {
    onSendMessage(text, parentId);
  };

  // Handler for marking a message as read (called after 1 second of visibility)
  const handleMarkAsRead = (messageId: string) => {
    onMarkAsRead?.(messageId);
  };

  // Find selected thread
  const selectedThread = selectedThreadId ? parentMessages.find((m) => m.id === selectedThreadId) : null;

  // Determine if we're waiting for a threaded reply
  const lastMessage = messages[messages.length - 1];
  const waitingForThreadedReply = waitingForResponse && lastMessage?.parentMessage;

  const findFailedCatchUpRequest = (refusal: PseudonymousMessage): PseudonymousMessage | undefined => {
    const requestId = refusal.body?.requestMessage;
    if (typeof requestId !== 'string' || requestId === '') return undefined;
    return messages.find((message) => message.id === requestId);
  };

  // A typed catch-up has a plain-text body, so there is no button request to resend
  const isTypedCatchUp = (request: PseudonymousMessage | undefined) =>
    request !== undefined && request.body?.type !== 'unpack_request';

  const retryCatchUp = (refusal: PseudonymousMessage) => {
    if (waitingForResponse || !onCatchUp) return;
    const failedRequest = findFailedCatchUpRequest(refusal);
    const askedAt = new Date(failedRequest?.createdAt ?? Number.NaN);
    if (failedRequest?.body?.type === 'unpack_request') onCatchUp(failedRequest.body as UnpackRequestBody);
    // The server summarized the minute before the participant asked, so the retry covers that minute too
    else if (isTypedCatchUp(failedRequest) && transcriptChunks && !Number.isNaN(askedAt.getTime()))
      onCatchUp(buildCatchUpRequest(pickCatchUpChunks(transcriptChunks, askedAt)));
    else onCatchUp();
    // Try again disappears once the new request posts, which would drop focus to the page.
    setInputFocusRequest((count) => count + 1);
  };

  // Create enhancers for thread input (slash commands only)
  const threadEnhancers = [];
  if (slashCommands.length > 0) {
    threadEnhancers.push(createSlashCommandEnhancer(slashCommands));
  }

  // Render functions for ThreadedMessage and ThreadPanel
  const renderAvatar = (msg: PseudonymousMessage) => {
    const isAssistant = msg.fromAgent;
    const isCurrentUser = msg.pseudonym === pseudonym;
    const style = isAssistant ? getAssistantAvatarStyle() : getAvatarStyle(msg.pseudonym, isCurrentUser);

    return (
      <div
        className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0"
        style={{ backgroundColor: style.avatarBg }}
      >
        {isAssistant ? <BotIcon size={22} color="#4b5563" /> : <style.icon fontSize="inherit" />}
      </div>
    );
  };

  const renderMessageContent = (msg: PseudonymousMessage) => {
    const isAssistant = msg.fromAgent;
    const isCurrentUser = msg.pseudonym === pseudonym;
    const parsed = parseMessageBody(msg.body);
    const messageType = parsed.type;
    const style = isAssistant ? getAssistantAvatarStyle() : getAvatarStyle(msg.pseudonym, isCurrentUser);

    // Mirrors AssistantMessage's own hasChoiceOptions/isTextPrompt split: a text prompt has no
    // options, so checking options alone (as this used to) left it out of the answer-linking
    // branch below, meaning a refresh never restored its prior answer via initialSelectedPrompt.
    // Applies to any message with this shape, regardless of why it has one — messageType is only
    // used further down to scope AssistantMessage's "Starting point" label to warm-up questions.
    const hasChoiceOptions = msg.prompt?.options && msg.prompt.options.length > 0 && msg.prompt.type === 'singleChoice';
    const isTextPrompt = msg.prompt?.type === 'text';
    const hasPromptOptions = hasChoiceOptions || isTextPrompt;

    const bodyText = parsed.text;

    // Check for multimodal source context
    const sourceMessageId = parsed.sourceMessage;
    const sourceMsg = sourceMessageId ? messages.find((m) => m.id === sourceMessageId) : null;
    const sourceContextText = sourceMsg
      ? (() => {
          const sourceParsed = parseMessageBody(sourceMsg.body);
          const sourceText = sourceParsed.text;
          return sourceText.length > 60 ? sourceText.substring(0, 60) + '...' : sourceText;
        })()
      : null;

    // Jargon clarification messages
    if (messageType === 'jargon_clarification') {
      return <JargonClarificationMessage message={msg} />;
    }

    if (messageType === 'catch_up_summary') {
      return <CatchUpSummaryMessage message={msg} onShowInTranscript={showableInTranscript(msg.body?.chunkIds)} />;
    }

    if (messageType === 'unpack_request') {
      const requestChunkIds = [...new Set<string>(msg.body?.chunkIds ?? [])];
      const passages = requestChunkIds
        .map((chunkId) => transcriptChunksById.get(chunkId))
        .filter((chunk): chunk is PseudonymousMessage => chunk !== undefined);
      // The server, not the browser clock, knows whether these passages came from before the last minute.
      const summary = messages.find(
        (message) => message.body?.type === 'catch_up_summary' && message.body?.requestMessage === msg.id,
      );
      const description = describeCatchUpRequest({
        passages,
        requestedCount: requestChunkIds.length,
        earlierSpeech: summary?.body?.earlierSpeech === true,
      });
      return (
        <div className="flex w-full max-w-[560px] flex-col gap-3 rounded-[14px] bg-[#F1D2D6] px-4 py-3.5 text-[#5B2330]">
          <div className="flex flex-col gap-0.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.08em]">Catch me up</p>
            {description && <p className="text-[13px]">{description}</p>}
          </div>
          {passages.length > 0 && (
            <ul className="flex flex-col rounded-[10px] bg-white px-3 py-1">
              {passages.map((chunk) => (
                <li key={chunk.id} className="flex items-start gap-3 border-b border-[#F3E8EA] py-2.5 last:border-b-0">
                  <span className="w-[60px] flex-shrink-0 pt-0.5 text-xs text-gray-500">
                    {formatTime(new Date(chunk.createdAt ?? Number.NaN))}
                  </span>
                  <span className="flex-grow text-[13px] leading-normal text-gray-700">
                    {parseMessageBody(chunk.body).text}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    }

    // Retrying only helps when the AI call failed, and only the newest failure should offer it.
    const canRetryCatchUp =
      messageType === 'catch_up_refused' &&
      msg.body?.reason === 'unpackFailed' &&
      onCatchUp !== undefined &&
      !inactive &&
      msg.id !== undefined &&
      msg.id === lastMessage?.id &&
      !(transcriptChunks === undefined && isTypedCatchUp(findFailedCatchUpRequest(msg)));

    if (isPassageCard(msg)) {
      return (
        <div
          id={msg.id ? privateChatMessageElementId(msg.id) : undefined}
          tabIndex={-1}
          className="w-full focus:outline-none focus-visible:outline-2 focus-visible:outline-[#4845D2]"
        >
          <UnpackExplanationMessage
            message={msg}
            onShareToGroupChat={inactive ? undefined : onShareUnpackToGroupChat}
            onOpenGroupChatPost={onOpenGroupChatPost}
            shareOutcome={msg.id ? unpackShareOutcomes?.[msg.id] : undefined}
            pseudonym={pseudonym}
            onShowInTranscript={showableInTranscript(msg.body?.chunkIds)}
            visual={msg.id ? unpackVisuals.get(msg.id) : undefined}
            onImageClick={handleImageClick}
          />
        </div>
      );
    }

    // Assistant messages
    if (isAssistant) {
      return (
        <div style={{ width: '85%' }}>
          {sourceContextText && (
            <div className="text-xs text-gray-500 mb-1.5 pl-2 py-1 border-l-2 border-gray-300 bg-gray-50 rounded">
              <span className="font-medium">In reply to: </span>
              {sourceContextText}
            </div>
          )}
          {/* Same outer bubble as a plain assistant message (and the same layering PollMessage
              gets in GroupChatPanel): AssistantMessage's own white poll-style card sits inside
              this colored bubble, rather than floating on the page background. */}
          <div
            className="rounded-2xl px-2 py-1 text-gray-800 self-start"
            style={{
              backgroundColor: style.bubbleBg,
              width: '100%',
              border: '1px solid rgba(0, 0, 0, 0.1)',
            }}
          >
            <AssistantMessage
              message={{
                ...msg,
                body: bodyText,
              }}
              media={parsed.media}
              onPromptSelect={onPromptSelect}
              onImageClick={handleImageClick}
              onMarkmapClick={handleMarkmapClick}
              {...(hasPromptOptions
                ? {
                    messageType,
                    initialSelectedPrompt: msg.id
                      ? (() => {
                          const response = messages.find((m) => m.answersPrompt === msg.id);
                          return response ? parseMessageBody(response.body).text : undefined;
                        })()
                      : undefined,
                  }
                : {})}
            />
          </div>
          {canRetryCatchUp && (
            <Button
              size="small"
              variant="outlined"
              onClick={() => retryCatchUp(msg)}
              aria-disabled={waitingForResponse}
              sx={{ marginTop: '6px', textTransform: 'none' }}
            >
              Try again
            </Button>
          )}
        </div>
      );
    }

    const isModSuggested = msg.id ? moderatorSuggestedIds.has(msg.id) : false;
    const isModSubmitted = msg.id ? submittedIds.has(msg.id) : false;
    return (
      <div style={{ width: '85%' }}>
        <UserMessage message={msg} backgroundColor={style.bubbleBg} />
        {(isModSuggested || isModSubmitted) && (
          <div style={{ marginTop: '6px', paddingLeft: '4px' }}>
            <ModSuggestButton
              onSubmit={isModSuggested && msg.id ? () => onSendMessage(`/escalate ${msg.id}`) : () => {}}
              submitted={isModSubmitted}
              botName={botName}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full w-full">
      {/* Main chat panel - hidden on mobile when thread is open */}
      <div className={`flex flex-col h-full overflow-hidden ${selectedThreadId ? 'hidden md:flex md:w-1/2' : 'w-full'}`}>
        {notice}
        {/* Scrollable messages area */}
        <div
          ref={messagesContainerRef}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pl-2 pr-2 md:px-8 pt-2 bg-gray-100"
        >
          <div className="flex flex-col items-start gap-4 pb-2" aria-live="assertive">
            {/* Panel title and subtitle */}
            <div className="w-full pt-4 pb-2">
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="text-xl font-bold uppercase tracking-wide text-gray-900 focus:outline-none focus-visible:outline-2 focus-visible:outline-[#4845D2]"
              >
                Welcome to&nbsp;
                <span className="text-medium-slate-blue">{eventName || 'Your Event'}</span>
                &nbsp;
              </h2>
              <p className="text-sm text-gray-500 mt-0.5">
                Ask {botName} any questions about the event — this conversation is private.
              </p>
            </div>

            {parentMessages.map((message, i) => {
              const replies = threadMap.get(message.id!) || [];
              const showTimestamp = timestampVisibility[i];

              return (
                <ThreadedMessage
                  key={`msg-${message.id}`}
                  message={message}
                  replies={replies}
                  pseudonym={pseudonym}
                  onOpenThread={handleOpenThread}
                  onMarkAsRead={handleMarkAsRead}
                  botName={botName}
                  renderAvatar={renderAvatar}
                  renderMessageContent={renderMessageContent}
                  feedbackConfig={feedbackConfig}
                  showTimestamp={showTimestamp}
                  isThreadOpen={selectedThreadId === message.id}
                  hasUnreadReplies={message.id ? messagesWithUnreadReplies.has(message.id) : false}
                />
              );
            })}

            {/* Bot loading indicator - appears after last user message (only for main chat) */}
            {waitingForResponse && !waitingForThreadedReply && parentMessages.length > 0 && (
              <div className="relative z-10 flex items-center gap-1 mt-2 mb-1">
                <BotIcon size={32} color="#4b5563" bouncing={true} />
                <span className="text-xs text-gray-500 italic">thinking...</span>
              </div>
            )}
            {/* Scroll target */}
            <div ref={messagesEndRef} className="h-2" />
          </div>
        </div>

        {/* MessageInput*/}
        <div className="flex-shrink-0">
          {inactive ? (
            <div className="px-4 py-3 text-sm text-gray-500 italic text-center border-t border-gray-200">
              This event has ended. {botName} is no longer active.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-end border-t border-gray-200 px-2 py-0.5 bg-white">
                <Tooltip title={inputHidden ? 'Show input' : 'Hide input'}>
                  <IconButton
                    size="small"
                    onClick={() => setInputHidden((h) => !h)}
                    aria-label={inputHidden ? 'Show input' : 'Hide input'}
                  >
                    {inputHidden ? <KeyboardArrowUpIcon fontSize="small" /> : <KeyboardArrowDownIcon fontSize="small" />}
                  </IconButton>
                </Tooltip>
              </div>
              {!inputHidden && (
                <MessageInput
                  pseudonym={pseudonym}
                  label={`Message ${botName}`}
                  placeholder={`Message ${botName}`}
                  enhancers={enhancers}
                  onSendMessage={onSendMessage}
                  waitingForResponse={waitingForResponse}
                  controlledMode={controlledMode}
                  onExitControlledMode={onExitControlledMode}
                  inputValue={inputValue}
                  onInputChange={onInputChange}
                  focusOnMount={focusInputOnMount && !isTouchScreen}
                  focusRequest={inputFocusRequest}
                  catchUp={catchUp}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* Thread Panel - shown when a thread is selected */}
      {selectedThreadId && selectedThread && (
        <div className="w-full md:w-1/2">
          <ThreadPanel
            parentMessage={selectedThread}
            replies={threadMap.get(selectedThreadId) || []}
            pseudonym={pseudonym}
            onClose={handleCloseThread}
            onSendReply={handleSendReply}
            renderAvatar={renderAvatar}
            renderMessageContent={renderMessageContent}
            enhancers={threadEnhancers}
            botName={botName}
            feedbackConfig={feedbackConfig}
            waitingForResponse={!!(waitingForThreadedReply && lastMessage?.parentMessage === selectedThreadId)}
          />
        </div>
      )}

      {/* Media Lightbox */}
      <MediaLightbox
        open={lightboxState.isOpen}
        onClose={handleLightboxClose}
        mediaType={lightboxState.mediaType}
        mediaSrc={lightboxState.mediaSrc}
        mimeType={lightboxState.mimeType}
        isMobile={isMobile}
      />
    </div>
  );
});
