import { ReactNode, useEffect, useRef } from 'react';
import { Box } from '@mui/material';
import { GraphFoldedConcept } from '../../../types.internal';
import { plainFoldedLabels } from '../../../utils/conceptFolds';
import { contributionShape, isDashedContribution, promptLedTo, SkyFilter, SkyFilterState } from '../../../utils/conceptSky';
import { SkyScene, conceptLabel, nodeKind, relationPhrase, sessionName, sessionOfNode, sessionSummary } from './scene';
import { QuoteLineMark, SessionBadge, StatementDiamondMark, SummaryDiamondMark, SummaryLineMark } from './SkyMarks';
import { chipSx, eyebrowSx, linkButtonSx, mutedEyebrowSx, noteSx, serifRelationSx } from './styles';
import { cgVar, skyShape } from './tokens';

export type SkyView = 'sky' | 'orbit' | 'list';

/** One entry of a group of links the panel is given to show: a link when it can be followed, plain text when not. */
export interface PanelLink {
  key: string;
  label: string;
  /** What a link is followed to; also makes it a real anchor, so it can be copied or opened in a new tab. */
  href?: string;
  /** Without this the entry is plain text, e.g. an event that has no graph to open. */
  onClick?: () => void;
  /** A short aside after the label ("no map yet"). */
  note?: string;
}
export interface PanelLinkGroup {
  heading: string;
  /** A line under the links, e.g. that they were matched by wording and may be incomplete. */
  note?: string;
  links: PanelLink[];
}
/** Links to other views of the same series, which the panel shows for a selected concept or an open member. */
export interface PanelLinks {
  forConcept?: (conceptId: string) => PanelLinkGroup | null;
  forMember?: (memberId: string) => PanelLinkGroup | null;
}

interface SkyPanelProps {
  scene: SkyScene;
  selectedId: string | null;
  filter: SkyFilterState;
  view: SkyView;
  /** Select a thing from the panel's chips and links (never toggles it off). */
  onSelect: (id: string) => void;
  onClear: () => void;
  /** Enter Orbit around the selected concept, or leave it. */
  onToggleOrbit: () => void;
  /** The session the sky is filtered to, so a chip can say which folded members came up in it. */
  sessionFilter?: SkyFilter;
  /** The folded member whose subview is open, if any. It belongs to the selected concept. */
  folded?: GraphFoldedConcept | null;
  onOpenFolded?: (id: string) => void;
  /** Leave the subview for the concept it was folded into. */
  onBackFromFolded?: () => void;
  /** Whether the selected star's folded children are laid out around it, and the control for it. */
  expanded?: boolean;
  /** False in the list, which nests its folded children already. */
  canExpand?: boolean;
  onToggleExpand?: () => void;
  /** Links out to other views (the series' events, or a series theme), when this graph is part of a hybrid. */
  links?: PanelLinks;
  /** Take the rest of the height of a column that is exactly one window tall, and scroll inside it. */
  fill?: boolean;
}

const SUMMARY_ONLY_NOTE = 'Summary only. There is no direct quote for this contribution.';

const ellipsis = (text: string, max = 70) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const Chips = ({ children }: { children: ReactNode }) => (
  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>{children}</Box>
);

const Section = ({ children }: { children: ReactNode }) => (
  <Box
    component="section"
    sx={{
      display: 'flex',
      flexDirection: 'column',
      gap: 1.25,
      pt: 2,
      borderTop: `1px solid ${cgVar('divider')}`,
    }}
  >
    {children}
  </Box>
);

/** The mark that stands for a contribution: a line when it joins two concepts, else a diamond; dashed if summary only. */
function ContributionMark({ conceptCount, dashed }: { conceptCount: number; dashed: boolean }) {
  if (contributionShape(conceptCount) === 'line')
    return dashed ? <SummaryLineMark width={28} /> : <QuoteLineMark width={28} />;
  return dashed ? <SummaryDiamondMark size={22} /> : <StatementDiamondMark size={22} />;
}

