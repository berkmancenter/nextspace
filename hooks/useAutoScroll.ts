import { useRef, useEffect, useState, useCallback } from 'react';

/**
 * Custom hook to handle automatic scrolling to bottom of messages
 * Used by chat components to keep the latest message visible
 * @param messages The array of messages to monitor for changes
 * @returns An object containing refs and functions for managing auto-scroll behavior
 */
export function useAutoScroll<T extends any[]>(
  messages: T,
  /** The newest message's element to show from its top instead of scrolling to the bottom, or null. */
  getNewestMessageToShowFromTop?: (messages: T) => HTMLElement | null,
) {
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const prevLengthRef = useRef(0);
  const isAtBottomRef = useRef(true);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const scrollToBottom = () => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
    }
  };

  /** Lines up the top of a message with the top of the list. Unlike scrollIntoView, it never scrolls the
   * page or a panel around the list, which would push a banner above it out of view and lift the input. */
  const scrollToTopOf = useCallback((messageElement: HTMLElement) => {
    const container = messagesContainerRef.current;
    if (!container) return;
    container.scrollTop += messageElement.getBoundingClientRect().top - container.getBoundingClientRect().top;
  }, []);

  useEffect(() => {
    const currentLength = messages.length;

    // Only scroll if the length increased and the user is already at the bottom
    if (currentLength > prevLengthRef.current && currentLength > 0 && isAtBottomRef.current) {
      const newestMessageElement = getNewestMessageToShowFromTop?.(messages);
      if (newestMessageElement) scrollToTopOf(newestMessageElement);
      else scrollToBottom();
    }

    prevLengthRef.current = currentLength;
    // Scrolls only when a message arrives, not when the list or the callback is rebuilt on a re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  useEffect(() => {
    const msgContainer = messagesContainerRef.current;
    if (!msgContainer) return;

    const handleScroll = () => {
      // if scroll position is within 50px from the bottom, we consider the view to be at the bottom
      const isScrolledToBottom =
        msgContainer.scrollHeight - // the total container height
          msgContainer.scrollTop - // the current position from the top
          msgContainer.clientHeight < // the height of the visible window
        50; // 50px within range of the bottom

      isAtBottomRef.current = isScrolledToBottom;
      setIsAtBottom(isScrolledToBottom);
    };

    msgContainer.addEventListener('scroll', handleScroll, { passive: true });

    return () => msgContainer.removeEventListener('scroll', handleScroll);
  }, []);

  return { messagesEndRef, messagesContainerRef, scrollToBottom, scrollToTopOf, isAtBottom };
}
