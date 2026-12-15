import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Api } from '../utils';
import SessionManager from '../utils/SessionManager';
import TokenManagerDefault from '../utils/TokenManager';
import type { SocketErrorPayload } from '../types.internal';

// Disconnections shorter than this are treated as transient network blips that
// Socket.io's own reconnect loop handles cleanly. Longer gaps mean the client
// was away long enough that real-time messages may have been missed, so callers
// should re-fetch message history from the REST API.
const RECONNECT_GAP_THRESHOLD_MS = 10_000; // 10 seconds

/**
 * Custom hook to handle socket initialization.
 * _app.tsx guarantees SessionManager has completed initialization before pages render.
 *
 * Handles:
 * - Initial socket creation with current access token
 * - Automatic token refresh on auth-related connect_error events (via TokenManager)
 * - Proactive token refresh is now managed entirely by TokenManager (expiry-based
 *   scheduling + cross-tab BroadcastChannel coordination).  When TokenManager
 *   issues a new token this hook updates socket.auth so any subsequent
 *   reconnection uses the fresh token.
 * - Tab visibility changes trigger TokenManager to check expiry and refresh if needed.
 * - A page hidden for longer than RECONNECT_GAP_THRESHOLD_MS, or restored from
 *   the back/forward cache, signals a history re-fetch via lastReconnectTime.
 *
 * @returns Object containing socket, pseudonym, userId, connection state, and
 *          lastReconnectTime (non-null whenever the socket reconnected after a
 *          gap long enough that messages may have been missed — callers should
 *          re-fetch message history when this value changes)
 */
