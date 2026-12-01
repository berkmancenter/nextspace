import { useMemo, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { Box, CircularProgress } from '@mui/material';
import { ArtifactsBrowser } from '../../../components';
import { useAnalytics } from '../../../hooks/useAnalytics';
import { useSessionJoin } from '../../../hooks';
import { CheckAuthHeader } from '../../../utils';
import { SeriesNav, parseSeriesNav, seriesNavQuery } from '../../../utils/seriesEvents';
import { ArtifactContainer, AuthType } from '../../../types.internal';

export const getServerSideProps = async (context: { req: any }) => {
  return CheckAuthHeader(context.req.headers);
};

/**
 * A series' artifacts: what a whole topic produced, its own concept graph included.
 *
 * A reader holding the topic's artifact passcode sees only topic-scoped artifacts: the topic
 * passcode never opens a conversation's own artifacts, so the listing leaves them out. The
 * topic owner and administrators see the conversations' artifacts here too. The series graph
 * is refined rather than rebuilt (each event that ends merges into what the series already
 * knows), so its version history is a record of how the group's understanding developed, and
 * a concept returned to across sessions is one node with a high degree rather than several.
 *
 * The series graph has two ways in, a toggle between Series (the capped sky) and Events (a list, each
 * opening that event's own graph). Where you are lives in the address, so a link can be sent:
 * no parameter is the Series; `?view=events` the Events list; `?event=<conversation id>` that event's
 * graph; `?star=<concept id>` a Series star selected, or, together with `event`, the concepts in that event
 * worded like the star lit; `?member=<folded id>` with `event`, the Series chip whose wording to find there (its
 * star or member is selected in that event, by label). Moving between them adds a history entry, so Back does what it should.
 *
 * The series' own room gets `artifact:version` and `artifact:generationFailed` notices the
 * same way a conversation's room does, so a series graph regenerating updates live here too.
 */
export default function TopicArtifactsPage({ authType }: { authType: AuthType }) {
  const router = useRouter();
  // A series has no single conversation, so this is a page view only: no conversation id to attribute or tag.
  useAnalytics({ pageType: 'artifacts_topic' });
  const topicId = typeof router.query.topicId === 'string' ? router.query.topicId : undefined;
  const passcodeFromUrl = typeof router.query.artifactPasscode === 'string' ? router.query.artifactPasscode : undefined;
  const selectedFromUrl = typeof router.query.artifact === 'string' ? router.query.artifact : undefined;

  const [submittedPasscode, setSubmittedPasscode] = useState<string | undefined>();
  const artifactPasscode = passcodeFromUrl ?? submittedPasscode;

  const { socket } = useSessionJoin(true);

  const container = useMemo<ArtifactContainer | null>(() => (topicId ? { topicId } : null), [topicId]);

  const setQuery = (patch: Record<string, string>) =>
    router.replace({ query: { ...router.query, ...patch } }, undefined, { shallow: true });

  const seriesNav = parseSeriesNav(router.query);
  const NAV_KEYS = ['view', 'event', 'star'];
  const queryFor = (nav: SeriesNav) => {
    const kept = Object.fromEntries(Object.entries(router.query).filter(([k]) => k !== 'topicId' && !NAV_KEYS.includes(k)));
    const nextNav = Object.fromEntries(Object.entries(seriesNavQuery(nav)).filter(([, v]) => v !== undefined));
    return { ...kept, ...nextNav } as Record<string, string | string[]>;
  };
  // The address of a place on this page, kept to this page's own query (the passcode and open artifact stay).
  const hrefFor = (nav: SeriesNav) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(queryFor(nav))) for (const one of Array.isArray(v) ? v : [v]) params.append(k, one);
    const qs = params.toString();
    return `${router.asPath.split('?')[0].split('#')[0]}${qs ? `?${qs}` : ''}`;
  };
  const goTo = (nav: SeriesNav) =>
    router.push({ pathname: router.pathname, query: { topicId, ...queryFor(nav) } }, undefined, { shallow: true });

  if (!router.isReady) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <>
      <Head>
        <title>Series artifacts · NextSpace</title>
      </Head>
      <ArtifactsBrowser
        container={container}
        artifactPasscode={artifactPasscode}
        authType={authType}
        socket={socket}
        selectedArtifactId={selectedFromUrl}
        seriesNav={seriesNav}
        onSeriesNav={goTo}
        seriesHrefFor={hrefFor}
        onSelectArtifact={(artifactId) => setQuery({ artifact: artifactId })}
        onPasscodeSubmit={(passcode) => {
          setSubmittedPasscode(passcode);
          setQuery({ artifactPasscode: passcode });
        }}
        emptyMessage="Nothing has been published from this series yet. A concept graph is written here as its events end, merging each one into what the series already knows."
      />
    </>
  );
}
