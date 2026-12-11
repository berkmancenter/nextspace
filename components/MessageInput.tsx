import { FC, useState, useRef, KeyboardEvent, ChangeEvent, useEffect, useCallback, useId } from 'react';
import { IconButton, Popover, Tooltip, Typography, useMediaQuery } from '@mui/material';
import { Send, Close, InfoOutlined, KeyboardArrowDown, Check, History } from '@mui/icons-material';
import { CatchUpControl, ControlledInputConfig } from '../types.internal';
import { ActiveEnhancerState, InputEnhancer } from '../types/inputEnhancer';
import { GenericEnhancerMenu } from './GenericEnhancerMenu';
import { chipButtonSx, sendButtonSx } from './inputButtonStyles';

// Tailwind's sm breakpoint (40rem), so the placeholder switches at the same width as the sm: classes below.
const PHONE_WIDTH_QUERY = '(max-width: 639.98px)';

interface MessageInputProps {
  /** The pseudonym of the user */
  pseudonym: string | null;
  /** The message box's accessible name. Start it with the placeholder's first words, for voice control users. */
  label: string;
  placeholder?: string;
  /** Used below 640 pixels wide instead of `placeholder`. */
  phonePlaceholder?: string;
  pseudonymFunFact?: string;
  /** List of input enhancers */
  enhancers: InputEnhancer<any>[];
  /** Whether the input is waiting for a response */
  waitingForResponse: boolean;
  /** Configuration for controlled input mode */
  controlledMode: ControlledInputConfig | null;
  /** The current value of the input in controlled mode */
  inputValue?: string;
  /** Whether to disable the input while waiting for a response */
  disableWhileWaiting?: boolean;
  /** Callback when a message is sent; should return true if the message was successfully sent */
  onSendMessage: (message: string) => Promise<boolean>;
  /** Callback when exiting controlled input mode */
  onExitControlledMode: () => void;
  /** Callback when the input value changes in controlled mode */
  onInputChange?: (value: string) => void;
  /** Adds a Hide button to the header that collapses the composer */
  onHide?: () => void;
  /** Reminds the writer that the message will appear on a shared screen */
  shownOnScreen?: boolean;
  /** Takes keyboard focus when it first appears, for a control that just opened this chat. */
  focusOnMount?: boolean;
  /** Takes keyboard focus each time this number changes after mounting. */
  focusRequest?: number;
  /** Leave out to hide the Catch me up button. */
  catchUp?: CatchUpControl;
}

