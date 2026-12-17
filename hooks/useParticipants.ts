import { useCallback, useEffect, useState } from 'react';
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

/**
 * Tracks who's currently in a conversation's room. The caller seeds the initial roster from the
 * `conversation:join` ack (there's no separate presence endpoint — this hook only layers live
 * updates on top of that snapshot), then this hook keeps it current from `participant:joined`/
 * `participant:left` socket events.
 */
export function useParticipants({ socket, conversationId }: UseParticipantsParams): UseParticipantsReturn {
  const [participants, setParticipants] = useState<Participant[]>([]);

  // A different conversation starts from a blank roster rather than carrying over the last one.
  useEffect(() => {
    setParticipants([]);
  }, [conversationId]);

  useEffect(() => {
    if (!socket) return;

    const onJoined = (participant: ParticipantJoinedEvent) => {
      setParticipants((prev) => (prev.some((p) => p.id === participant.id) ? prev : [...prev, participant]));
    };
    const onLeft = ({ id }: ParticipantLeftEvent) => {
      setParticipants((prev) => prev.filter((p) => p.id !== id));
    };

    socket.on('participant:joined', onJoined);
    socket.on('participant:left', onLeft);
    return () => {
      socket.off('participant:joined', onJoined);
      socket.off('participant:left', onLeft);
    };
  }, [socket]);

  const setInitialParticipants = useCallback((initial: Participant[]) => setParticipants(initial), []);

  return { participants, setInitialParticipants };
}