/**
 * The reading panel: beside the sky on wide screens, below it on narrow ones, and an
 * `aria-live` region so a screen reader hears what a selection opened.
 *
 * Shows the selected concept, contribution or origin prompt, or an explainer with counts when
 * nothing is selected. Wording is shown exactly as the payload carries it. Who said it is never
 * shown: see {@link SkyScene} for why only the session is safe.
 */
export function SkyPanel({
  scene,
  selectedId,
  filter,
  view,
  onSelect,
  onClear,
  onToggleOrbit,
  fill,
  sessionFilter = 'all',
  folded = null,
  onOpenFolded,
  onBackFromFolded,
  links,
  expanded = false,
  canExpand = false,
  onToggleExpand,
}: SkyPanelProps) {
  const kind = nodeKind(scene, selectedId);
  // Opening or leaving a folded member swaps the panel's contents under the reader's focus (the chip they
  // pressed is gone), so keep focus on the panel: Escape and Tab then carry on from where they are.
  const panelRef = useRef<HTMLElement>(null);
  const foldedKey = folded?.id ?? null;
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (document.activeElement === document.body || panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [foldedKey]);
  // The panel is one scroller reused for every selection, so a new star would otherwise open part way down
  // whatever was read last. Back from a chip is a new view too.
  const selectionKey = selectedId ?? '';
  useEffect(() => {
    panelRef.current?.scrollTo?.({ top: 0 });
    if (panelRef.current) panelRef.current.scrollTop = 0;
  }, [selectionKey, foldedKey]);
  const chip = (id: string) => (
    <Box component="button" type="button" key={id} sx={chipSx} onClick={() => onSelect(id)}>
      {conceptLabel(scene, id)}
    </Box>
  );
  const promptChip = (promptId: string) => {
    const prompt = scene.prompts.get(promptId);
    if (!prompt) return null;
    return (
      <Box component="button" type="button" sx={chipSx} onClick={() => onSelect(promptId)}>
        {ellipsis(prompt.text)}
      </Box>
    );
  };
  const closeButton = (label: string) => (
    <Box
      component="button"
      type="button"
      aria-label={label}
      onClick={onClear}
      sx={{
        width: skyShape.targetMin,
        height: skyShape.targetMin,
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: `1px solid ${cgVar('borderStrong')}`,
        borderRadius: `${skyShape.radiusPill}px`,
        bgcolor: 'transparent',
        color: cgVar('textPrimary'),
        cursor: 'pointer',
      }}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d="M2 2l10 10M12 2L2 12" />
      </svg>
    </Box>
  );

  let body: ReactNode;

  if (kind === 'concept' && folded && folded.foldedInto === selectedId) {
    body = (
      <FoldedSubview
        scene={scene}
        folded={folded}
        survivorLabel={conceptLabel(scene, folded.foldedInto)}
        linkGroup={links?.forMember?.(folded.id)}
        onBack={() => onBackFromFolded?.()}
        closeButton={closeButton}
      />
    );
  } else if (kind === 'concept') {
    const concept = scene.concepts.get(selectedId!)!;
    const touching = (scene.model.contributionsOf.get(concept.id) ?? []).filter(
      (k) => filter.contributions.get(k)?.inFilter !== false,
    );
    const records = scene.folds.get(concept.id) ?? [];
    const plain = plainFoldedLabels(concept, records);
    body = (
      <>
        <Box sx={eyebrowSx}>Concept · joins {scene.model.degree.get(concept.id) ?? 0}</Box>
        <Box component="h2" sx={titleSx}>
          {concept.label}
        </Box>
        {concept.gloss && (
          <Box component="p" sx={{ m: 0, fontSize: 14, lineHeight: 1.55, color: cgVar('textBody') }}>
            {concept.gloss}
          </Box>
        )}
        {records.length === 0 && concept.foldedFrom && concept.foldedFrom.length > 0 && (
          <Box component="p" sx={{ m: 0, mt: -1, fontSize: 13, fontStyle: 'italic', color: cgVar('textSecondary') }}>
            Also encompasses {concept.foldedFrom.join(', ')}
          </Box>
        )}
        {records.length > 0 && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <Box sx={mutedEyebrowSx}>Also encompasses</Box>
            <Chips>
              {records.map((r) => {
                const inSession =
                  sessionFilter !== 'all' &&
                  (r.conversationIds ?? []).some((cid) => scene.sessionIndex.get(cid) === sessionFilter);
                return (
                  <Box
                    component="button"
                    type="button"
                    key={r.id}
                    sx={chipSx}
                    data-in-session={inSession || undefined}
                    aria-label={
                      inSession ? `${r.label}, came up in ${scene.sessionLabels[sessionFilter as number]}` : undefined
                    }
                    onClick={() => onOpenFolded?.(r.id)}
                  >
                    {inSession && <span aria-hidden="true">● </span>}
                    {r.label}
                  </Box>
                );
              })}
              {plain.map((label) => (
                <Box component="span" key={label} sx={{ ...plainChipSx }}>
                  {label}
                </Box>
              ))}
            </Chips>
          </Box>
        )}
        <LinkGroupView group={links?.forConcept?.(concept.id)} />
        {concept.origin && scene.prompts.has(concept.origin) && (
          <Section>
            <Box sx={mutedEyebrowSx}>Origin prompt</Box>
            <Chips>{promptChip(concept.origin)}</Chips>
          </Section>
        )}
        {touching.map((kid) => {
          const k = scene.contributions.get(kid)!;
          const others = (scene.model.contributionConcepts.get(kid) ?? []).filter((c) => c !== concept.id);
          const dashed = isDashedContribution(k);
          return (
            <Section key={kid}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                <ContributionMark conceptCount={(scene.model.contributionConcepts.get(kid) ?? []).length} dashed={dashed} />
                <Box component="button" type="button" sx={linkButtonSx} onClick={() => onSelect(kid)}>
                  {relationPhrase(k.kind)}
                </Box>
              </Box>
              {others.length > 0 && <Chips>{others.map(chip)}</Chips>}
              {dashed ? (
                <Box component="p" sx={noteSx}>
                  {SUMMARY_ONLY_NOTE}
                </Box>
              ) : (
                <Box component="p" sx={{ m: 0, fontSize: 14, lineHeight: 1.55, color: cgVar('textBody') }}>
                  {k.statement}
                </Box>
              )}
            </Section>
          );
        })}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 'auto', pt: 1 }}>
          <Box component="button" type="button" sx={primaryButtonSx} onClick={onToggleOrbit}>
            {view === 'orbit' ? 'Back to the sky' : 'Center the sky here'}
          </Box>
          {canExpand && records.length > 0 && (
            <Box
              component="button"
              type="button"
              aria-pressed={expanded}
              sx={{
                ...primaryButtonSx,
                bgcolor: 'transparent',
                color: cgVar('textPrimary'),
                border: `1px solid ${cgVar('borderStrong')}`,
              }}
              onClick={onToggleExpand}
            >
              {expanded ? 'Hide inside' : 'Show inside'}
            </Box>
          )}
          {closeButton('Close concept')}
        </Box>
      </>
    );
  } else if (kind === 'contribution') {
    const k = scene.contributions.get(selectedId!)!;
    const ids = scene.model.contributionConcepts.get(k.id) ?? [];
    const dashed = isDashedContribution(k);
    body = (
      <>
        <Box sx={eyebrowSx}>
          {dashed ? 'Summary-only contribution' : 'Contribution with a quote'} · joins {ids.length}
        </Box>
        {dashed ? (
          <>
            <Box component="p" sx={{ ...serifRelationSx, m: 0, fontSize: 19 }}>
              {relationPhrase(k.kind)}
            </Box>
            <Box component="p" sx={noteSx}>
              {SUMMARY_ONLY_NOTE}
            </Box>
          </>
        ) : (
          <>
            <Box component="p" sx={{ ...serifRelationSx, m: 0, fontSize: 19 }}>
              {relationPhrase(k.kind)}
            </Box>
            <Box
              component="p"
              sx={{
                m: 0,
                fontFamily: 'var(--cg-font-serif)',
                fontWeight: 350,
                fontSize: 21,
                lineHeight: 1.4,
                color: cgVar('textPrimary'),
              }}
            >
              {k.statement}
            </Box>
          </>
        )}
        {k.origin && scene.prompts.has(k.origin) && (
          <Section>
            <Box sx={mutedEyebrowSx}>Origin prompt</Box>
            <Chips>{promptChip(k.origin)}</Chips>
          </Section>
        )}
        <Section>
          <Box sx={mutedEyebrowSx}>Concepts this contribution connects</Box>
          <Chips>{ids.map(chip)}</Chips>
        </Section>
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 'auto', pt: 1 }}>
          {closeButton('Close contribution')}
        </Box>
      </>
    );
  } else if (kind === 'prompt') {
    const prompt = scene.prompts.get(selectedId!)!;
    const session = sessionOfNode(scene, prompt);
    const led = promptLedTo(scene.model.payload, prompt.id);
    const concepts = (scene.model.payload.concepts ?? []).filter((c) => c.origin === prompt.id);
    const contributions = (scene.model.payload.contributions ?? []).filter((k) => k.origin === prompt.id);
    body = (
      <>
        <Box sx={eyebrowSx}>
          Origin prompt{session !== undefined ? ` · ${sessionName(session)}` : ''} · led to {led.concepts}
        </Box>
        <Box component="h2" sx={{ ...titleSx, fontSize: 26, lineHeight: 1.25 }}>
          {prompt.text}
        </Box>
        {concepts.length > 0 && (
          <Section>
            <Box sx={mutedEyebrowSx}>Concepts that came out of it</Box>
            <Chips>{concepts.map((c) => chip(c.id))}</Chips>
          </Section>
        )}
        {contributions.length > 0 && (
          <Section>
            <Box sx={mutedEyebrowSx}>Contributions that came out of it</Box>
            <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexDirection: 'column' }}>
              {contributions.map((k) => (
                <Box component="li" key={k.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                  <ContributionMark
                    conceptCount={(scene.model.contributionConcepts.get(k.id) ?? []).length}
                    dashed={isDashedContribution(k)}
                  />
                  <Box component="button" type="button" sx={linkButtonSx} onClick={() => onSelect(k.id)}>
                    {relationPhrase(k.kind)}
                  </Box>
                </Box>
              ))}
            </Box>
          </Section>
        )}
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 'auto', pt: 1 }}>{closeButton('Close prompt')}</Box>
      </>
    );
  } else {
    const inView = (m: Map<string, { inFilter: boolean }>) => [...m.values()].filter((e) => e.inFilter).length;
    const stat = (n: number, label: string) => (
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: '2px',
          p: 1.5,
          borderRadius: '12px',
          bgcolor: cgVar('surfaceTile'),
        }}
      >
        <Box sx={{ fontFamily: 'var(--cg-font-serif)', fontSize: 30, lineHeight: 1 }}>{n}</Box>
        <Box sx={{ fontSize: 11, color: cgVar('textSecondary'), overflowWrap: 'normal' }}>{label}</Box>
      </Box>
    );
    body = (
      <>
        <Box sx={eyebrowSx}>Reading the sky</Box>
        <Box component="h2" sx={{ ...titleSx, fontSize: 28, lineHeight: 1.15 }}>
          Concepts are stars. The people in the room draw the lines between them.
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1.25 }}>
          {stat(inView(filter.concepts), 'concepts')}
          {stat(inView(filter.contributions), 'contributions')}
          {stat(inView(filter.prompts), 'prompts')}
        </Box>
        <Box component="p" sx={{ m: 0, fontSize: 14, lineHeight: 1.6, color: cgVar('textBody') }}>
          A diamond is one contribution joining several concepts; a contribution joining exactly two is drawn as the line
          between them. Solid means a direct quote survived. Dashed means summary only. The small pills are the prompts the
          conversation started from. Select a star, diamond or pill to read it.
        </Box>
        <Box component="p" sx={{ ...noteSx, mt: 'auto' }}>
          Who said what is never shown, only which session something came from.
        </Box>
      </>
    );
  }

  return (
    <Box
      component="aside"
      ref={panelRef}
      aria-label="Reading panel"
      aria-live="polite"
      // Focusable so a keyboard reader can scroll it: a hub concept can touch dozens of contributions.
      tabIndex={0}
      sx={{
        // `fill`: the panel is the rest of a column that is exactly one window tall, so it takes what is
        // left and scrolls inside it. Otherwise it sits beside or below the sky at its own height.
        flex: fill ? '1 1 0' : '1 1 320px',
        minHeight: 0,
        minWidth: 0,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 2.25,
        p: 3,
        borderRadius: `${skyShape.radiusLg}px`,
        bgcolor: cgVar('surfacePanel'),
        border: `1px solid ${cgVar('border')}`,
        overflowY: 'auto',
        // Capped so a hub's long panel scrolls beside the sky instead of stretching the whole row.
        alignSelf: fill ? 'stretch' : 'flex-start',
        maxHeight: fill ? 'none' : 'min(85vh, 780px)',
        // Statements run to a few hundred characters and labels are long: wrap, never clip.
        overflowWrap: 'anywhere',
      }}
    >
      {body}
    </Box>
  );
}

