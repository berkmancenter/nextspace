import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Participant, ParticipantJoinedEvent, ParticipantLeftEvent } from '../types.internal';

export interface UseParticipantsParams {
  socket?: Socket | null;
  conversationId: string | null | undefined;
}

export interface UseParticipantsReturn {
  participants: Participant[];
  /** Seeds the roster from the `conversation:join` ack's `participants` snapshot. */
  setInitialParticipants: (participants: Participant[]) => void;
}

type PendingEvent = { type: 'joined'; participant: Participant } | { type: 'left'; id: string };

/**
 * Tracks who's currently in a conversation's room. The caller seeds the initial roster from the
 * `conversation:join` ack (there's no separate presence endpoint — this hook only layers live
 * updates on top of that snapshot), then this hook keeps it current from `participant:joined`/
 * `participant:left` socket events.
 */
export function useParticipants({ socket, conversationId }: UseParticipantsParams): UseParticipantsReturn {
  const [participants, setParticipants] = useState<Participant[]>([]);

  // Socket listeners attach as soon as the socket exists, before the join ack that seeds the
  // roster has necessarily resolved. A live event landing in that gap must not be lost once the
  // ack arrives — hasSeededRef/pendingRef let the first setInitialParticipants call replay
  // whatever came in before it, instead of blindly overwriting it.
  const hasSeededRef = useRef(false);
  const pendingRef = useRef<PendingEvent[]>([]);

  // A different conversation starts from a blank roster rather than carrying over the last one.
  useEffect(() => {
    setParticipants([]);
    hasSeededRef.current = false;
    pendingRef.current = [];
  }, [conversationId]);

  useEffect(() => {
    if (!socket) return;

    const onJoined = (participant: ParticipantJoinedEvent) => {
      if (!hasSeededRef.current) pendingRef.current.push({ type: 'joined', participant });
      setParticipants((prev) => (prev.some((p) => p.id === participant.id) ? prev : [...prev, participant]));
    };
    const onLeft = ({ id }: ParticipantLeftEvent) => {
      if (!hasSeededRef.current) pendingRef.current.push({ type: 'left', id });
      setParticipants((prev) => prev.filter((p) => p.id !== id));
    };

    socket.on('participant:joined', onJoined);
    socket.on('participant:left', onLeft);
    return () => {
      socket.off('participant:joined', onJoined);
      socket.off('participant:left', onLeft);
    };
  }, [socket]);

  const setInitialParticipants = useCallback((initial: Participant[]) => {
    if (hasSeededRef.current) {
      // A later snapshot (e.g. a rejoin after a reconnect) is a fresh authoritative read —
      // replace outright rather than merge, so someone who left during the drop doesn't linger.
      setParticipants(initial);
      return;
    }

    const seeded = pendingRef.current.reduce((acc, event) => {
      if (event.type === 'joined') {
        return acc.some((p) => p.id === event.participant.id) ? acc : [...acc, event.participant];
      }
      return acc.filter((p) => p.id !== event.id);
    }, initial);

    pendingRef.current = [];
    hasSeededRef.current = true;
    setParticipants(seeded);
  }, []);

  return { participants, setInitialParticipants };
}
