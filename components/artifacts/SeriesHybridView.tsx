import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, CircularProgress, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { ConceptGraphPayload } from '../../types.internal';
import {
  SeriesEvent,
  SeriesNav,
  eventsOfStar,
  formatEventDate,
  hasContent,
  findMemberInEvent,
  matchEventConcepts,
  seriesEvents,
} from '../../utils/seriesEvents';
import { ConceptGraphView } from './ConceptGraphView';
import { EventGraphState, EventsList, NO_MAP } from './EventsList';
import { PanelLink, PanelLinkGroup, PanelLinks } from './sky/SkyPanel';
import { chipSx } from './sky/styles';

/**
 * Props for SeriesHybridView.
 * @property payload - The series graph, whose `sessions[]` name the events (and, where there is one, each event's own graph).
 * @property nav - Where the reader is: the Series sky, the Events list, or one event's graph. See {@link SeriesNav} for the deep links.
 * @property onNav - Called to go somewhere else. The page decides how that reaches the address bar.
 * @property loadEvent - Reads an event graph by its artifact id. Null (or an empty graph) means there is no map to show.
 * @property hrefFor - The address of a place, so links are real anchors that can be copied. Omit it for plain buttons.
 * @property header - The series artifact's own heading (title, version, history); shown on the Series and the list.
 */
interface SeriesHybridViewProps {
  payload: ConceptGraphPayload;
  nav: SeriesNav;
  onNav: (next: SeriesNav) => void;
  loadEvent: (artifactId: string) => Promise<ConceptGraphPayload | null>;
  hrefFor?: (nav: SeriesNav) => string;
  header?: ReactNode;
  conversationId?: string;
}

/** Fetch at most this many event graphs at once. */
const FETCH_POOL = 4;

/**
 * Loads event graphs as they are wanted and keeps them, so going back and forth costs nothing.
 * `wanted` are conversation ids; one whose event has no artifact never triggers a request.
 */
function useEventGraphs(events: SeriesEvent[], wanted: string[], loadEvent: SeriesHybridViewProps['loadEvent']) {
  const [states, setStates] = useState<Record<string, EventGraphState | undefined>>({});
  // Retries are counted per event, so retrying one failed event leaves every other loaded event alone.
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  const loader = useRef(loadEvent);
  loader.current = loadEvent;
  const started = useRef(new Set<string>());
  const wantedKey = wanted.join('|');

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const ids = new Set(wantedKey ? wantedKey.split('|') : []);
    const attemptKey = (e: SeriesEvent) => `${e.artifactId}#${attempts[e.conversationId] ?? 0}`;
    const todo = events.filter((e) => e.artifactId && ids.has(e.conversationId) && !started.current.has(attemptKey(e)));
    if (todo.length === 0) return;
    for (const e of todo) started.current.add(attemptKey(e));
    setStates((s) => ({
      ...s,
      ...Object.fromEntries(todo.map((e) => [e.conversationId, { status: 'loading' } as EventGraphState])),
    }));
    const queue = [...todo];
    const worker = async () => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        let next: EventGraphState;
        try {
          const payload = await loader.current(e.artifactId!);
          next = hasContent(payload) ? { status: 'ready', payload } : { status: 'none' };
        } catch {
          next = { status: 'error' };
        }
        if (!mounted.current) return;
        setStates((s) => ({ ...s, [e.conversationId]: next }));
      }
    };
    for (let i = 0; i < Math.min(FETCH_POOL, todo.length); i++) void worker();
  }, [events, wantedKey, attempts]);

  const retry = useCallback((conversationId: string) => {
    setStates((s) => ({ ...s, [conversationId]: undefined }));
    setAttempts((a) => ({ ...a, [conversationId]: (a[conversationId] ?? 0) + 1 }));
  }, []);
  return { states, retry };
}

/**
 * The series page's graph: a toggle between the Series (the capped sky) and its Events (a flat list, each
 * opening that event's own graph in the same viewer), with links between the two so a star can be followed
 * to the events that fed it and an event's concept back to the star it belongs to.
 *
 * Links between them are by wording where the data keeps no id link, and are labelled as such; where nothing
 * matches reliably, nothing is shown. An event graph has one session, so the session filter, legend and
 * numbered badges do not appear there (see `sessionIndex`).
 */
