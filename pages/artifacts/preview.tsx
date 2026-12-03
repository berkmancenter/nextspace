import { useState } from 'react';
import Head from 'next/head';
import dynamic from 'next/dynamic';
import { Box, Divider, Typography } from '@mui/material';
import { useAnalytics } from '../../hooks/useAnalytics';
import {
  conceptGraphFixture,
  denseConceptGraphFixture,
  emptyConceptGraphFixture,
  eventSeriesConceptGraphFixture,
  foldedConceptGraphFixture,
  longSeriesConceptGraphFixture,
  minimalConceptGraphFixture,
  seriesConceptGraphFixture,
} from '../../content/conceptGraphFixture';
import { HYBRID_EVENT_COUNT, hybridSeriesFixture, loadHybridEventGraph } from '../../content/hybridSeriesFixture';
import type { SeriesNav } from '../../utils/seriesEvents';

const ConceptGraphView = dynamic(
  () => import('../../components/artifacts/ConceptGraphView').then((m) => m.ConceptGraphView),
  {
    ssr: false,
    loading: () => (
      <Typography variant="body2" color="text.secondary">
        Loading graph…
      </Typography>
    ),
  },
);

const SeriesHybridView = dynamic(
  () => import('../../components/artifacts/SeriesHybridView').then((m) => m.SeriesHybridView),
  { ssr: false },
);

/** The hybrid with its place held in state rather than in the address, and event graphs read from the fixture. */
function HybridPreview() {
  const [nav, setNav] = useState<SeriesNav>({ view: 'series' });
  return (
    <SeriesHybridView
      payload={hybridSeriesFixture}
      nav={nav}
      onNav={setNav}
      loadEvent={loadHybridEventGraph}
      header={
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, color: 'inherit' }}>
          A series of {HYBRID_EVENT_COUNT} events
        </Typography>
      }
    />
  );
}

/**
 * The concept graph renderer against fixture data, so it can be looked at without a running
 * backend, a passcode, or an event that has actually finished.
 *
 * Everything drawn here is local and invented — the page makes no requests. It renders the
 * same fixtures the graph's tests assert against, so what a reviewer sees and what CI checks
 * cannot drift apart.
 *
 * Static route, so it takes precedence over `/artifacts/[conversationId]`.
 */