export function useSessionJoin(
  enableSocket: boolean = true,
  isAuthenticated?: boolean,
  onSuccess?: (result: { userId: string; pseudonym: string }) => void,
  onError?: (error: string) => void,
) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [pseudonym, setPseudonym] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  // useRef (not useState) so the guard doesn't trigger a second effect run and
  // the cleanup function fires only on true unmount, not on state transitions.
  const initializedRef = useRef(false);
  /**
   * Set to the timestamp (ms) of the most recent reconnection that followed a
   * gap longer than RECONNECT_GAP_THRESHOLD_MS. Starts null (no gap-reconnect
   * has occurred yet). Pages watch this value in a useEffect to trigger a
   * message-history re-fetch only when it changes.
   */
  const [lastReconnectTime, setLastReconnectTime] = useState<number | null>(null);
  // Records when the socket disconnected so we can measure gap duration on reconnect.
  const disconnectedAtRef = useRef<number | null>(null);
  // Mobile Safari freezes a hidden page, so the socket only notices its disconnect
  // on wake and disconnectedAtRef measures seconds even after minutes locked.
  const hiddenAtRef = useRef<number | null>(null);
  // Keep a stable ref to the socket for use inside closures.
  const socketRef = useRef<Socket | null>(null);

  // Initialize session info once per mount. The ref guard prevents re-running
  // on subsequent renders; enableSocket changes are handled by the effect below.
  // onSuccess / onError are intentionally omitted from the dep array so callers
  // don't need to memoize them.
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const sessionInfo = SessionManager.get().getSessionInfo();

    if (!sessionInfo) {
      const error = 'No session available';
      setErrorMessage(error);
      onError?.(error);
      return;
    }

    const tokens = Api.get().GetTokens();
    if (!tokens.access) {
      const error = 'No access token available';
      setErrorMessage(error);
      onError?.(error);
      return;
    }

    setPseudonym(sessionInfo.username);
    setUserId(sessionInfo.userId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Create (or tear down) the socket connection whenever enableSocket changes.
  // Runs after the session-info effect above, so pseudonym/userId are already set.
  useEffect(() => {
    if (!enableSocket) return;
    if (socketRef.current) return; // already connected

    const sessionInfo = SessionManager.get().getSessionInfo();
    if (!sessionInfo) return;

    const tokens = Api.get().GetTokens();
    if (!tokens.access) return;

    const socketLocal = io(process.env.NEXT_PUBLIC_SOCKET_URL, {
      auth: { token: tokens.access },
    });

    socketRef.current = socketLocal;
    setSocket(socketLocal);

    onSuccess?.({
      userId: sessionInfo.userId,
      pseudonym: sessionInfo.username,
    });

    return () => {
      socketLocal.disconnect();
      socketRef.current = null;
    };
  }, [enableSocket, onSuccess]);

  // Handle socket connection events and auth errors
  useEffect(() => {
    if (!socket) return;

    // The server delivers a user's own hidden notices and live messages to a per-user room that
    // only this event joins. Room membership is dropped on disconnect, so it is sent on every
    // connect. The server derives the user from the token, so the token is the whole payload.
    const joinUserRoom = async () => {
      try {
        const token = await TokenManagerDefault.getValidToken();
        if (!token) return;
        socket.emit('user:join', { token });
      } catch (err) {
        console.error('Failed to join user room:', err);
      }
    };

    const handleConnect = () => {
      setIsConnected(true);
      joinUserRoom();

      // If we have a recorded disconnect timestamp, check how long the gap was.
      // Only flag a "reconnect with gap" if the disconnection was long enough
      // that real-time messages were likely missed.
      const disconnectedAt = disconnectedAtRef.current;
      if (disconnectedAt !== null) {
        const gapMs = Date.now() - disconnectedAt;
        if (gapMs >= RECONNECT_GAP_THRESHOLD_MS) {
          console.log(`Reconnected after ${Math.round(gapMs / 1000)}s gap — signalling history re-fetch`);
          setLastReconnectTime(Date.now());
        }
        disconnectedAtRef.current = null;
      }
    };

    const handleDisconnect = () => {
      setIsConnected(false);
      // Record the time we went offline so we can measure the gap on reconnect.
      disconnectedAtRef.current = Date.now();
    };

    // The payload also echoes back the request that failed, which can hold a message the user typed.
    const handleError = (error: SocketErrorPayload) => {
      console.error('Socket error:', error.error, error.message, error.statusCode);
    };

    /**
     * Handle connect_error events. Socket.io fires this when a connection or
     * reconnection attempt fails. If it's an auth error (expired token), we
     * ask TokenManager to refresh the token and update socket.auth so the
     * next reconnection attempt uses the new token. Socket.io will automatically
     * retry the connection.
     */
    const handleConnectError = async (error: Error) => {
      console.error('Socket connect_error:', error.message);

      const isAuthError =
        error.message?.includes('401') ||
        error.message?.includes('Unauthorized') ||
        error.message?.includes('authentication') ||
        error.message?.toLowerCase().includes('auth');

      if (isAuthError) {
        console.log('Socket auth error detected, refreshing token via TokenManager…');
        const refreshed = await TokenManagerDefault.refresh();
        if (refreshed) {
          const newToken = TokenManagerDefault.getAccessToken();
          if (newToken) {
            // Update socket.auth so the next automatic reconnection attempt
            // uses the refreshed token
            (socket as any).auth = { token: newToken };
            console.log('Socket auth token updated after connect_error');
          }
        } else {
          console.error('Token refresh failed during socket reconnect');
        }
      }
    };

    socket.on('error', handleError);
    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);

    // If the socket is already connected when this effect runs (e.g. StrictMode
    // remount or token-refresh reconnect already completed), sync state immediately
    // since the connect event won't fire again for the current connection.
    if (socket.connected) {
      handleConnect();
    }

    return () => {
      socket.off('error', handleError);
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
    };
  }, [socket]);

  /**
   * Subscribe to TokenManager token change events.
   *
   * TokenManager handles all proactive refresh scheduling (expiry-based, not
   * a fixed interval) and cross-tab coordination (BroadcastChannel).  When
   * it issues new tokens — whether from its own proactive timer, a 401
   * response, or a broadcast from another tab — we update socket.auth so any
   * subsequent reconnection uses the fresh token.
   *
   * We also reconnect the socket immediately if it is currently disconnected
   * and we now have valid tokens.
   */
  useEffect(() => {
    if (!socket || !enableSocket) return;

    const unsubscribe = TokenManagerDefault.onTokensChanged((tokens) => {
      const newToken = tokens.access.token;
      if (newToken) {
        // Keep socket.auth up to date for the next reconnection attempt.
        (socket as any).auth = { token: newToken };
        console.log('Socket auth token updated from TokenManager');

        // If the socket is currently disconnected (e.g. the tab was hidden
        // and the socket dropped), reconnect now that we have a fresh token.
        if (!socket.connected) {
          console.log('Socket disconnected — reconnecting with fresh token…');
          socket.connect();
        }
      }
    });

    return unsubscribe;
  }, [socket, enableSocket]);

  /**
   * Visibility change handler — when the user returns to this tab after being
   * away, ask TokenManager to check the token expiry and refresh if needed.
   * TokenManager deduplicates the call and coordinates with other tabs via
   * BroadcastChannel, so this is safe to call on every visibility change.
   *
   * Also measures how long the page was hidden and signals a history re-fetch
   * when that gap crosses RECONNECT_GAP_THRESHOLD_MS. This runs alongside the
   * socket-disconnect measurement rather than replacing it: a real network drop
   * on a visible page never fires visibilitychange, and a frozen mobile page
   * never fires a timely disconnect.
   */
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      if (document.visibilityState !== 'visible') return;

      console.log('Tab became visible — checking token expiry via TokenManager…');
      // TokenManager will refresh if the token is expired or within the
      // 2-minute buffer, otherwise it's a no-op.
      TokenManagerDefault.getValidToken().catch((err) => console.error('Visibility-change token check failed:', err));

      const hiddenAt = hiddenAtRef.current;
      if (hiddenAt === null) return;
      hiddenAtRef.current = null;

      const gapMs = Date.now() - hiddenAt;
      if (gapMs >= RECONNECT_GAP_THRESHOLD_MS) {
        console.log(`Page visible after ${Math.round(gapMs / 1000)}s hidden: signalling history re-fetch`);
        setLastReconnectTime(Date.now());
      }
    };

    // Safari closes sockets while a page sits in the back/forward cache, so a
    // persisted pageshow always means messages were missed. It fires before the
    // matching visibilitychange, so clearing hiddenAtRef here prevents a second signal.
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      console.log('Page restored from back/forward cache: signalling history re-fetch');
      setLastReconnectTime(Date.now());
      hiddenAtRef.current = null;
    };

    if (enableSocket) {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('pageshow', handlePageShow);
    }

    return () => {
      if (enableSocket) {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('pageshow', handlePageShow);
      }
    };
  }, [enableSocket]);

  return {
    socket,
    pseudonym,
    userId,
    isConnected,
    errorMessage,
    lastReconnectTime,
  };
}