export function SeriesHybridView({ payload, nav, onNav, loadEvent, hrefFor, header }: SeriesHybridViewProps) {
  const events = useMemo(() => seriesEvents(payload), [payload]);
  const openEvent = nav.eventId ? events.find((e) => e.conversationId === nav.eventId) : undefined;
  const wanted = useMemo(
    () => (openEvent ? [openEvent.conversationId] : nav.view === 'events' ? events.map((e) => e.conversationId) : []),
    [openEvent, nav.view, events],
  );
  const { states, retry } = useEventGraphs(events, wanted, loadEvent);

  const href = useCallback((to: SeriesNav) => (hrefFor ? hrefFor(to) : undefined), [hrefFor]);
  const eventText = (e: SeriesEvent) => [e.label, formatEventDate(e.date)].filter(Boolean).join(' · ');
  const linkToEvent = useCallback(
    (e: SeriesEvent, starId?: string, memberId?: string): PanelLink => {
      const to: SeriesNav = {
        view: 'events',
        eventId: e.conversationId,
        ...(starId ? { starId } : {}),
        ...(memberId ? { memberId } : {}),
      };
      return {
        key: e.conversationId,
        label: eventText(e),
        ...(e.artifactId ? { href: href(to), onClick: () => onNav(to) } : { note: 'no map yet' }),
      };
    },
    [href, onNav],
  );

  const seriesLinks = useMemo<PanelLinks>(() => {
    const byId = new Map(events.map((e) => [e.conversationId, e]));
    const group = (heading: string, ids: string[], starId: string, memberId?: string): PanelLinkGroup | null => {
      const list = ids.flatMap((id) => byId.get(id) ?? []).sort((a, b) => events.indexOf(a) - events.indexOf(b));
      return list.length === 0 ? null : { heading, links: list.map((e) => linkToEvent(e, starId, memberId)) };
    };
    const members = new Map((payload.foldedConcepts ?? []).map((f) => [f.id, f]));
    return {
      forConcept: (starId) => group('Discussed in:', eventsOfStar(payload, starId), starId),
      forMember: (memberId) => {
        const m = members.get(memberId);
        return m ? group('Original wording in:', m.conversationIds ?? [], m.foldedInto, m.id) : null;
      },
    };
  }, [payload, events, linkToEvent]);

  const toggle = (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
      <ToggleButtonGroup
        exclusive
        size="small"
        aria-label="Series or events"
        value={nav.view}
        onChange={(_e, v: 'series' | 'events' | null) => v && onNav({ view: v })}
      >
        <ToggleButton value="series" sx={{ textTransform: 'none', px: 2, minHeight: 36 }}>
          Series
        </ToggleButton>
        <ToggleButton value="events" sx={{ textTransform: 'none', px: 2, minHeight: 36 }}>
          Events
        </ToggleButton>
      </ToggleButtonGroup>
      {nav.eventId && (
        <Box
          component="nav"
          aria-label="Event"
          sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', minWidth: 0 }}
        >
          <Box
            component="a"
            href={href({ view: 'events' })}
            onClick={(e: React.MouseEvent) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onNav({ view: 'events' });
            }}
            sx={{ fontSize: 14 }}
          >
            All events
          </Box>
          {openEvent && (
            <Box
              component="span"
              sx={{ fontSize: 14, color: 'text.secondary', overflowWrap: 'anywhere' }}
              aria-current="page"
            >
              {eventText(openEvent)}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );

  let content: ReactNode;
  if (nav.view === 'series') {
    content = (
      <ConceptGraphView
        key={`series:${nav.starId ?? ''}`}
        payload={payload}
        header={header}
        initialSelectedId={nav.starId}
        panelLinks={seriesLinks}
      />
    );
  } else if (nav.eventId) {
    content = (
      <EventGraphView
        key={nav.eventId}
        series={payload}
        event={openEvent}
        state={
          openEvent
            ? openEvent.artifactId
              ? (states[openEvent.conversationId] ?? { status: 'loading' })
              : { status: 'none' }
            : undefined
        }
        starId={nav.starId}
        memberId={nav.memberId}
        onNav={onNav}
        href={href}
        onRetry={() => openEvent && retry(openEvent.conversationId)}
      />
    );
  } else {
    content = (
      <EventsList
        events={events}
        states={states}
        header={header}
        onOpen={(e) => onNav({ view: 'events', eventId: e.conversationId })}
        hrefFor={hrefFor ? (e) => hrefFor({ view: 'events', eventId: e.conversationId }) : undefined}
      />
    );
  }

  return (
    <Box sx={{ minWidth: 0, height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
      {toggle}
      <Box sx={{ flex: 1, minHeight: 0, minWidth: 0 }}>{content}</Box>
    </Box>
  );
}

function EventGraphView({
  series,
  event,
  state,
  starId,
  memberId,
  onNav,
  href,
  onRetry,
}: {
  series: ConceptGraphPayload;
  event?: SeriesEvent;
  state?: EventGraphState;
  starId?: string;
  memberId?: string;
  onNav: (next: SeriesNav) => void;
  href: (to: SeriesNav) => string | undefined;
  onRetry: () => void;
}) {
  const eventPayload = state?.status === 'ready' ? state.payload : null;
  const matches = useMemo(() => (eventPayload ? matchEventConcepts(series, eventPayload) : null), [series, eventPayload]);
  const arrival = useMemo(
    () => (eventPayload && memberId ? findMemberInEvent(series, eventPayload, memberId) : null),
    [series, eventPayload, memberId],
  );
  const starLabel = (id: string) => series.concepts.find((c) => c.id === id)?.label;
  const highlight = useMemo(() => {
    if (!starId || !matches) return undefined;
    return new Set([...matches].filter(([, m]) => m.starId === starId).map(([id]) => id));
  }, [starId, matches]);

  const links = useMemo<PanelLinks | undefined>(() => {
    if (!matches) return undefined;
    return {
      forConcept: (conceptId) => {
        const m = matches.get(conceptId);
        const label = m && starLabel(m.starId);
        if (!m || !label) return null;
        const to: SeriesNav = { view: 'series', starId: m.starId };
        return {
          heading: 'Part of series theme',
          links: [{ key: m.starId, label, href: href(to), onClick: () => onNav(to) }],
          note: 'Matched by wording, so it is a best guess and the Series may hold others.',
        };
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, series, href, onNav]);

  const back = (
    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
      <Box component="button" type="button" sx={chipSx} onClick={() => onNav({ view: 'events' })}>
        Back to events
      </Box>
      <Box
        component="button"
        type="button"
        sx={chipSx}
        onClick={() => onNav({ view: 'series', ...(starId ? { starId } : {}) })}
      >
        Open the Series
      </Box>
    </Box>
  );
  const notice = (text: string, extra?: ReactNode) => (
    <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5, alignItems: 'flex-start' }}>
      <Box component="p" role="status" sx={{ m: 0, fontSize: 14 }}>
        {text}
      </Box>
      {extra}
      {back}
    </Box>
  );

  if (!event) return notice('That event is not in this series, or the link is out of date.');
  if (!state || state.status === 'loading') {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 2 }} role="status">
        <CircularProgress size={18} />
        {"Loading this event's map…"}
      </Box>
    );
  }
  if (state.status === 'none') return notice(`${NO_MAP}.`);
  if (state.status === 'error') {
    return notice(
      "Could not load this event's map.",
      <Box component="button" type="button" sx={chipSx} onClick={onRetry}>
        Try again
      </Box>,
    );
  }

  const date = formatEventDate(event.date);
  const target = starId ? starLabel(starId) : undefined;
  return (
    <Box sx={{ height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
      {target && highlight && (
        <Box role="status" sx={{ fontSize: 13, color: 'text.secondary' }}>
          {highlight.size > 0
            ? `Lit here: ${highlight.size === 1 ? 'the concept' : `${highlight.size} concepts`} worded like the Series theme "${target}". Matched by wording, so it may miss some.`
            : `No concept in this event is worded like the Series theme "${target}", so nothing is lit.`}
        </Box>
      )}
      <Box sx={{ flex: 1, minHeight: 0 }}>
        <ConceptGraphView
          key={`event:${event.conversationId}:${memberId ?? ''}`}
          payload={state.payload}
          panelLinks={links}
          highlightIds={highlight}
          initialSelectedId={arrival?.conceptId}
          initialFoldedId={arrival?.foldedId}
          header={
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, color: 'inherit' }}>
              <Box component="h1" sx={{ m: 0, fontSize: 16, fontWeight: 600, lineHeight: 1.25, overflowWrap: 'anywhere' }}>
                {event.label}
              </Box>
              <Box component="span" sx={{ fontSize: 12, opacity: 0.75 }}>
                {[`Event ${event.order}`, date, 'its own map'].filter(Boolean).join(' · ')}
              </Box>
              {back}
            </Box>
          }
        />
      </Box>
    </Box>
  );
}
