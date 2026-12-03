import {
  ConceptGraphPayload,
  GraphConcept,
  GraphContribution,
  GraphFoldedConcept,
  GraphOriginPrompt,
} from '../../../types.internal';
import { foldedById, foldsBySurvivor } from '../../../utils/conceptFolds';
import { SkyModel, buildSkyModel, conceptSessions, sessionIndex, sessionLabel } from '../../../utils/conceptSky';
import { cgVar, sessionVar } from './tokens';

/**
 * Everything the sky's components look up by id, derived once per payload so each of them
 * reads the same answers instead of re-deriving them.
 *
 * PRIVACY: only `provenance.conversationId` is ever read from a node, and only to number
 * sessions. `messageId` and `pseudonym` identify who said what; these graphs come from events
 * held under the Chatham House Rule and anyone reaching them holds only the artifact
 * passcode, so nothing in the sky reads or renders either field.
 */
export interface SkyScene {
  model: SkyModel;
  /** Conversation id to zero-based session index; empty unless the graph spans 2+ sessions. */
  sessionIndex: Map<string, number>;
  sessionCount: number;
  /** Per session index: its title, or "Session N" with a date when the payload gives one. */
  sessionLabels: string[];
  /** Per session index: its month and year ("Oct 2026") when the payload gives a date, else empty. */
  sessionMonths: string[];
  /** Concept id to the sessions it appears in, sorted. */
  conceptSessions: Map<string, number[]>;
  concepts: Map<string, GraphConcept>;
  contributions: Map<string, GraphContribution>;
  prompts: Map<string, GraphOriginPrompt>;
  /** Folded records by the surface concept they were folded into. Empty for v1-v6 data. */
  folds: Map<string, GraphFoldedConcept[]>;
  /** Folded records by their own id. */
  foldedConcepts: Map<string, GraphFoldedConcept>;
}

export type NodeKind = 'concept' | 'contribution' | 'prompt';

export function buildScene(payload: ConceptGraphPayload): SkyScene {
  const model = buildSkyModel(payload);
  const index = sessionIndex(payload);
  const folds = foldsBySurvivor(payload);
  return {
    model,
    sessionIndex: index,
    sessionCount: index.size,
    sessionLabels: Array.from({ length: index.size }, (_, i) => sessionLabel(payload, i)),
    sessionMonths: Array.from({ length: index.size }, (_, i) => sessionMonth(payload, index, i)),
    conceptSessions: conceptSessions(model),
    concepts: new Map((payload.concepts ?? []).map((c) => [c.id, c])),
    contributions: new Map((payload.contributions ?? []).map((k) => [k.id, k])),
    prompts: new Map((payload.originPrompts ?? []).map((p) => [p.id, p])),
    folds,
    foldedConcepts: foldedById(folds),
  };
}

export function nodeKind(scene: SkyScene, id: string | null | undefined): NodeKind | null {
  if (!id) return null;
  if (scene.concepts.has(id)) return 'concept';
  if (scene.contributions.has(id)) return 'contribution';
  if (scene.prompts.has(id)) return 'prompt';
  return null;
}

/**
 * The analytics event name for a node: its kind, plus `:<analyticsId>` when the backend supplied one.
 * Only a concept or prompt can carry an id. A contribution is kind only, whatever its payload says, since
 * it would point at one person's account. The suffix is exactly `analyticsId` (an opaque keyed hash),
 * never derived from the node `id`, a label or any text, which all come out of the discussion.
 */
export function analyticsName(scene: SkyScene, id: string | null | undefined): string | null {
  const kind = nodeKind(scene, id);
  if (!kind || !id) return null;
  if (kind === 'contribution') return kind;
  const analyticsId = (kind === 'concept' ? scene.concepts.get(id) : scene.prompts.get(id))?.analyticsId;
  return analyticsId ? `${kind}:${analyticsId}` : kind;
}

/** The session a node came from, or undefined for a single-session graph or an unattributed node. */
export function sessionOfNode(scene: SkyScene, node: { provenance?: { conversationId?: string } }): number | undefined {
  const id = node.provenance?.conversationId;
  return id === undefined ? undefined : scene.sessionIndex.get(id);
}

function sessionMonth(payload: ConceptGraphPayload, index: Map<string, number>, i: number): string {
  const id = [...index].find(([, n]) => n === i)?.[0];
  const date = payload.sessions?.find((m) => m.conversationId === id)?.date;
  const d = date ? new Date(date) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Sessions as short text: "Session 1" or "Session 1, Session 2" for up to two, then "Sessions 1, 3-5" with
 * runs collapsed, so a star in six events does not print a paragraph.
 */
export function sessionSummary(indices: number[]): string {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  if (sorted.length <= 2) return sorted.map((i) => sessionName(i)).join(', ');
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(
      j - i >= 2
        ? `${sorted[i] + 1}\u2013${sorted[j] + 1}`
        : sorted
            .slice(i, j + 1)
            .map((n) => n + 1)
            .join(', '),
    );
    i = j + 1;
  }
  return `Sessions ${parts.join(', ')}`;
}

/** The filter's option text: the label, led by the session number when the label does not already carry it. */
export const sessionOptionLabel = (scene: { sessionLabels: string[] }, i: number): string => {
  const label = scene.sessionLabels[i];
  return /^Session \d+/.test(label) ? label : `${i + 1} \u00b7 ${label}`;
};

/** Past this many sessions the filter groups by month and the legend folds away. */
export const MANY_SESSIONS = 6;

export const sessionName = (index: number): string => `Session ${index + 1}`;

/** The colour an origin prompt's pill takes: its session's, or neutral ash when it has none. */
export function promptColor(scene: SkyScene, promptId: string): string {
  const prompt = scene.prompts.get(promptId);
  const index = prompt ? sessionOfNode(scene, prompt) : undefined;
  return index === undefined ? cgVar('sessionFallback') : sessionVar(index);
}

export const conceptLabel = (scene: SkyScene, id: string): string => scene.concepts.get(id)?.label ?? id;

/**
 * A contribution's relation phrase for display. The generator emits lowercase verb phrases
 * ("enables", "tension with") that read as a sentence fragment; the design sets them as a
 * capitalised phrase ("Distinguishes").
 */
export const relationPhrase = (kind: string): string => kind.charAt(0).toUpperCase() + kind.slice(1);

export const joined = (labels: string[]): string =>
  labels.length <= 2 ? labels.join(' and ') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
