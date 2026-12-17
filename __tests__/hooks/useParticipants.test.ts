import { renderHook, act } from '@testing-library/react';
import { useParticipants } from '../../hooks/useParticipants';

/** A socket that records its handlers so a test can fire a broadcast at the hook. */
function makeSocket() {
  const handlers = new Map<string, ((payload: any) => void)[]>();
  return {
    on: jest.fn((event: string, handler: (payload: any) => void) => {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    }),
    off: jest.fn((event: string, handler: (payload: any) => void) => {
      handlers.set(
        event,
        (handlers.get(event) ?? []).filter((h) => h !== handler),
      );
    }),
    /** Delivers a server event to whatever the hook registered for it. */
    fire: (event: string, payload: any) => (handlers.get(event) ?? []).forEach((h) => h(payload)),
  };
}

describe('useParticipants', () => {
  it('starts with an empty roster', () => {
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));
    expect(result.current.participants).toEqual([]);
  });

  it('seeds the roster from setInitialParticipants', () => {
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    act(() => {
      result.current.setInitialParticipants([
        { id: 'u1', name: 'Dana Whitfield' },
        { id: 'u2', name: 'Marcus Oyelaran' },
      ]);
    });

    expect(result.current.participants).toEqual([
      { id: 'u1', name: 'Dana Whitfield' },
      { id: 'u2', name: 'Marcus Oyelaran' },
    ]);
  });

  it('does not lose a live join that arrives before the first snapshot', () => {
    // The socket listeners attach before the join ack necessarily resolves, so a live event can
    // race ahead of setInitialParticipants being called for the first time.
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    act(() => {
      socket.fire('participant:joined', { id: 'u2', name: 'Marcus Oyelaran' });
    });
    expect(result.current.participants).toEqual([{ id: 'u2', name: 'Marcus Oyelaran' }]);

    act(() => {
      result.current.setInitialParticipants([{ id: 'u1', name: 'Dana Whitfield' }]);
    });

    expect(result.current.participants).toEqual([
      { id: 'u1', name: 'Dana Whitfield' },
      { id: 'u2', name: 'Marcus Oyelaran' },
    ]);
  });

  it('applies a leave that arrives before the first snapshot, even if the snapshot still lists them', () => {
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    act(() => {
      socket.fire('participant:left', { id: 'u2' });
    });

    act(() => {
      result.current.setInitialParticipants([
        { id: 'u1', name: 'Dana Whitfield' },
        { id: 'u2', name: 'Marcus Oyelaran' },
      ]);
    });

    expect(result.current.participants).toEqual([{ id: 'u1', name: 'Dana Whitfield' }]);
  });

  it('adds a participant on participant:joined', () => {
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    act(() => {
      socket.fire('participant:joined', { id: 'u1', name: 'Dana Whitfield' });
    });

    expect(result.current.participants).toEqual([{ id: 'u1', name: 'Dana Whitfield' }]);
  });

  it('does not duplicate a participant already in the roster', () => {
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    act(() => {
      result.current.setInitialParticipants([{ id: 'u1', name: 'Dana Whitfield' }]);
    });
    act(() => {
      socket.fire('participant:joined', { id: 'u1', name: 'Dana Whitfield' });
    });

    expect(result.current.participants).toEqual([{ id: 'u1', name: 'Dana Whitfield' }]);
  });

  it('removes a participant on participant:left', () => {
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    act(() => {
      result.current.setInitialParticipants([
        { id: 'u1', name: 'Dana Whitfield' },
        { id: 'u2', name: 'Marcus Oyelaran' },
      ]);
    });
    act(() => {
      socket.fire('participant:left', { id: 'u1' });
    });

    expect(result.current.participants).toEqual([{ id: 'u2', name: 'Marcus Oyelaran' }]);
  });

  it('replaces rather than merges the roster on a later setInitialParticipants call', () => {
    // Mirrors what happens after a reconnect: assistant.tsx's join effect rejoins and calls
    // setInitialParticipants again with a fresh snapshot, which may no longer include someone
    // who left during the drop, or may include someone whose live join event was missed.
    const socket = makeSocket();
    const { result } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    act(() => {
      result.current.setInitialParticipants([
        { id: 'u1', name: 'Dana Whitfield' },
        { id: 'u2', name: 'Marcus Oyelaran' },
      ]);
    });
    act(() => {
      socket.fire('participant:joined', { id: 'u3', name: 'Priya Natarajan' });
    });
    expect(result.current.participants).toHaveLength(3);

    act(() => {
      result.current.setInitialParticipants([{ id: 'u1', name: 'Dana Whitfield' }]);
    });

    expect(result.current.participants).toEqual([{ id: 'u1', name: 'Dana Whitfield' }]);
  });

  it('resets the roster when the conversation id changes', () => {
    const socket = makeSocket();
    const { result, rerender } = renderHook(
      ({ conversationId }) => useParticipants({ socket: socket as any, conversationId }),
      { initialProps: { conversationId: 'conv-1' } },
    );

    act(() => {
      result.current.setInitialParticipants([{ id: 'u1', name: 'Dana Whitfield' }]);
    });
    expect(result.current.participants).toHaveLength(1);

    rerender({ conversationId: 'conv-2' });

    expect(result.current.participants).toEqual([]);
  });

  it('unregisters its socket listeners on unmount', () => {
    const socket = makeSocket();
    const { unmount } = renderHook(() => useParticipants({ socket: socket as any, conversationId: 'conv-1' }));

    unmount();

    expect(socket.off).toHaveBeenCalledWith('participant:joined', expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith('participant:left', expect.any(Function));
  });

  it('does nothing when there is no socket', () => {
    const { result } = renderHook(() => useParticipants({ socket: null, conversationId: 'conv-1' }));
    expect(result.current.participants).toEqual([]);
  });
});