const titleSx = {
  m: 0,
  fontFamily: 'var(--cg-font-serif)',
  fontWeight: 400,
  fontSize: 32,
  lineHeight: 1.05,
  color: cgVar('textPrimary'),
};

const primaryButtonSx = {
  flex: 1,
  minHeight: skyShape.targetMin,
  border: 0,
  borderRadius: `${skyShape.radiusPill}px`,
  bgcolor: cgVar('star'),
  color: cgVar('surfaceSky'),
  font: '600 14px var(--cg-font-sans)',
  cursor: 'pointer',
};

const plainChipSx = {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: 36,
  px: 1.5,
  fontSize: 13,
  fontStyle: 'italic',
  color: cgVar('textSecondary'),
};

/** One numbered badge per session a folded member came up in, in that session's colour. Sessions only, never people. */
function SessionDots({ scene, conversationIds }: { scene: SkyScene; conversationIds: string[] }) {
  const sessions = [...new Set(conversationIds.map((id) => scene.sessionIndex.get(id)))]
    .filter((i): i is number => i !== undefined)
    .sort((a, b) => a - b);
  if (sessions.length === 0) return null;
  return (
    <Box
      role="img"
      aria-label={`Came up in ${sessionSummary(sessions)}`}
      sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}
    >
      {sessions.map((i) => (
        <Box key={i} component="span" title={sessionName(i)} sx={{ display: 'inline-flex' }}>
          <SessionBadge index={i} size={18} />
        </Box>
      ))}
      <Box component="span" sx={{ ml: 0.5, fontSize: 12, color: cgVar('textSecondary') }}>
        {sessionSummary(sessions)}
      </Box>
    </Box>
  );
}

