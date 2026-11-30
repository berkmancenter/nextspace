import { ReactNode } from 'react';
import { Box } from '@mui/material';
import { SeriesEvent, formatEventDate, summariseEvent } from '../../utils/seriesEvents';
import type { ConceptGraphPayload } from '../../types.internal';
import SkyStyle from './sky/SkyStyle';
import { chipSx } from './sky/styles';
import { cgVar, skyShape } from './sky/tokens';

/** What is known of one event's own graph. */
export type EventGraphState =
  | { status: 'loading' }
  | { status: 'ready'; payload: ConceptGraphPayload }
  | { status: 'none' }
  | { status: 'error' };

export const NO_MAP = 'No map for this event yet';

interface EventsListProps {
  events: SeriesEvent[];
  /** By conversation id. An event with no artifact has no entry and reads as having no map. */
  states: Record<string, EventGraphState | undefined>;
  onOpen: (event: SeriesEvent) => void;
  /** The deep link to an event, so its row is a real anchor. */
  hrefFor?: (event: SeriesEvent) => string;
  header?: ReactNode;
}

/**
 * The series' events, flat and in date order: title, date, how many concepts its own graph holds and a line
 * from the most connected of them. An event with no graph (no artifact, or one with nothing in it) is listed
 * as "No map for this event yet" and is not a link.
 *
 * ASSUMPTION: a series holds about fifteen events at most, so this is one plain list with no paging, grouping
 * or collapsing. Do not build for more without revisiting that.
 */
export function EventsList({ events, states, onOpen, hrefFor, header }: EventsListProps) {
  return (
    <Box
      className="concept-sky"
      sx={{
        borderRadius: `${skyShape.radiusLg}px`,
        border: `1px solid ${cgVar('border')}`,
        bgcolor: cgVar('surfaceSky'),
        color: cgVar('textBody'),
        p: { xs: 1.5, sm: 2.5 },
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        minHeight: 0,
        height: '100%',
        boxSizing: 'border-box',
        overflowY: 'auto',
      }}
    >
      <SkyStyle />
      {header}
      {events.length === 0 ? (
        <Box component="p" sx={{ m: 0, fontSize: 14, color: cgVar('textSecondary') }}>
          This series has no events yet.
        </Box>
      ) : (
        <Box component="ol" aria-label="Events" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
          {events.map((event) => {
            const state: EventGraphState = !event.artifactId
              ? { status: 'none' }
              : (states[event.conversationId] ?? { status: 'loading' });
            return (
              <Box component="li" key={event.conversationId} sx={{ m: 0 }}>
                <EventRow event={event} state={state} onOpen={onOpen} href={hrefFor?.(event)} />
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}

const rowSx = {
  display: 'flex',
  flexDirection: 'column' as const,
  gap: 0.25,
  width: '100%',
  boxSizing: 'border-box' as const,
  minHeight: skyShape.targetMin,
  px: 1.75,
  py: 1.25,
  border: `1px solid ${cgVar('borderStrong')}`,
  borderRadius: '12px',
  textAlign: 'left' as const,
  font: '400 14px/1.4 var(--cg-font-sans)',
  color: 'inherit',
  bgcolor: 'transparent',
};

function EventRow({
  event,
  state,
  onOpen,
  href,
}: {
  event: SeriesEvent;
  state: EventGraphState;
  onOpen: (event: SeriesEvent) => void;
  href?: string;
}) {
  const date = formatEventDate(event.date);
  const hasTitle = !!event.title?.trim();
  const summary = state.status === 'ready' ? summariseEvent(state.payload) : null;
  // "Event 3" leads the second line when the first is a title, so a number always identifies the row.
  const meta = [
    hasTitle ? `Event ${event.order}` : null,
    date,
    summary ? `${summary.conceptCount} ${summary.conceptCount === 1 ? 'concept' : 'concepts'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const body = (
    <>
      <Box component="span" sx={{ fontWeight: 600, fontSize: 15, overflowWrap: 'anywhere' }}>
        {event.label}
      </Box>
      {meta && (
        <Box component="span" sx={{ fontSize: 13, color: cgVar('textSecondary') }}>
          {meta}
        </Box>
      )}
      {summary && summary.line && (
        <Box component="span" sx={{ fontSize: 13, color: cgVar('textBody'), overflowWrap: 'anywhere' }}>
          {summary.line}
        </Box>
      )}
      {state.status === 'loading' && (
        <Box component="span" sx={{ fontSize: 13, color: cgVar('textSecondary') }}>
          {"Loading this event's map…"}
        </Box>
      )}
      {state.status === 'error' && (
        <Box component="span" sx={{ fontSize: 13, color: cgVar('textSecondary') }}>
          {"Could not load this event's map. Open it to try again."}
        </Box>
      )}
      {state.status === 'none' && (
        <Box component="span" sx={{ fontSize: 13, color: cgVar('textSecondary'), fontStyle: 'italic' }}>
          {NO_MAP}
        </Box>
      )}
    </>
  );
  if (state.status === 'none') {
    return (
      <Box sx={{ ...rowSx, borderStyle: 'dashed', borderColor: cgVar('border') }} data-event-row="no-map">
        {body}
      </Box>
    );
  }
  const open = (e?: React.MouseEvent) => {
    if (e && (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
    e?.preventDefault();
    onOpen(event);
  };
  const sx = { ...rowSx, cursor: 'pointer', textDecoration: 'none', '&:hover': chipSx['&:hover'] };
  return href ? (
    <Box component="a" href={href} onClick={open} sx={sx} data-event-row="map">
      {body}
    </Box>
  ) : (
    <Box component="button" type="button" onClick={() => open()} sx={sx} data-event-row="map">
      {body}
    </Box>
  );
}
