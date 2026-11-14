import { Box } from '@mui/material';
import { SkyFilter } from '../../../utils/conceptSky';
import { SearchHit } from '../../../utils/conceptFolds';
import { MANY_SESSIONS, SkyScene, sessionOptionLabel } from './scene';
import { SkySearch } from './SkySearch';
import { SkyView } from './SkyPanel';
import { cgVar, skyShape } from './tokens';

interface SkyControlsProps {
  scene: SkyScene;
  view: SkyView;
  filter: SkyFilter;
  onView: (view: SkyView) => void;
  onFilter: (filter: SkyFilter) => void;
  /** A search hit was chosen. Search is only offered when the graph has concepts. */
  onSearchPick?: (hit: SearchHit) => void;
}

const VIEWS: { id: SkyView; label: string }[] = [
  { id: 'sky', label: 'Sky' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'list', label: 'List' },
];

/**
 * The view switch (Sky, Orbit, List) and the session filter. The filter is hidden unless the
 * graph spans two or more sessions: with one or none there is nothing to filter by, and a
 * dropdown with a single option would only be a control that does nothing.
 */
export function SkyControls({ scene, view, filter, onView, onFilter, onSearchPick }: SkyControlsProps) {
  const sessions = Array.from({ length: scene.sessionCount }, (_, i) => i);
  // Past six sessions a flat list is a wall: group by month (sessions stay in order within and across groups) and
  // lead each with its number. Undated sessions share one group at the end.
  const grouped = sessions.length > MANY_SESSIONS;
  const groups = grouped ? groupByMonth(scene, sessions) : [];
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
      <Box role="group" aria-label="View" sx={{ display: 'inline-flex', gap: 0.5 }}>
        {VIEWS.map(({ id, label }) => (
          <Box
            key={id}
            component="button"
            type="button"
            aria-pressed={view === id}
            onClick={() => onView(id)}
            sx={{
              minWidth: skyShape.targetMin,
              minHeight: skyShape.targetMin,
              px: 2,
              border: `1px solid ${cgVar('borderStrong')}`,
              borderRadius: `${skyShape.radiusPill}px`,
              bgcolor: view === id ? cgVar('star') : 'transparent',
              color: view === id ? cgVar('surfaceSky') : cgVar('textPrimary'),
              font: '600 14px var(--cg-font-sans)',
              cursor: 'pointer',
            }}
          >
            {label}
          </Box>
        ))}
      </Box>
      {onSearchPick && scene.concepts.size > 0 && <SkySearch scene={scene} onPick={onSearchPick} />}
      {scene.sessionCount >= 2 && (
        <Box
          component="label"
          // minWidth 0 and a 100% cap let the select shrink with the card instead of pushing it wider on a phone.
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 1,
            fontSize: 13,
            color: cgVar('textSecondary'),
            minWidth: 0,
            maxWidth: '100%',
          }}
        >
          Show
          <Box
            component="select"
            value={String(filter)}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              onFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
            sx={{
              minHeight: skyShape.targetMin,
              minWidth: 0,
              maxWidth: '100%',
              textOverflow: 'ellipsis',
              px: 1.5,
              border: `1px solid ${cgVar('borderStrong')}`,
              borderRadius: `${skyShape.radiusMd}px`,
              bgcolor: cgVar('surfaceControl'),
              color: cgVar('textPrimary'),
              font: '500 14px var(--cg-font-sans)',
            }}
          >
            <option value="all">Full series</option>
            {grouped
              ? groups.map(([month, indices]) => (
                  <optgroup key={month || 'undated'} label={month || 'Undated'}>
                    {indices.map((i) => (
                      <option key={i} value={i}>
                        {sessionOptionLabel(scene, i)}
                      </option>
                    ))}
                  </optgroup>
                ))
              : sessions.map((i) => (
                  <option key={i} value={i}>
                    {scene.sessionLabels[i]}
                  </option>
                ))}
          </Box>
        </Box>
      )}
    </Box>
  );
}

/** Sessions grouped by month in order of first appearance; undated ones come last. */
export function groupByMonth(scene: Pick<SkyScene, 'sessionMonths'>, sessions: number[]): [string, number[]][] {
  const groups = new Map<string, number[]>();
  for (const i of sessions) {
    const month = scene.sessionMonths[i] ?? '';
    groups.set(month, [...(groups.get(month) ?? []), i]);
  }
  return [...groups].sort(([a], [b]) => Number(a === '') - Number(b === ''));
}
