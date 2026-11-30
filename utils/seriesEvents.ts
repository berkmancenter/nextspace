import { ConceptGraphPayload, GraphConcept, GraphSession } from '../types.internal';
import { buildSkyModel, conceptSessions, sessionIndex } from './conceptSky';
import { foldsBySurvivor } from './conceptFolds';

/**
 * The series page's hybrid view: the Series sky plus a list of the series' events, each with its own graph.
 *
 * ASSUMPTION: a series holds about fifteen events at most, so the Events list is flat. There is no paging,
 * grouping or collapsing here, and none should be added without revisiting that.
 *
 * PRIVACY: only conversation ids (as session keys), labels, glosses and artifact ids are read. A message id
 * or a pseudonym is never looked at.
 */

export interface SeriesEvent extends GraphSession {
  /** Its title, or "Event N" when it has none. */
  label: string;
}

export const eventLabel = (s: Pick<GraphSession, 'title' | 'order'>): string => s.title?.trim() || `Event ${s.order}`;

/** The events in date order (undated ones last, by `order`), each at most once. */
export function seriesEvents(payload: Pick<ConceptGraphPayload, 'sessions'>): SeriesEvent[] {
  const seen = new Set<string>();
  const events: SeriesEvent[] = [];
  for (const s of payload.sessions ?? []) {
    if (!s?.conversationId || seen.has(s.conversationId)) continue;
    seen.add(s.conversationId);
    events.push({ ...s, label: eventLabel(s) });
  }
  const time = (e: SeriesEvent) => {
    const t = e.date ? new Date(e.date).getTime() : NaN;
    return Number.isNaN(t) ? Infinity : t;
  };
  return events.sort((a, b) => time(a) - time(b) || a.order - b.order);
}

/** "Sep 8, 2026", or an empty string when there is no usable date. */
export function formatEventDate(date?: string): string {
  const d = date ? new Date(date) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** Whether an event graph has anything to draw. An event with no concepts is listed but not linked. */
export const hasContent = (payload: ConceptGraphPayload | null | undefined): payload is ConceptGraphPayload =>
  !!payload && (payload.concepts?.length ?? 0) > 0;

/**
 * What the Events list says about an event: how many concepts, and a short line from its most connected
 * ones ("Craft, Memory, Taste and 4 more").
 */
export function summariseEvent(payload: ConceptGraphPayload, shown = 3): { conceptCount: number; line: string } {
  const concepts = payload.concepts ?? [];
  const degree = new Map<string, number>(concepts.map((c) => [c.id, 0]));
  for (const k of payload.contributions ?? [])
    for (const id of new Set(k.concepts)) if (degree.has(id)) degree.set(id, (degree.get(id) ?? 0) + 1);
  const ranked = [...concepts].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));
  const labels = ranked.slice(0, shown).map((c) => c.label);
  const more = concepts.length - labels.length;
  const joined = labels.join(', ');
  return { conceptCount: concepts.length, line: more > 0 ? `${joined} and ${more} more` : joined };
}

const norm = (s: string | undefined): string =>
  (s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The events (by conversation id) a Series star came up in: its own sessions and those of what it also encompasses. */
export function eventsOfStar(series: ConceptGraphPayload, starId: string): string[] {
  const index = sessionIndex(series);
  const byIndex = [...index].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const found = new Set<string>();
  const model = buildSkyModel(series);
  for (const i of conceptSessions(model).get(starId) ?? []) if (byIndex[i]) found.add(byIndex[i]);
  for (const f of foldsBySurvivor(series).get(starId) ?? [])
    for (const id of f.conversationIds ?? []) if (index.has(id)) found.add(id);
  return [...found].sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
}

export type MatchBasis = 'label' | 'grouped' | 'gloss';
export interface StarMatch {
  starId: string;
  basis: MatchBasis;
}

/**
 * Which Series star each concept of an event graph belongs to, matched by wording only: the same label, a
 * label the star also encompasses (a record or a `foldedFrom` entry), or the same gloss. The series graph
 * keeps no id link to the concepts that fed it, so this is best effort and callers must say so.
 *
 * A concept that fits two stars is left out rather than guessed at, and so is anything that fits none.
 * Glosses only count when they are long enough to be a sentence, so a stub cannot match by accident.
 */
export function matchEventConcepts(series: ConceptGraphPayload, event: ConceptGraphPayload): Map<string, StarMatch> {
  const folds = foldsBySurvivor(series);
  const keys = new Map<string, Map<string, MatchBasis>>(); // normalised text -> starId -> basis
  const add = (text: string | undefined, starId: string, basis: MatchBasis) => {
    const k = norm(text);
    if (!k || (basis === 'gloss' && k.length < 24)) return;
    const m = keys.get(k) ?? new Map<string, MatchBasis>();
    if (!m.has(starId)) m.set(starId, basis);
    keys.set(k, m);
  };
  for (const star of series.concepts ?? []) {
    add(star.label, star.id, 'label');
    for (const l of star.foldedFrom ?? []) add(l, star.id, 'grouped');
    for (const f of folds.get(star.id) ?? []) {
      add(f.label, star.id, 'grouped');
      add(f.gloss, star.id, 'gloss');
    }
    add(star.gloss, star.id, 'gloss');
  }
  const out = new Map<string, StarMatch>();
  for (const c of event.concepts ?? []) {
    const found = new Map<string, MatchBasis>();
    for (const text of [c.label, (c as GraphConcept).gloss]) {
      const hit = keys.get(norm(text));
      if (!hit) continue;
      const isGloss = text !== c.label;
      for (const [starId, basis] of hit) {
        // A gloss only matches a gloss; a label matches labels.
        if (isGloss !== (basis === 'gloss')) continue;
        if (!found.has(starId)) found.set(starId, basis);
      }
    }
    if (found.size === 1) {
      const [starId, basis] = [...found][0];
      out.set(c.id, { starId, basis });
    }
  }
  return out;
}

/** Where the reader is in the hybrid: the Series sky, the Events list, or one event's graph. */
export interface SeriesNav {
  view: 'series' | 'events';
  /** Conversation id of the open event, which is also what makes `view` 'events'. */
  eventId?: string;
  /**
   * A Series star's id. In the Series it is the selected star; in an event it is the star whose
   * concepts are highlighted (by wording).
   */
  starId?: string;
}

/**
 * Deep links, all query parameters on the series page, so a colleague can be sent a link to what you see:
 *   (none)                 the Series sky
 *   ?view=events           the Events list
 *   ?event=<conversation>  that event's own graph
 *   ?star=<concept id>     with none of the above, that star selected; with `event`, its matching concepts lit
 */
export function parseSeriesNav(query: Record<string, string | string[] | undefined>): SeriesNav {
  const one = (v: string | string[] | undefined) => (typeof v === 'string' && v ? v : undefined);
  const eventId = one(query.event);
  const starId = one(query.star);
  if (eventId) return { view: 'events', eventId, ...(starId ? { starId } : {}) };
  if (one(query.view) === 'events') return { view: 'events', ...(starId ? { starId } : {}) };
  return { view: 'series', ...(starId ? { starId } : {}) };
}

/** The query parameters for a nav, with `undefined` for each one to remove. */
export function seriesNavQuery(nav: SeriesNav): { view?: string; event?: string; star?: string } {
  return {
    view: nav.view === 'events' && !nav.eventId ? 'events' : undefined,
    event: nav.eventId,
    star: nav.starId,
  };
}