export const MessageInput: FC<MessageInputProps> = ({
  pseudonym,
  label,
  placeholder = 'Enter your message here',
  phonePlaceholder = placeholder,
  pseudonymFunFact,
  enhancers,
  waitingForResponse,
  controlledMode,
  inputValue,
  disableWhileWaiting = true,
  onExitControlledMode,
  onInputChange,
  onSendMessage,
  onHide,
  shownOnScreen = false,
  focusOnMount = false,
  focusRequest = 0,
  catchUp,
}) => {
  const [internalValue, setInternalValue] = useState('');
  const isControlled = inputValue !== undefined && onInputChange !== undefined;
  const currentMessage = isControlled ? inputValue : internalValue;
  const setCurrentMessage = isControlled ? onInputChange : setInternalValue;

  const [activeEnhancer, setActiveEnhancer] = useState<ActiveEnhancerState<any> | null>(null);
  const [pseudonymInfoAnchor, setPseudonymInfoAnchor] = useState<HTMLButtonElement | null>(null);

  const isPhone = useMediaQuery(PHONE_WIDTH_QUERY, { noSsr: true });
  const messageInputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const pseudonymLineId = useId();
  const modeLabelId = useId();
  const enterUsedForCommandRef = useRef(false);

  useEffect(() => {
    if (focusOnMount) messageInputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const firstFocusRequest = useRef(focusRequest);
  useEffect(() => {
    if (focusRequest !== firstFocusRequest.current) messageInputRef.current?.focus();
  }, [focusRequest]);

  // Close menu when enhancers change
  useEffect(() => {
    setActiveEnhancer(null);
  }, [enhancers]);

  /** Detect triggers for the current value */
  const detectTriggersForValue = useCallback(
    (value: string) => {
      const cursor = messageInputRef.current?.selectionStart ?? value.length;

      // Check each enhancer for a trigger match
      for (const enhancer of enhancers) {
        const trigger = enhancer.detectTrigger(value, cursor);

        if (trigger) {
          const items = enhancer.getItems(trigger.query);

          if (items.length > 0) {
            setActiveEnhancer({
              enhancer,
              items,
              selectedIndex: 0,
              trigger,
            });
            return; // Stop at first match
          }
        }
      }

      // No triggers matched
      setActiveEnhancer(null);
    },
    [enhancers],
  );

  /** Handle input changes */
  const handleMessageChange = (value: string) => {
    setCurrentMessage(value);
  };

  // Detect triggers whenever currentMessage changes
  useEffect(() => {
    if (currentMessage) {
      detectTriggersForValue(currentMessage);
    } else {
      setActiveEnhancer(null);
    }
  }, [currentMessage, detectTriggersForValue]);

  /** Handle item selection from menu */
  const handleEnhancerSelect = (item: any) => {
    if (!activeEnhancer) return;

    const cursor = messageInputRef.current?.selectionStart ?? currentMessage.length;
    const result = activeEnhancer.enhancer.onSelect(item, currentMessage, cursor);

    setCurrentMessage(result.value);
    setActiveEnhancer(null);

    // Set cursor position
    setTimeout(() => {
      messageInputRef.current?.focus();
      messageInputRef.current?.setSelectionRange(result.cursorPos, result.cursorPos);
    }, 0);
  };

  /** Send message */
  const handleSend = async () => {
    const canSend = disableWhileWaiting ? !waitingForResponse : true;
    if (currentMessage.trim() && canSend) {
      const messageToSend = currentMessage;
      setCurrentMessage('');
      const success = await onSendMessage(messageToSend);
      if (!success) setCurrentMessage(messageToSend);
    }
  };

  /** Handle Enter key */
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && enterUsedForCommandRef.current) {
      e.preventDefault();
      enterUsedForCommandRef.current = false;
      return;
    }
    const canSend = disableWhileWaiting ? !waitingForResponse : true;
    if (e.key === 'Enter' && currentMessage.trim() && canSend && !activeEnhancer) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    handleMessageChange(newValue);
  };

  /** Keyboard navigation for enhancer menus */
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && controlledMode) onExitControlledMode();
      if (e.key === 'Escape') {
        setActiveEnhancer(null);
      }

      // Menu navigation
      if (activeEnhancer && activeEnhancer.items.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setActiveEnhancer((prev) =>
            prev
              ? {
                  ...prev,
                  selectedIndex: prev.selectedIndex < prev.items.length - 1 ? prev.selectedIndex + 1 : 0,
                }
              : null,
          );
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setActiveEnhancer((prev) =>
            prev
              ? {
                  ...prev,
                  selectedIndex: prev.selectedIndex > 0 ? prev.selectedIndex - 1 : prev.items.length - 1,
                }
              : null,
          );
        } else if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          // Only suppress the subsequent Enter keyup when Enter itself was used
          // for selection. When Tab is used, no Enter keyup follows, so the flag
          // must stay false — otherwise the next Enter press to send the message
          // gets eaten.
          if (e.key === 'Enter') {
            enterUsedForCommandRef.current = true;
          }
          handleEnhancerSelect(activeEnhancer.items[activeEnhancer.selectedIndex]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown as any);
    return () => window.removeEventListener('keydown', handleKeyDown as any);
  }, [controlledMode, activeEnhancer, onExitControlledMode, currentMessage]);

  // Clear input and focus when entering controlled mode
  useEffect(() => {
    if (controlledMode) {
      setCurrentMessage('');
      setTimeout(() => messageInputRef.current?.focus(), 0);
    }
  }, [controlledMode]);

  if (!pseudonym) return null;

  const describedBy = controlledMode ? `${pseudonymLineId} ${modeLabelId}` : pseudonymLineId;

  return (
    <div className="bg-white px-3.5 pt-2.5 pb-3 sm:px-8 sm:pt-3 sm:pb-4 dark:bg-nx-base">
      <div className="flex w-full flex-col gap-1.5 sm:gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.04em] text-gray-600 sm:text-xs dark:text-nx-text-secondary">
            <span id={pseudonymLineId}>
              Writing as {pseudonym}
              {shownOnScreen && ' · shown on screen'}
            </span>
            <IconButton
              size="small"
              onClick={(e) => setPseudonymInfoAnchor(e.currentTarget)}
              sx={{ padding: '2px', color: 'inherit' }}
              aria-label="Pseudonym info"
            >
              <InfoOutlined sx={{ fontSize: 16 }} />
            </IconButton>
            {controlledMode && (
              <span className="normal-case">
                {' • '}
                {controlledMode.icon} <span id={modeLabelId}>{controlledMode.label}</span>
              </span>
            )}
          </span>
          <Popover
            open={Boolean(pseudonymInfoAnchor)}
            anchorEl={pseudonymInfoAnchor}
            onClose={() => setPseudonymInfoAnchor(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
            transformOrigin={{ vertical: 'top', horizontal: 'left' }}
            slotProps={{ paper: { sx: { maxWidth: 300, p: 2 } } }}
          >
            <Typography variant="subtitle2" fontWeight="bold" gutterBottom>
              Who are you today?
            </Typography>
            <Typography variant="body2" color="text.secondary" gutterBottom>
              To protect your privacy, your identity is hidden behind this pseudonym. Not even the AI knows your real name.
            </Typography>
            {pseudonymFunFact && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 1, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}
              >
                <strong>Fun fact:</strong> {pseudonymFunFact}
              </Typography>
            )}
          </Popover>
          <div className="flex items-center gap-1">
            {controlledMode && (
              <IconButton
                size="small"
                onClick={onExitControlledMode}
                aria-label={`Exit ${controlledMode.label}`}
                sx={{ padding: '4px' }}
              >
                <Close fontSize="small" />
              </IconButton>
            )}
            {onHide && (
              <button
                type="button"
                onClick={onHide}
                aria-expanded="true"
                aria-label="Hide composer"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[13px] font-semibold text-gray-800 hover:bg-gray-100 dark:text-nx-text dark:hover:bg-nx-active"
              >
                Hide
                <KeyboardArrowDown fontSize="small" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="nx-composer flex min-w-0 flex-1 items-center gap-1 rounded-full border border-nx-input-border bg-white p-[3px] focus-within:border-nx-input-focus focus-within:ring-1 focus-within:ring-nx-input-focus dark:border-[1.5px] dark:bg-nx-raised">
            {enhancers.map((enhancer) => {
              const isActive = activeEnhancer?.enhancer.id === enhancer.id;
              return (
                <IconButton
                  key={enhancer.id}
                  onClick={() => {
                    const cursor = messageInputRef.current?.selectionStart ?? currentMessage.length;
                    const result = enhancer.button.onClick(currentMessage, cursor);
                    setCurrentMessage(result.value);
                    setTimeout(() => {
                      messageInputRef.current?.focus();
                      messageInputRef.current?.setSelectionRange(result.cursorPos, result.cursorPos);
                      // Re-trigger detection after cursor is positioned
                      handleMessageChange(result.value);
                    }, 0);
                  }}
                  title={enhancer.button.getTitle(isActive)}
                  sx={chipButtonSx}
                >
                  {enhancer.button.icon}
                </IconButton>
              );
            })}
            <label htmlFor={inputId} className="sr-only">
              {label}
            </label>
            <textarea
              id={inputId}
              ref={messageInputRef as any}
              placeholder={isPhone ? phonePlaceholder : placeholder}
              aria-describedby={describedBy}
              value={currentMessage}
              onChange={handleChange as any}
              onKeyDown={handleKeyDown as any}
              className="min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-2 text-base leading-snug text-[#0B0D0E] placeholder:text-gray-600 focus:outline-none sm:text-sm dark:text-nx-text"
              rows={1}
            />
            <IconButton
              onClick={handleSend}
              aria-label="send message"
              disabled={!currentMessage || (disableWhileWaiting && waitingForResponse)}
              sx={sendButtonSx}
            >
              <Send sx={{ fontSize: 18 }} />
            </IconButton>
          </div>
          {catchUp && <CatchUpButton catchUp={catchUp} />}
        </div>

        {activeEnhancer && (
          <GenericEnhancerMenu
            items={activeEnhancer.items}
            selectedIndex={activeEnhancer.selectedIndex}
            onSelect={handleEnhancerSelect}
            renderItem={activeEnhancer.enhancer.renderItem}
            getItemKey={(_item, index) => `${activeEnhancer.enhancer.id}-${index}`}
            anchorEl={messageInputRef.current}
            open={true}
          />
        )}
      </div>
    </div>
  );
};

const CATCH_UP_HELP_TEXT = 'A short summary of the last 60 seconds, in your Private Chat. Only you see it.';

const CatchUpButton = ({ catchUp }: { catchUp: CatchUpControl }) => {
  const opensPrivateChat = catchUp.sent && !!catchUp.onViewSent;
  const inert = catchUp.sent ? !opensPrivateChat : !!catchUp.waiting;
  const handleClick = () => {
    if (opensPrivateChat) catchUp.onViewSent?.();
    else if (!inert) catchUp.onCatchUp();
  };
  // Below 360 pixels the words drop to sr-only, so the text box keeps room; the name and tooltip stay.
  const wordsClass = 'max-[360px]:sr-only';
  return (
    // describeChild keeps "Catch me up" as the button's name; otherwise the tooltip text replaces it.
    <Tooltip title={CATCH_UP_HELP_TEXT} describeChild arrow>
      <button
        type="button"
        aria-disabled={inert}
        // Phones show only "Sent", so the full words stay in the name for screen readers.
        aria-label={catchUp.sent ? 'Sent to Private Chat' : undefined}
        onClick={handleClick}
        className={`flex h-11 flex-shrink-0 items-center gap-[5px] whitespace-nowrap rounded-full border px-3 text-[13px] sm:gap-1.5 sm:px-4 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-[#4845D2] ${
          catchUp.sent
            ? `border-[#A5B4FC] bg-[#A5B4FC] font-bold text-[#200434] dark:border-nx-border-interactive dark:bg-nx-border-interactive dark:text-nx-base ${opensPrivateChat ? 'hover:bg-[#C7D2FE]' : ''}`
            : `border-[#C7D2FE] bg-[#EDE9FE] font-semibold text-[#312E81] dark:border-nx-border-interactive dark:bg-nx-active dark:text-nx-text ${inert ? 'opacity-60' : 'hover:bg-[#E0E7FF]'}`
        } ${inert ? 'cursor-default' : 'cursor-pointer'}`}
      >
        {catchUp.sent ? (
          <Check sx={{ fontSize: { xs: 16, sm: 17 } }} aria-hidden="true" />
        ) : (
          <History sx={{ fontSize: { xs: 16, sm: 17 } }} aria-hidden="true" />
        )}
        {catchUp.sent ? (
          <>
            <span className={`sm:hidden ${wordsClass}`}>Sent</span>
            <span className="hidden sm:inline">Sent to Private Chat</span>
          </>
        ) : (
          <span className={wordsClass}>Catch me up</span>
        )}
      </button>
    </Tooltip>
  );
};
