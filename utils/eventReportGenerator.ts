/**
 * Browser-compatible utility functions for generating user metrics reports
 * Combines server data with Matomo analytics
 */

import { RetrieveData } from './Api';

/**
 * Pulls the backend's actual error text out of a RetrieveData error response
 * (shaped as `{ error: true, status, message }`, where `message` is either a
 * bare string or a `{ message: string }` object depending on the endpoint),
 * so callers can show the real reason instead of a generic fallback.
 */
function extractReportErrorMessage(response: { message?: unknown }, fallback: string): string {
  const message = response?.message as unknown;
  if (typeof message === 'string') return message;
  if (message && typeof message === 'object' && typeof (message as any).message === 'string') {
    return (message as any).message;
  }
  return fallback;
}

interface MatomoUserData {
  label: string; // userId/pseudonym
  [key: string]: string | number; // Dynamic columns from Matomo
}

interface ServerReportData {
  pseudonym: string;
  directMessages: string | number;
  [key: string]: string | number; // Additional channel columns
}

/** Per-user engagement with this specific conversation's assistant page, derived from Matomo. */
interface UserEngagement {
  deviceTypes: Set<string>;
  locationTypes: Set<string>;
  durationSeconds: number;
  firstActionAtMs: number;
  lastActionAtMs: number;
}

interface VisitEngagement {
  byUser: Map<string, UserEngagement>;
  // Engagement for visits that touched this conversation but never got a pseudonym attached -
  // there's no name to attribute these to, so they're kept separate from byUser, but still
  // deduped by Matomo's own visitorId so the same device isn't counted as a fresh bounce each
  // time it shows up without a pseudonym.
  anonymousByVisitor: Map<string, UserEngagement>;
}

/**
 * Formats a date as a Matomo `period=range` date string spanning a day on either side of it.
 * Matomo buckets `period=day` by the site's own configured timezone, not UTC, so a plain
 * single-UTC-day query can miss an entire evening event when the local and UTC calendar dates
 * differ - padding the range sidesteps that regardless of what timezone the site is set to.
 */
function formatDateRange(date: Date): string {
  const toDateStr = (d: Date) => d.toISOString().split('T')[0];
  const dayBefore = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  const dayAfter = new Date(date.getTime() + 24 * 60 * 60 * 1000);
  return `${toDateStr(dayBefore)},${toDateStr(dayAfter)}`;
}

// Matomo action timestamps are expressed in the site's own configured timezone (confirmed via
// its dashboard settings), not true UTC, despite looking like a plain Unix timestamp - everything
// else in this file (scheduledTime) is true UTC, so Matomo's timestamps need converting before
// they're ever compared against it.
const MATOMO_SITE_TIMEZONE = process.env.NEXT_PUBLIC_MATOMO_SITE_TIMEZONE || 'America/New_York';

/**
 * The UTC offset (in ms, positive when the zone is behind UTC) that `timeZone` observes at the
 * instant `atMs`, DST included - found by formatting that instant in `timeZone`, parsing those
 * wall-clock digits back as if they were UTC, and measuring the difference.
 */