/**
 * A folded member read on its own: "X, part of Y", its gloss, the sessions it came up in and the
 * statements that were about it. The same statements stay on the survivor's panel too. Nothing here can name
 * a speaker: a folded record carries only labels, sessions and contribution ids.
 */
function FoldedSubview({
  scene,
  folded,
  survivorLabel,
  linkGroup,
  onBack,
  closeButton,
}: {
  scene: SkyScene;
  folded: GraphFoldedConcept;
  survivorLabel: string;
  linkGroup?: PanelLinkGroup | null;
  onBack: () => void;
  closeButton: (label: string) => ReactNode;
}) {
  const statements = (folded.contributions ?? []).filter((id) => scene.contributions.has(id));
  return (
    <>
      <Box sx={eyebrowSx}>Grouped concept</Box>
      <Box component="h2" sx={titleSx}>
        {folded.label}, part of {survivorLabel}
      </Box>
      {folded.gloss && (
        <Box component="p" sx={{ m: 0, fontSize: 14, lineHeight: 1.55, color: cgVar('textBody') }}>
          {folded.gloss}
        </Box>
      )}
      <SessionDots scene={scene} conversationIds={folded.conversationIds ?? []} />
      <LinkGroupView group={linkGroup} />
      <Section>
        <Box sx={mutedEyebrowSx}>
          {statements.length === 0
            ? 'Statements'
            : `${statements.length} ${statements.length === 1 ? 'statement' : 'statements'} about it`}
        </Box>
        {statements.length === 0 && (
          <Box component="p" sx={noteSx}>
            Nothing was quoted for this one on its own. It came up as part of the conversation about {survivorLabel}, so read{' '}
            {survivorLabel} for the surrounding statements.
          </Box>
        )}
        {statements.map((kid) => {
          const k = scene.contributions.get(kid)!;
          const dashed = isDashedContribution(k);
          return (
            <Box key={kid} sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                <ContributionMark conceptCount={(scene.model.contributionConcepts.get(kid) ?? []).length} dashed={dashed} />
                <Box sx={serifRelationSx}>{relationPhrase(k.kind)}</Box>
              </Box>
              {dashed ? (
                <Box component="p" sx={noteSx}>
                  {SUMMARY_ONLY_NOTE}
                </Box>
              ) : (
                <Box component="p" sx={{ m: 0, fontSize: 14, lineHeight: 1.55, color: cgVar('textBody') }}>
                  {k.statement}
                </Box>
              )}
            </Box>
          );
        })}
      </Section>
      <Box sx={{ display: 'flex', gap: 1, mt: 'auto', pt: 1 }}>
        <Box component="button" type="button" sx={primaryButtonSx} onClick={onBack}>
          Back to {survivorLabel}
        </Box>
        {closeButton('Close concept')}
      </Box>
    </>
  );
}