export default function ArtifactPreviewPage() {
  // Fixture data: a page view only, there is no conversation behind it.
  useAnalytics({ pageType: 'artifacts_preview' });
  return (
    <>
      <Head>
        <title>Concept graph preview · NextSpace</title>
      </Head>

      <Box sx={{ maxWidth: 1180, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 2, sm: 4 } }}>
        <Typography variant="h6" component="h1" sx={{ fontWeight: 600 }}>
          Concept graph preview
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Fixture data, rendered locally. Nothing here comes from an event, and the page makes no requests — it is here to
          look at the renderer.
        </Typography>

        <Section
          title="A full graph"
          note="Ten concepts, twenty contributions, two origin prompts. Concepts are stars, brighter with more connections. A contribution joining three concepts is a diamond with a spoke to each, and one joining exactly two is the line between them. Solid means a direct quote survived; dashed means summary only, so the diamond labelled referenced and the lines labelled tempers or meets are dashed, while the line labelled deepens is solid. The two small pills are origin prompts, dotted to what they led to. Hover or focus a star to light its constellation; select anything to read it beside the sky. Orbit centres the selected concept, and List is the complete keyboard and screen-reader equivalent."
        >
          <ConceptGraphView payload={conceptGraphFixture} />
        </Section>

        <Section
          title="A series graph"
          note="One topic's sessions merged into a single graph. Each star's ring is cut into one arc per session it appears in, coloured by session; Trust is in three, the assistant in two. The Show menu fades everything outside one session without moving anything. Trust also stands in for a series long enough to outgrow its size cap: select it to see 'Also encompasses Reliability'."
        >
          <ConceptGraphView payload={seriesConceptGraphFixture} />
        </Section>

        <Section
          title="A series graph with grouped detail"
          note="The same series after a hard concept cap, with each grouped concept kept as its own record. A star that encompasses others carries a small moon and reads 'also encompasses N'. Select Trust or Skepticism: the 'Also encompasses' chips open that member (its gloss, sessions and statements) with Back, and Escape clears. Show inside lays a star's grouped members round it (eight at most, the rest counted as '+N in panel'). Search 'reliab' or 'doubt' to land on a grouped label. Habit encompasses a label only, as v1-v6 graphs do, so it stays plain text. List nests the grouped members under each concept, collapsed on phones."
        >
          <ConceptGraphView payload={foldedConceptGraphFixture} />
        </Section>

        <Section
          title="A six-event series"
          note="Six events with a spread of optics: Craft is in all six, Speed and Risk in one, the rest in two to four. Each star's ring has one arc per event it came up in, and every session mark carries its number as well as its colour. Select Craft: its grouped members come up in different subsets of the six events. The Show menu lists the events by date; events 2 and 5 have titles."
        >
          <ConceptGraphView payload={eventSeriesConceptGraphFixture} />
        </Section>

        <Section
          title="A series with its events"
          note="The whole hybrid with fifteen events, the most a series is expected to hold, and no backend: Series and Events toggle above the graph. Events lists them by date with a concept count and a line from each event's own graph; events 8 and 12 have no map yet, so their rows do not open. Open an event for its own graph, which is capped at 24 concepts like the Series: 'Also encompasses' chips and their subviews, Show inside, the outline, search and the small moons all work there (event 3 is small enough to have none; event 1 has a group with more members than a ring draws), but there is no session key or numbered badges, since it is one session. On a Series star, 'Discussed in:' lists the events and opens one with that star's matching concepts lit; in an event, a concept worded like a theme says 'Part of series theme' and returns to its star; a member's subview links to the event holding its original wording and, when that wording is found there, opens it selected. Matching is by wording, so it is a best guess. The session key past eight events reuses colours, and the numbers tell them apart. On a live series the same places are addresses: ?view=events, ?event=<conversation id>, ?star=<concept id>, ?member=<member id>."
        >
          <HybridPreview />
        </Section>

        <Section
          title="A series past eight sessions"
          note="Nine sessions, one more than there are session colours, so the ninth reuses the first colour; the number on every mark tells them apart. The Show menu groups past six sessions by month. Rings are always solid; dashed is reserved for summary only."
        >
          <ConceptGraphView payload={longSeriesConceptGraphFixture} />
        </Section>

        <Section
          title="A dense graph with no provenance"
          note="Forty-seven concepts and eighty-five contributions, about two thirds of them lines and the rest diamonds joining three to five concepts, with long labels, a few summary-only contributions and some grouped concepts. Like a real generated graph it has no session or prompt data, so there are no rings, no filter and no prompt pills. Synthetic text throughout."
        >
          <ConceptGraphView payload={denseConceptGraphFixture} />
        </Section>

        <Section
          title="The smallest graph that draws all three node kinds"
          note="One concept, its one leaf statement, and the origin prompt attached to the concept by a dotted link."
        >
          <ConceptGraphView payload={minimalConceptGraphFixture} />
        </Section>

        <Section
          title="An empty graph"
          note="Valid, and worth looking at: an artifact can be created when an event starts and fill in as it runs."
        >
          <ConceptGraphView payload={emptyConceptGraphFixture} />
        </Section>
      </Box>
    </>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <Box sx={{ mb: 5 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, maxWidth: '68ch' }}>
        {note}
      </Typography>
      <Divider sx={{ mb: 2 }} />
      {/* The one-screen layout (wide and tall windows) fills the height it is given, so give it some. */}
      <Box sx={{ '@media (min-width:1000px) and (min-height:680px)': { height: 'min(90vh, 820px)' } }}>{children}</Box>
    </Box>
  );
}