function getTimezoneOffsetMs(timeZone: string, atMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(atMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const wallClockAsUtcMs = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return atMs - wallClockAsUtcMs;
}

/**
 * Converts a Matomo action's raw `timestamp` (site-local wall-clock seconds, not true UTC) to a
 * true UTC epoch ms value.
 */
function matomoTimestampToUtcMs(matomoTimestampSeconds: number): number {
  const asIfUtcMs = matomoTimestampSeconds * 1000;
  // The offset can differ between the naive guess and the true instant if a DST transition falls
  // between them - e.g. a naive guess that lands just before a fall-back transition picks EDT,
  // when the true (later) instant is already in EST. One refinement pass - recomputing the offset
  // at the first approximation rather than the naive guess - resolves this: the offset only ever
  // has two possible values, so it converges after a single iteration.
  const approxMs = asIfUtcMs + getTimezoneOffsetMs(MATOMO_SITE_TIMEZONE, asIfUtcMs);
  return asIfUtcMs + getTimezoneOffsetMs(MATOMO_SITE_TIMEZONE, approxMs);
}

/** One matched Matomo visit's engagement with this conversation, before merging across visits. */
interface RawVisitEngagement {
  deviceType?: string;
  locationTypes: Set<string>;
  firstActionAtMs: number;
  lastActionAtMs: number;
  durationSeconds: number;
}

// Visits by the same key (pseudonym or anonymous visitorId) further apart than this are treated
// as separate sittings - e.g. someone testing the link hours before the event, then genuinely
// attending later - rather than one continuous session whose duration/arrival would otherwise
// blend the two together.
const SAME_SITTING_GAP_MS = 3 * 60 * 60 * 1000;

function mergeSitting(visits: RawVisitEngagement[]): UserEngagement {
  const deviceTypes = new Set<string>();
  const locationTypes = new Set<string>();
  let durationSeconds = 0;
  let firstActionAtMs = Infinity;
  let lastActionAtMs = -Infinity;
  for (const visit of visits) {
    if (visit.deviceType) deviceTypes.add(visit.deviceType);
    for (const locationType of visit.locationTypes) locationTypes.add(locationType);
    durationSeconds += visit.durationSeconds;
    firstActionAtMs = Math.min(firstActionAtMs, visit.firstActionAtMs);
    lastActionAtMs = Math.max(lastActionAtMs, visit.lastActionAtMs);
  }
  return { deviceTypes, locationTypes, durationSeconds, firstActionAtMs, lastActionAtMs };
}

/**
 * Groups a key's matched visits into sittings (visits within SAME_SITTING_GAP_MS of each other),
 * then merges only whichever sitting is closest to (or overlaps) the event's real start - so a
 * visit testing the link long before or after the event doesn't get blended into the same row as
 * the actual live-event visit, inflating duration and skewing arrival time.
 */
function selectRelevantSitting(visits: RawVisitEngagement[], eventStartMs: number): UserEngagement {
  const sorted = [...visits].sort((a, b) => a.firstActionAtMs - b.firstActionAtMs);
  const sittings: RawVisitEngagement[][] = [];
  for (const visit of sorted) {
    const current = sittings[sittings.length - 1];
    const previousEnd = current?.[current.length - 1]?.lastActionAtMs;
    if (current && previousEnd !== undefined && visit.firstActionAtMs - previousEnd <= SAME_SITTING_GAP_MS) {
      current.push(visit);
    } else {
      sittings.push([visit]);
    }
  }

  const distanceToEvent = (sitting: RawVisitEngagement[]) => {
    const first = sitting[0].firstActionAtMs;
    const last = sitting[sitting.length - 1].lastActionAtMs;
    if (eventStartMs < first) return first - eventStartMs;
    if (eventStartMs > last) return eventStartMs - last;
    return 0;
  };

  const chosen = sittings.reduce((best, sitting) => (distanceToEvent(sitting) < distanceToEvent(best) ? sitting : best));
  return mergeSitting(chosen);
}

/**
 * Fetch detailed visit information for a specific conversation: device/location types, and
 * per-user dwell time and arrival time relative to the event's real start.
 * Note: fetches all visits in the padded range, then filters for the specific conversation.
 */
async function fetchMatomoVisitDetails(
  siteId: string,
  conversationDate: Date,
  conversationId: string,
  eventStartMs: number | null,
): Promise<VisitEngagement | null> {
  if (!siteId || !conversationId) {
    return null;
  }

  try {
    const params: Record<string, string> = {
      module: 'API',
      method: 'Live.getLastVisitsDetails',
      idSite: siteId,
      period: 'range',
      date: formatDateRange(conversationDate),
      format: 'JSON',
      filter_limit: '-1',
    };

    console.log(`Fetching Matomo visit details for range ${params.date}`);

    const response = await fetch('/api/matomo-proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ params }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Matomo visit details request failed with status ${response.status}:`, errorData);
      return null;
    }

    const visits = (await response.json()) as any[];

    const rawByUser = new Map<string, RawVisitEngagement[]>();
    const rawAnonymousByVisitor = new Map<string, RawVisitEngagement[]>();
    let nextAnonymousFallbackId = 0;

    for (const visit of visits) {
      // Only actions that actually hit this conversation's assistant page count toward its
      // engagement - a visit can span other pages, or other events, in the same padded range.
      const matchedTimestamps: number[] = [];
      const locationTypesForConversation = new Set<string>();
      let hasMatch = false;

      if (visit.actionDetails && Array.isArray(visit.actionDetails)) {
        for (const action of visit.actionDetails) {
          if (action.url && action.url.includes('/assistant') && action.url.includes(`conversationId=${conversationId}`)) {
            hasMatch = true;
            const rawTimestamp = Number(action.timestamp);
            if (Number.isFinite(rawTimestamp)) matchedTimestamps.push(matomoTimestampToUtcMs(rawTimestamp));
            locationTypesForConversation.add(action.url.includes('location=local') ? 'local' : 'remote');
          }
        }
      }

      if (!hasMatch) continue;

      // An action with no usable timestamp still counts as engagement, just with no duration or
      // arrival/departure time we can trust - firstActionAtMs of +Infinity and lastActionAtMs of
      // -Infinity mean every absolute-time comparison below (before start, spans the pregame
      // window, continued into the live event) consistently reads as "no, unproven" rather than
      // defaulting some of them true and some false depending on which sentinel happened to apply.
      const hasTimestamps = matchedTimestamps.length > 0;
      const firstActionAtMs = hasTimestamps ? Math.min(...matchedTimestamps) : Infinity;
      const lastActionAtMs = hasTimestamps ? Math.max(...matchedTimestamps) : -Infinity;
      const durationSeconds = hasTimestamps ? Math.max(0, Math.round((lastActionAtMs - firstActionAtMs) / 1000)) : 0;

      const isAnonymous = !visit.userId;
      // Matomo's setUserId only fires once the app has a pseudonym to give it, which needs an
      // async guest-session call to resolve (or can fail outright, independent of how long the
      // visitor stayed) - a visit with no userId at all has no row to attribute this to, so it's
      // deduped by Matomo's own visitorId instead, which every visit has regardless of our app's
      // own session state. The fallback id (visitorId should always be present) keeps a visit
      // from being silently dropped rather than merged if it's somehow missing.
      const targetMap = isAnonymous ? rawAnonymousByVisitor : rawByUser;
      const key = isAnonymous ? visit.visitorId || `unknown-${nextAnonymousFallbackId++}` : visit.userId;

      const list = targetMap.get(key) ?? [];
      list.push({
        deviceType: visit.deviceType,
        locationTypes: locationTypesForConversation,
        firstActionAtMs,
        lastActionAtMs,
        durationSeconds,
      });
      targetMap.set(key, list);
    }

    // Without a reliable event start, there's no principled basis to prefer one sitting over
    // another, so every matching visit is merged, same as before this distinction existed.
    const resolve = (rawVisits: RawVisitEngagement[]) =>
      eventStartMs === null ? mergeSitting(rawVisits) : selectRelevantSitting(rawVisits, eventStartMs);

    const byUser = new Map<string, UserEngagement>();
    for (const [key, rawVisits] of rawByUser) byUser.set(key, resolve(rawVisits));

    const anonymousByVisitor = new Map<string, UserEngagement>();
    for (const [key, rawVisits] of rawAnonymousByVisitor) anonymousByVisitor.set(key, resolve(rawVisits));

    console.log(
      `Aggregated engagement for ${byUser.size} named users and ${anonymousByVisitor.size} anonymous visitors ` +
        `(deduped from however many of the ${visits.length} visits were anonymous) (conversationId: ${conversationId})`,
    );

    return { byUser, anonymousByVisitor };
  } catch (error: any) {
    console.error(`Error fetching Matomo visit details: ${error.message}`);
    return null;
  }
}

/**
 * Fetch Matomo UserId report for a specific conversation ID
 * Note: Fetches all users in the padded range, then filters based on visit details
 */
async function fetchMatomoUserIdReport(
  siteId: string,
  conversationDate: Date,
  conversationId: string,
): Promise<{ data: MatomoUserData[]; columns: string[] } | null> {
  if (!siteId || !conversationId) {
    console.log('Matomo configuration incomplete, skipping Matomo data fetch');
    return null;
  }

  try {
    const params: Record<string, string> = {
      module: 'API',
      method: 'UserId.getUsers',
      idSite: siteId,
      period: 'range',
      date: formatDateRange(conversationDate),
      format: 'JSON',
      filter_limit: '-1', // Get all rows
    };

    console.log(`Fetching Matomo UserId report for range ${params.date}`);

    const response = await fetch('/api/matomo-proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ params }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Matomo API request failed with status ${response.status}:`, errorData);
      return null;
    }

    const data = (await response.json()) as MatomoUserData[];

    if (!Array.isArray(data) || data.length === 0) {
      console.log('No Matomo data returned');
      return { data: [], columns: [] };
    }

    // Extract column names from the first row (excluding 'label' which is the userId)
    const columns = Object.keys(data[0]).filter((key) => key !== 'label');

    console.log(`Fetched ${data.length} user records from Matomo with ${columns.length} metrics`);

    return { data, columns };
  } catch (error: any) {
    console.error(`Error fetching Matomo data: ${error.message}`);
    return null;
  }
}

/**
 * Parse CSV string into array of objects
 */
function parseCSV(csvString: string): ServerReportData[] {
  const lines = csvString.trim().split('\n');
  if (lines.length === 0) return [];

  const headers = lines[0].split(',');
  const data: ServerReportData[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(',');
    const row: ServerReportData = { pseudonym: '', directMessages: '' };

    for (let j = 0; j < headers.length; j++) {
      const header = headers[j].toLowerCase().replace(/\s+/g, '');
      if (header === 'pseudonym') {
        row.pseudonym = values[j];
      } else if (header === 'directmessages') {
        row.directMessages = values[j];
      } else {
        row[headers[j]] = values[j];
      }
    }

    data.push(row);
  }

  return data;
}

/**
 * Fetch user metrics report from the backend
 */
async function fetchUserMetricsReport(conversationId: string): Promise<string> {
  const params = new URLSearchParams({
    reportName: 'userMetrics',
    format: 'csv',
    additionalChannels: 'chat,pregame',
    agent: 'eventAssistant',
  });

  const urlSuffix = `conversations/${conversationId}/report?${params.toString()}`;
  console.log(`Fetching user metrics report for conversation: ${conversationId}`);

  const response = await RetrieveData(urlSuffix, undefined, 'text');

  if (response && typeof response === 'object' && 'error' in response) {
    const message = extractReportErrorMessage(response, 'Failed to fetch user metrics report');
    // A report type being inapplicable to this conversation is an expected, caller-handled
    // outcome (surfaced in the UI), not a bug — warn rather than error so it doesn't read as
    // an unhandled failure in tooling that treats console.error as a crash signal.
    console.warn(`Failed to fetch user metrics report:`, message);
    throw new Error(message);
  }

  return response as string;
}

const DWELL_BUCKETS: { label: string; maxSeconds: number }[] = [
  { label: 'Under 1 minute', maxSeconds: 60 },
  { label: '1-5 minutes', maxSeconds: 5 * 60 },
  { label: '5-15 minutes', maxSeconds: 15 * 60 },
  { label: '15+ minutes', maxSeconds: Infinity },
];

function bucketLabelFor(durationSeconds: number): string {
  return DWELL_BUCKETS.find((bucket) => durationSeconds < bucket.maxSeconds)!.label;
}

function formatPercent(count: number, total: number): string {
  return total > 0 ? `${Math.round((count / total) * 100)}%` : '0%';
}

/**
 * The start of the pregame window, or null if this event has no pregame configured - some events
 * genuinely don't have one, and a window of length 0 (or some arbitrary fallback) would make the
 * metrics below misleading rather than just absent.
 */
function pregameWindowStartMs(eventStartMs: number | null, preEventMinutes: number | undefined): number | null {
  if (eventStartMs === null || !preEventMinutes || !Number.isFinite(preEventMinutes) || preEventMinutes <= 0) return null;
  return eventStartMs - preEventMinutes * 60000;
}

/**
 * Whether a user's observed presence (their earliest to latest matched action) overlaps the
 * pregame window at all - not whether any single action's timestamp literally falls inside it.
 * Actions are discrete (page loads, visibility changes, etc.), not a continuous heartbeat, so a
 * visitor present throughout the window might have no action literally timestamped inside it,
 * only ones bracketing it from before and after. Also excludes a visit whose entire presence
 * predates the window (e.g. someone testing the link the day before) - its last action never
 * reaches the window's start, so it fails this check even though its first action is "before
 * start" in the broader sense.
 */
function spansPregameWindow(engagement: UserEngagement, eventStartMs: number, windowStartMs: number): boolean {
  return engagement.firstActionAtMs < eventStartMs && engagement.lastActionAtMs >= windowStartMs;
}

/** Whether a user has any matched action at or after the event's real scheduled start. */
function continuedIntoLiveEvent(engagement: UserEngagement, eventStartMs: number): boolean {
  return engagement.lastActionAtMs >= eventStartMs;
}

/**
 * Builds the aggregate summary block shown above the per-user table: dwell-time distribution
 * (including anonymous bounces, which have no row of their own in the table below), and - for
 * events with a configured pregame window - how many were actually present during it and how
 * they behaved.
 */
function buildSummaryRows(
  byUser: Map<string, UserEngagement>,
  anonymousByVisitor: Map<string, UserEngagement>,
  eventStartMs: number | null,
  preEventMinutes: number | undefined,
  pregameMessageCounts: Map<string, number>,
): string[] {
  const namedDurations = Array.from(byUser.values()).map((u) => u.durationSeconds);
  const anonymousDurations = Array.from(anonymousByVisitor.values()).map((u) => u.durationSeconds);
  const allDurations = [...namedDurations, ...anonymousDurations];
  const totalVisitors = allDurations.length;

  const bucketCounts = new Map<string, number>(DWELL_BUCKETS.map((b) => [b.label, 0]));
  for (const duration of allDurations) {
    const label = bucketLabelFor(duration);
    bucketCounts.set(label, (bucketCounts.get(label) ?? 0) + 1);
  }

  const rows = ['Summary', 'Metric,Value'];
  rows.push(`Total named users,${byUser.size}`);
  rows.push(`Total anonymous visitors (no pseudonym assigned - deduped by device),${anonymousByVisitor.size}`);
  for (const bucket of DWELL_BUCKETS) {
    const count = bucketCounts.get(bucket.label) ?? 0;
    rows.push(`${bucket.label},${count} (${formatPercent(count, totalVisitors)})`);
  }

  if (eventStartMs === null) {
    rows.push('Pregame window,N/A (no reliable start time for this event - neither startTime nor scheduledTime is set)');
    rows.push('');
    return rows;
  }

  const windowStartMs = pregameWindowStartMs(eventStartMs, preEventMinutes);
  if (windowStartMs === null) {
    rows.push('Pregame window,N/A (no pregame configured for this event)');
  } else {
    rows.push(`Pregame window,${preEventMinutes} minutes before start`);

    const present = Array.from(byUser.entries()).filter(([, u]) => spansPregameWindow(u, eventStartMs, windowStartMs));
    const presentWhoMessaged = present.filter(([pseudonym]) => (pregameMessageCounts.get(pseudonym) ?? 0) > 0);
    const presentWhoContinued = present.filter(([, u]) => continuedIntoLiveEvent(u, eventStartMs));

    rows.push(`Present during pregame window,${present.length} (${formatPercent(present.length, byUser.size)})`);
    rows.push(
      `...who sent a pregame message,${presentWhoMessaged.length} (${formatPercent(presentWhoMessaged.length, present.length)})`,
    );
    rows.push(
      `...who continued into the live event,${presentWhoContinued.length} (${formatPercent(
        presentWhoContinued.length,
        present.length,
      )})`,
    );
  }
  rows.push('');

  return rows;
}

/**
 * Combine server data with Matomo data and generate CSV
 */
function generateCombinedCSV(
  serverData: ServerReportData[],
  matomoData: MatomoUserData[] | null,
  matomoColumns: string[] | null,
  visitEngagement: VisitEngagement | null,
  eventStartMs: number | null,
  preEventMinutes: number | undefined,
): string {
  const byUser = visitEngagement?.byUser ?? new Map<string, UserEngagement>();
  const anonymousByVisitor = visitEngagement?.anonymousByVisitor ?? new Map<string, UserEngagement>();

  // Create a map of pseudonym -> Matomo metrics for quick lookup
  const matomoMap = new Map<string, MatomoUserData>();
  if (matomoData) {
    for (const row of matomoData) {
      matomoMap.set(row.label, row);
    }
  }

  // Get all unique pseudonyms from both sources
  const allPseudonyms = new Set<string>();
  serverData.forEach((row) => allPseudonyms.add(row.pseudonym));
  if (matomoData) {
    matomoData.forEach((row) => allPseudonyms.add(row.label));
  }
  Array.from(byUser.keys()).forEach((pseudonym) => allPseudonyms.add(pseudonym));

  const pseudonyms = Array.from(allPseudonyms).sort();

  // Get additional channel names from server data (all columns except Pseudonym and Direct Messages)
  const additionalChannels: string[] = [];
  if (serverData.length > 0) {
    const firstRow = serverData[0];
    Object.keys(firstRow).forEach((key) => {
      if (key !== 'pseudonym' && key !== 'directMessages') {
        additionalChannels.push(key);
      }
    });
  }

  // Create lookup map for server data
  const serverDataMap = new Map<string, ServerReportData>();
  serverData.forEach((row) => serverDataMap.set(row.pseudonym, row));

  const pregameChannelKey = additionalChannels.find((channel) => channel.toLowerCase() === 'pregame');
  const pregameMessageCounts = new Map<string, number>();
  if (pregameChannelKey) {
    for (const row of serverData) {
      pregameMessageCounts.set(row.pseudonym, Number(row[pregameChannelKey] ?? 0));
    }
  }

  const summaryRows = buildSummaryRows(byUser, anonymousByVisitor, eventStartMs, preEventMinutes, pregameMessageCounts);
  const windowStartMs = pregameWindowStartMs(eventStartMs, preEventMinutes);

  // Build headers: Pseudonym, [Matomo columns], Device Types, Location Types, Time on Page,
  // Present During Pregame Window, First Seen (min before start), Direct Messages, [Additional channels]
  const headers = [
    'Pseudonym',
    ...(matomoColumns || []),
    'Device Types',
    'Location Types',
    'Time on Page (min)',
    'Present During Pregame Window',
    'First Seen (min before start)',
    'Direct Messages',
    ...additionalChannels,
  ];

  const rows = [...summaryRows, headers.join(',')];

  // Build data rows
  for (const pseudonym of pseudonyms) {
    const rowValues: (string | number)[] = [pseudonym];

    // Add Matomo metrics
    if (matomoColumns) {
      const matomoRow = matomoMap.get(pseudonym);
      for (const column of matomoColumns) {
        rowValues.push(matomoRow?.[column] ?? '');
      }
    }

    const engagement = byUser.get(pseudonym);
    rowValues.push(engagement?.deviceTypes.size ? Array.from(engagement.deviceTypes).join('; ') : '');
    rowValues.push(engagement?.locationTypes.size ? Array.from(engagement.locationTypes).join('; ') : '');
    rowValues.push(engagement ? (engagement.durationSeconds / 60).toFixed(1) : '');
    rowValues.push(
      engagement && eventStartMs !== null && windowStartMs !== null
        ? spansPregameWindow(engagement, eventStartMs, windowStartMs)
          ? 'Yes'
          : 'No'
        : '',
    );
    rowValues.push(
      engagement && eventStartMs !== null && engagement.firstActionAtMs < eventStartMs
        ? ((eventStartMs - engagement.firstActionAtMs) / 60000).toFixed(1)
        : '',
    );

    // Add direct message count from server data
    const serverRow = serverDataMap.get(pseudonym);
    rowValues.push(serverRow?.directMessages ?? '');

    // Add additional channel counts
    for (const channel of additionalChannels) {
      rowValues.push(serverRow?.[channel] ?? '');
    }

    rows.push(rowValues.join(','));
  }

  if (anonymousByVisitor.size > 0) {
    rows.push('');
    rows.push('Anonymous Visitors (no pseudonym assigned)');
    rows.push(
      'Visitor ID,Device Types,Location Types,Time on Page (min),Present During Pregame Window,First Seen (min before start)',
    );

    for (const visitorId of Array.from(anonymousByVisitor.keys()).sort()) {
      const engagement = anonymousByVisitor.get(visitorId)!;
      const rowValues: (string | number)[] = [
        visitorId,
        engagement.deviceTypes.size ? Array.from(engagement.deviceTypes).join('; ') : '',
        engagement.locationTypes.size ? Array.from(engagement.locationTypes).join('; ') : '',
        (engagement.durationSeconds / 60).toFixed(1),
        eventStartMs !== null && windowStartMs !== null
          ? spansPregameWindow(engagement, eventStartMs, windowStartMs)
            ? 'Yes'
            : 'No'
          : '',
        eventStartMs !== null && engagement.firstActionAtMs < eventStartMs
          ? ((eventStartMs - engagement.firstActionAtMs) / 60000).toFixed(1)
          : '',
      ];
      rows.push(rowValues.join(','));
    }
  }

  return rows.join('\n');
}

/**
 * Download a CSV file in the browser
 */
function downloadCSV(csvContent: string, fileName: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);

  link.setAttribute('href', url);
  link.setAttribute('download', fileName);
  link.style.visibility = 'hidden';

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(url);
}