/** A group of links to other views, as chips: real anchors when they have an address, so they can be shared. */
function LinkGroupView({ group }: { group?: PanelLinkGroup | null }) {
  if (!group || group.links.length === 0) return null;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }} data-panel-links>
      <Box sx={mutedEyebrowSx}>{group.heading}</Box>
      <Chips>
        {group.links.map((l) => {
          const text = (
            <>
              {l.label}
              {l.note && <Box component="span" sx={{ opacity: 0.7 }}>{` \u00b7 ${l.note}`}</Box>}
            </>
          );
          if (!l.onClick) {
            return (
              <Box component="span" key={l.key} sx={{ ...plainChipSx }}>
                {text}
              </Box>
            );
          }
          const go = l.onClick;
          return l.href ? (
            <Box
              component="a"
              key={l.key}
              href={l.href}
              sx={{ ...chipSx, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
              onClick={(e: React.MouseEvent) => {
                // A plain click stays in the page; a modified one (new tab, copy) keeps the address.
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                go();
              }}
            >
              {text}
            </Box>
          ) : (
            <Box component="button" type="button" key={l.key} sx={chipSx} onClick={go}>
              {text}
            </Box>
          );
        })}
      </Chips>
      {group.note && (
        <Box component="p" sx={{ ...noteSx, m: 0 }}>
          {group.note}
        </Box>
      )}
    </Box>
  );
}
