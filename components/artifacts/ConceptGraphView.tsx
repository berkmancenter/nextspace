import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactNode } from 'react';
import { Box, useMediaQuery } from '@mui/material';
import { ConceptGraphPayload } from '../../types.internal';
import { trackArtifactEvent } from '../../utils/artifactAnalytics';
import { SearchHit, foldRing } from '../../utils/conceptFolds';
import { FocusSet, SkyFilter, filterSky, layoutOrbit, layoutSky } from '../../utils/conceptSky';
import { GraphFeedback } from './GraphFeedback';
import { SkyCanvas, VIEW_PAD } from './sky/SkyCanvas';
import { SkyControls } from './sky/SkyControls';
import { SkyLegend } from './sky/SkyLegend';
import { SkyList } from './sky/SkyList';
import { PanelLinks, SkyPanel, SkyView } from './sky/SkyPanel';
import { chipSx } from './sky/styles';
import SkyStyle from './sky/SkyStyle';
import SkyViewStyle from './sky/SkyViewStyle';
import { analyticsName, buildScene, nodeKind } from './sky/scene';
import { cgVar, skyGeometry, skyShape } from './sky/tokens';
import { useTweenedPositions } from './sky/useTweenedPositions';

/**
 * Props for ConceptGraphView.
 * @property payload - The graph to draw. Every array may be empty; an artifact can exist before an event fills it in.
 * @property header - The artifact's own heading, shown at the top of the reading column.
 * @property conversationId - The conversation the graph came from, so its analytics events are attributed to it. Omitted on a series graph or a fixture.
 * @property height - Kept so existing callers still compile. The sky is a fixed-aspect frame that scales to its container's width, so there is no canvas height to set.
 */
interface ConceptGraphViewProps {
  payload: ConceptGraphPayload;
  conversationId?: string;
  height?: number;
  /** What the artifact is: its title, version and history. In the one-screen layout it heads the reading column rather than the page. */
  header?: ReactNode;
  /** A concept to start with selected, e.g. when arriving from a link to it. Ignored if the graph has no such concept. */
  initialSelectedId?: string;
  /** With `initialSelectedId`: the "also encompasses" member whose subview opens first. */
  initialFoldedId?: string;
  /** Concepts to keep lit while nothing is selected, so a reader arriving from a link sees where to look. */
  highlightIds?: ReadonlySet<string>;
  /** Links the reading panel offers to other views of the same series. */
  panelLinks?: PanelLinks;
}

/** Below this width the sky's labels get too small to read, so the list is the default. */
const NARROW_QUERY = '(max-width:599px)';
/* Wide and tall enough for the one-screen layout: the sky beside a reading column, the whole thing exactly as
   tall as the window. Anything smaller gets the stacked layout, which scrolls like any page.
   Exported so ArtifactsBrowser's own height clamp can key off the exact same condition - it used
   to use its own, differently-thresholded breakpoint, and the mismatch let the stacked layout's
   un-clamped content visually overflow past a box that was height-clamped anyway, bleeding into
   the page footer below it. */
export const FIT_QUERY = '(min-width:1000px) and (min-height:680px)';
/** The sky's own proportions, padding included, so a box with this aspect ratio holds the canvas exactly. */
const SKY_ASPECT = `${skyGeometry.viewBox.width} / ${skyGeometry.viewBox.height + 2 * VIEW_PAD}`;
/** What a click may land on without clearing the selection: things to act on, the reading panel, and dialogs. */
const KEEP_SELECTION = 'button, a, input, textarea, select, aside, [role="button"], [role="radio"], .MuiDialog-root';
const SKY_RATIO = skyGeometry.viewBox.width / (skyGeometry.viewBox.height + 2 * VIEW_PAD);

/**
 * Draws a ConceptGraphArtifact as a dark "concept sky": concepts are bone-coloured stars, the
 * people in the room draw the constellations. Contributions are diamonds (or the line between
 * two concepts), solid when a direct quote survived and dashed when only a summary did, and
 * origin prompts are small pills dotted to what they led to. On a series graph each star's ring
 * is cut into one arc per session it appears in.
 *
 * Three views share one set of selections: Sky (every star at its fixed place), Orbit (the
 * selected concept at the centre, the rest on rings by distance) and List, the complete
 * keyboard and screen-reader equivalent. Filtering fades but never moves anything. Layout and
 * rules live in utils/conceptSky.ts; this component only holds the reader's state and wires
 * the pieces in components/artifacts/sky together.
 *
 * The dark theme is scoped to the `.concept-sky` container, so the surrounding app stays light.
 * Nothing that identifies a speaker (a pseudonym, a message id) is read or drawn anywhere in
 * the sky: these graphs come out of Chatham House Rule events. See {@link buildScene}.
 */