/**
 * Main function to generate and download user metrics report
 */
export async function generateAndDownloadUserMetricsReport(
  conversationId: string,
  conversationDate?: Date,
  preEventMinutes?: number,
  // True only when conversationDate came from the event's real startTime/scheduledTime, not the
  // createdAt fallback - createdAt is fine for picking which day to ask Matomo about, but is
  // never a trustworthy reference for minute-resolution pregame/dwell metrics.
  hasReliableEventStart = false,
): Promise<void> {
  // No try/catch here — a failure (e.g. this report type not applying to the conversation)
  // is expected to propagate as-is to the caller, which decides how to surface it.
  // Parse report date or use today
  const reportDate = conversationDate || new Date();
  const eventStartMs = hasReliableEventStart ? reportDate.getTime() : null;

  // Get Matomo Site ID from environment variables
  const matomoSiteId = process.env.NEXT_PUBLIC_MATOMO_SITE_ID;

  console.log(`Generating user metrics report for conversation ${conversationId}`);
  console.log(`Using report date: ${reportDate.toISOString().split('T')[0]}`);

  // Fetch server report
  const serverReportCSV = await fetchUserMetricsReport(conversationId);
  if (!serverReportCSV) throw new Error('Failed to fetch user metrics report');

  // Parse server report
  const serverData = parseCSV(serverReportCSV);
  console.log(`Parsed ${serverData.length} rows from server report`);

  // Fetch Matomo data if configured
  let matomoResult: { data: MatomoUserData[]; columns: string[] } | null = null;
  let matomoVisitEngagement: VisitEngagement | null = null;

  if (matomoSiteId) {
    matomoResult = await fetchMatomoUserIdReport(matomoSiteId, reportDate, conversationId);

    matomoVisitEngagement = await fetchMatomoVisitDetails(matomoSiteId, reportDate, conversationId, eventStartMs);

    // Filter matomoResult to only include users who actually visited this conversation
    if (matomoResult && matomoVisitEngagement) {
      const visitedUserIds = new Set(matomoVisitEngagement.byUser.keys());
      const filteredData = matomoResult.data.filter((user) => visitedUserIds.has(user.label));

      console.log(
        `Filtered Matomo data from ${matomoResult.data.length} to ${filteredData.length} users who visited this conversation`,
      );

      matomoResult = {
        data: filteredData,
        columns: matomoResult.columns,
      };
    }
  } else {
    console.log('Matomo configuration not found, generating report without Matomo data');
  }

  // Generate combined CSV
  const combinedCSV = generateCombinedCSV(
    serverData,
    matomoResult?.data || null,
    matomoResult?.columns || null,
    matomoVisitEngagement,
    eventStartMs,
    preEventMinutes,
  );

  // Download the file
  const outputFileName = `userMetrics_${conversationId}.csv`;
  downloadCSV(combinedCSV, outputFileName);

  console.log(`\nReport generated successfully: ${outputFileName}`);
  console.log(`Total users: ${serverData.length}`);
  if (matomoResult) {
    console.log(`Matomo data included for ${matomoResult.data.length} users`);
  }
}