export const ConceptGraphView = ({
  payload,
  header,
  conversationId,
  initialSelectedId,
  initialFoldedId,
  highlightIds,
  panelLinks,
}: ConceptGraphViewProps) => {
  const track = useCallback(
    (action: string, name: string, value?: number) => trackArtifactEvent(conversationId, 'graph', action, name, value),
    [conversationId],
  );
  const scene = useMemo(() => buildScene(payload), [payload]);
  const narrow = useMediaQuery(NARROW_QUERY, { noSsr: true });
  const fit = useMediaQuery(FIT_QUERY, { noSsr: true });
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)', { noSsr: true });

  const [layout, setLayout] = useState<'sky' | 'orbit'>('sky');
  const [list, setList] = useState(narrow);
  const [filterRaw, setFilter] = useState<SkyFilter>('all');
  const [selectedRaw, setSelected] = useState<string | null>(() =>
    initialSelectedId && nodeKind(scene, initialSelectedId) === 'concept' ? initialSelectedId : null,
  );
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [orbitCenter, setOrbitCenter] = useState<string | null>(() =>
    initialSelectedId && nodeKind(scene, initialSelectedId) === 'concept' ? initialSelectedId : null,
  );
  // Folded detail: the member whose subview is open, and the star whose children are laid out round it.
  const [foldedRaw, setFoldedId] = useState<string | null>(() =>
    initialFoldedId && scene.foldedConcepts.get(initialFoldedId)?.foldedInto === initialSelectedId ? initialFoldedId : null,
  );
  const [expandedRaw, setExpandedFor] = useState<string | null>(null);

  // A revised payload can drop what was selected or filtered by; fall back rather than point at nothing.
  const selectedId = nodeKind(scene, selectedRaw) ? selectedRaw : null;
  const filter: SkyFilter = filterRaw !== 'all' && filterRaw >= scene.sessionCount ? 'all' : filterRaw;
  const view: SkyView = list ? 'list' : layout;
  // Both only mean something while their star is the selection: anything else that changes it ends them.
  const folded = foldedRaw ? (scene.foldedConcepts.get(foldedRaw) ?? null) : null;
  const openFolded = folded && folded.foldedInto === selectedId ? folded : null;
  const expandedId = expandedRaw && expandedRaw === selectedId && scene.folds.has(expandedRaw) ? expandedRaw : null;

  const skyPositions = useMemo(() => layoutSky(scene.model), [scene.model]);
  const orbitPositions = useMemo(() => layoutOrbit(scene.model, orbitCenter).positions, [scene.model, orbitCenter]);
  const targetPositions = layout === 'orbit' ? orbitPositions : skyPositions;
  const positions = useTweenedPositions(targetPositions, reduceMotion);
  const filterState = useMemo(() => filterSky(scene.model, filter), [scene.model, filter]);

  // The sky reports a dwell with the same name `select` uses (see analyticsName).
  const dwell = useCallback((name: string) => track('hover', name), [track]);
  const select = useCallback(
    (id: string | null) => {
      setSelected(id);
      setFoldedId(null);
      setExpandedFor((was) => (was === id ? was : null));
      if (id && nodeKind(scene, id) === 'concept') setOrbitCenter(id);
      // The kind, plus the backend's opaque analyticsId for a concept or prompt. Never the node id: it is a
      // slug of discussion text, and a contribution id would point at one person's account.
      if (id) track('select', analyticsName(scene, id) ?? 'unknown');
    },
    [scene, track],
  );
  // Every way the selection is dropped goes through here so each is counted, with how it happened.
  const deselect = useCallback(
    (method: 'toggle' | 'panel' | 'escape' | 'empty_sky') => {
      setSelected(null);
      setFoldedId(null);
      setExpandedFor(null);
      track('deselect', method);
    },
    [track],
  );
  // On the sky a second click on the selection clears it; chips and list rows always select.
  const toggle = useCallback(
    (id: string) => (selectedId === id ? deselect('toggle') : select(id)),
    [selectedId, select, deselect],
  );

  // A folded member opens as a subview of the concept it was folded into, which is what gets selected.
  const openFoldedMember = useCallback(
    (id: string, expand = false) => {
      const record = scene.foldedConcepts.get(id);
      if (!record) return;
      setSelected(record.foldedInto);
      setOrbitCenter(record.foldedInto);
      setFoldedId(id);
      setExpandedFor(expand ? record.foldedInto : null);
      track('select', 'folded_concept');
    },
    [scene, track],
  );
  const pickSearchHit = (hit: SearchHit) => {
    track('search', hit.foldedId ? 'folded_concept' : 'concept');
    if (hit.foldedId) openFoldedMember(hit.foldedId, !list);
    else select(hit.conceptId);
  };
  const toggleExpand = () => {
    if (!selectedId) return;
    track('expand', expandedId ? 'hide' : 'show');
    setExpandedFor(expandedId ? null : selectedId);
  };

  const changeView = (next: SkyView) => {
    track('view', next);
    if (next === 'list') {
      setList(true);
      return;
    }
    setList(false);
    setLayout(next);
  };

  const toggleOrbit = () => {
    if (view === 'orbit') return changeView('sky');
    if (selectedId && nodeKind(scene, selectedId) === 'concept') setOrbitCenter(selectedId);
    changeView('orbit');
  };

  const changeFilter = (next: SkyFilter) => {
    // Sessions are numbered from 1 in the picker ("Session 1"), so the value is that number.
    if (next === 'all') track('filter', 'full_series');
    else track('filter', 'session', next + 1);
    setFilter(next);
  };

  const controls = (
    <SkyControls
      scene={scene}
      view={view}
      filter={filter}
      onView={changeView}
      onFilter={changeFilter}
      onSearchPick={pickSearchHit}
    />
  );
  // What the sky keeps lit instead of the selection's constellation: just an open member's statements, or just
  // the expanded star and what touches it. Null otherwise, and the usual selection rules apply.
  const emphasis = useMemo<FocusSet | null>(() => {
    if (openFolded) {
      const contributions = new Set((openFolded.contributions ?? []).filter((k) => scene.contributions.has(k)));
      const concepts = new Set([openFolded.foldedInto]);
      for (const k of contributions) for (const c of scene.model.contributionConcepts.get(k) ?? []) concepts.add(c);
      return { ids: new Set([...concepts, ...contributions]), concepts, contributions };
    }
    if (expandedId) {
      const contributions = new Set(scene.model.contributionsOf.get(expandedId) ?? []);
      return { ids: new Set([expandedId, ...contributions]), concepts: new Set([expandedId]), contributions };
    }
    if (highlightIds && !selectedId) {
      const concepts = new Set([...highlightIds].filter((id) => scene.concepts.has(id)));
      if (concepts.size === 0) return null;
      const contributions = new Set([...concepts].flatMap((id) => scene.model.contributionsOf.get(id) ?? []));
      return { ids: new Set([...concepts, ...contributions]), concepts, contributions };
    }
    return null;
  }, [openFolded, expandedId, highlightIds, selectedId, scene]);
  const expansion = useMemo(() => {
    const at = expandedId ? positions.get(expandedId) : undefined;
    if (!expandedId || !at) return null;
    const ring = foldRing(at, expandedId, scene.folds.get(expandedId) ?? []);
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    return {
      ...ring,
      placed: ring.placed.map((c) => ({
        ...c,
        position: { x: clamp(c.position.x, 24, 976), y: clamp(c.position.y, 14, 666) },
      })),
      survivorId: expandedId,
      survivorLabel: scene.concepts.get(expandedId)?.label ?? '',
    };
  }, [expandedId, positions, scene]);
  const canvas = (
    <SkyCanvas
      scene={scene}
      positions={positions}
      targetPositions={targetPositions}
      orbit={layout === 'orbit'}
      filter={filterState}
      hoverId={hoverId}
      selectedId={selectedId}
      onHover={setHoverId}
      onDwell={dwell}
      onToggle={toggle}
      emphasis={emphasis}
      expansion={expansion}
      foldedId={openFolded?.id ?? null}
      onOpenFolded={(id) => openFoldedMember(id, true)}
    />
  );
  const listView = (
    <SkyList
      scene={scene}
      filter={filter}
      selectedId={selectedId}
      onSelect={select}
      onOpenFolded={(id) => openFoldedMember(id)}
      foldedId={openFolded?.id ?? null}
      narrow={narrow}
    />
  );
  const panel = (
    <SkyPanel
      scene={scene}
      selectedId={selectedId}
      filter={filterState}
      view={view}
      onSelect={select}
      onClear={() => deselect('panel')}
      onToggleOrbit={toggleOrbit}
      sessionFilter={filter}
      folded={openFolded}
      onOpenFolded={(id) => openFoldedMember(id, !!expandedId)}
      onBackFromFolded={() => setFoldedId(null)}
      expanded={!!expandedId}
      canExpand={view !== 'list'}
      onToggleExpand={toggleExpand}
      links={panelLinks}
      fill={fit}
    />
  );
  const frameSx = {
    borderRadius: `${skyShape.radiusLg}px`,
    border: `1px solid ${cgVar('border')}`,
    overflow: 'hidden',
    bgcolor: cgVar('surfaceSky'),
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && selectedId) deselect('escape');
  };
  // Escape from anywhere else on the page (focus on the body, say, after a click on a chip that then swapped
  // away) still clears the selection and any open folded member. Keys inside the card are handled by onKeyDown
  // above, so they are skipped here; text fields, selects and open dialogs keep their own Escape.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selectedId) return undefined;
    const onWindowKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as Element | null;
      if (target && rootRef.current?.contains(target)) return;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"]')) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      deselect('escape');
    };
    window.addEventListener('keydown', onWindowKey);
    return () => window.removeEventListener('keydown', onWindowKey);
  }, [selectedId, deselect]);
  // The sky draws its labels at a size that suits a wide card; on a phone they shrink past reading.
  const narrowHint =
    narrow && view !== 'list' ? (
      <Box
        role="note"
        sx={{ fontSize: 13, color: cgVar('textSecondary'), display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}
      >
        Labels are small at this width.
        <Box
          component="button"
          type="button"
          onClick={() => changeView('list')}
          sx={{ ...chipSx, minHeight: skyShape.targetMin }}
        >
          Switch to the list
        </Box>
      </Box>
    ) : null;
  // A click on empty sky, or on the card around it, puts the graph back as it was: nothing selected, nothing
  // dimmed. Anything you can act on, the reading panel you may be reading, and the dialogs opened from here
  // (which bubble through React even though they render elsewhere) are left alone.
  const onClick = (e: React.MouseEvent) => {
    if (!selectedId) return;
    if ((e.target as Element).closest(KEEP_SELECTION)) return;
    deselect('empty_sky');
  };
  const skySx = {
    borderRadius: `${skyShape.radiusLg}px`,
    border: `1px solid ${cgVar('border')}`,
    bgcolor: cgVar('surfaceSky'),
    color: cgVar('textBody'),
  };

  // One screen: the sky fills the height it is given, with the artifact's heading, the reading panel and
  // the feedback row stacked in a column beside it, so nothing is below the fold.
  if (fit) {
    return (
      <Box ref={rootRef} sx={{ height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <SkyStyle />
        <SkyViewStyle />
        <Box
          className="concept-sky"
          onKeyDown={onKeyDown}
          onClick={onClick}
          sx={{
            ...skySx,
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) clamp(340px, 30vw, 600px)',
            gap: 2,
            p: 1.5,
          }}
        >
          <Box sx={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
            {controls}
            <Box
              sx={{
                flex: 1,
                minHeight: 0,
                containerType: 'size',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {view === 'list' ? (
                <Box sx={{ width: '100%', height: '100%', overflowY: 'auto' }}>{listView}</Box>
              ) : (
                // As large as fits both ways, at the canvas's own proportions, so the hover card stays on its star.
                <Box
                  sx={{
                    ...frameSx,
                    boxSizing: 'border-box',
                    width: `min(100cqw, calc(100cqh * ${SKY_RATIO}))`,
                    aspectRatio: SKY_ASPECT,
                  }}
                >
                  {canvas}
                </Box>
              )}
            </Box>
          </Box>
          <Box sx={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {header}
            {panel}
            {/* The key lives in the reading column, which has room to spare, so the sky gets the full height. */}
            {view !== 'list' && <SkyLegend scene={scene} />}
          </Box>
        </Box>
        <GraphFeedback compact conversationId={conversationId} />
      </Box>
    );
  }

  return (
    <Box ref={rootRef}>
      <SkyStyle />
      <SkyViewStyle />
      {header && <Box sx={{ mb: 1.5 }}>{header}</Box>}
      <Box
        className="concept-sky"
        onKeyDown={onKeyDown}
        onClick={onClick}
        sx={{ ...skySx, display: 'flex', flexDirection: 'column', gap: 2, p: { xs: 1.5, sm: 2.5 } }}
      >
        {controls}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'stretch' }}>
          <Box sx={{ flex: '999 1 600px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {view === 'list' ? (
              listView
            ) : (
              <>
                {narrowHint}
                <Box sx={frameSx}>{canvas}</Box>
                <SkyLegend scene={scene} />
              </>
            )}
          </Box>
          {panel}
        </Box>
      </Box>
      <GraphFeedback conversationId={conversationId} />
    </Box>
  );
};