/**
 * Download a text file in the browser
 */
function downloadText(textContent: string, fileName: string) {
  const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);

  link.setAttribute('href', url);
  link.setAttribute('download', fileName);
  link.style.visibility = 'hidden';

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(url);
}

/**
 * Generate and download direct message responses report
 */
export async function generateAndDownloadDirectMessageResponsesReport(conversationId: string): Promise<void> {
  // No try/catch here — a failure (e.g. this report type not applying to the conversation)
  // is expected to propagate as-is to the caller, which decides how to surface it.
  const params = new URLSearchParams({
    reportName: 'directMessageResponses',
    format: 'text',
    additionalChannels: 'chat,pregame',
  });

  const urlSuffix = `conversations/${conversationId}/report?${params.toString()}`;
  console.log(`Fetching direct message responses report for conversation: ${conversationId}`);

  const response = await RetrieveData(urlSuffix, undefined, 'text');

  if (response && typeof response === 'object' && 'error' in response) {
    const message = extractReportErrorMessage(response, 'Failed to fetch direct message responses report');
    // Expected, caller-handled outcome — warn rather than error (see note in fetchUserMetricsReport).
    console.warn(`Failed to fetch direct message responses report:`, message);
    throw new Error(message);
  }

  if (typeof response === 'string') {
    const outputFileName = `directMessageResponses_${conversationId}.txt`;
    downloadText(response, outputFileName);
    console.log(`Direct message responses report generated successfully: ${outputFileName}`);
  } else {
    throw new Error('Unexpected response format');
  }
}
