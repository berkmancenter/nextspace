import { useId, useMemo, useState } from 'react';
import { Box } from '@mui/material';
import { SearchHit, searchConcepts } from '../../../utils/conceptFolds';
import { SkyScene } from './scene';
import { cgVar, skyShape } from './tokens';

interface SkySearchProps {
  scene: SkyScene;
  /** A hit was chosen: fly to and select its surface concept, and open the chip subview for a folded label. */
  onPick: (hit: SearchHit) => void;
}

/**
 * Search over concept labels, surface and folded, as a combobox: type, arrow through the hits, Enter picks.
 * A folded hit reads "Reliability, folded into Trust". Only labels are searched, which were screened before
 * they reached the graph; statements and anything about speakers are not.
 */
export function SkySearch({ scene, onPick }: SkySearchProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hits = useMemo(() => searchConcepts(scene.model.payload, query), [scene.model.payload, query]);
  const showList = open && query.trim() !== '';

  const pick = (hit: SearchHit) => {
    onPick(hit);
    setQuery('');
    setOpen(false);
  };
  const optionId = (i: number) => `${id}-opt-${i}`;

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && hits.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a + 1) % hits.length);
    } else if (e.key === 'ArrowUp' && hits.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a - 1 + hits.length) % hits.length);
    } else if (e.key === 'Enter' && showList && hits[active]) {
      e.preventDefault();
      pick(hits[active]);
    } else if (e.key === 'Escape' && (showList || query)) {
      // Closes the list rather than also clearing the sky's selection behind it.
      e.stopPropagation();
      setOpen(false);
      setQuery('');
    }
  };

  return (
    <Box sx={{ position: 'relative', flex: '1 1 220px', maxWidth: 360, minWidth: 0 }}>
      <Box
        component="input"
        type="search"
        role="combobox"
        aria-label="Search concepts"
        aria-expanded={showList}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={showList && hits[active] ? optionId(active) : undefined}
        placeholder="Search concepts"
        value={query}
        autoComplete="off"
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        sx={{
          boxSizing: 'border-box',
          width: '100%',
          minHeight: skyShape.targetMin,
          px: 2,
          border: `1px solid ${cgVar('borderStrong')}`,
          borderRadius: `${skyShape.radiusPill}px`,
          bgcolor: cgVar('surfaceControl'),
          color: cgVar('textPrimary'),
          font: '500 14px var(--cg-font-sans)',
          '&::placeholder': { color: cgVar('textPlaceholder') },
        }}
      />
      <Box
        component="ul"
        id={`${id}-list`}
        role="listbox"
        aria-label="Matching concepts"
        hidden={!showList}
        sx={{
          position: 'absolute',
          zIndex: 5,
          top: 'calc(100% + 4px)',
          left: 0,
          right: 0,
          m: 0,
          p: 0.5,
          listStyle: 'none',
          bgcolor: cgVar('surfaceControl'),
          border: `1px solid ${cgVar('borderStrong')}`,
          borderRadius: `${skyShape.radiusMd}px`,
          boxShadow: '0 12px 32px rgba(0,0,0,.4)',
          overflowWrap: 'anywhere',
        }}
      >
        {hits.length === 0 && (
          <Box
            component="li"
            role="option"
            aria-disabled="true"
            aria-selected="false"
            sx={{ p: 1.25, fontSize: 13, color: cgVar('textSecondary') }}
          >
            No concept matches
          </Box>
        )}
        {hits.map((hit, i) => (
          <Box
            component="li"
            role="option"
            key={hit.key}
            id={optionId(i)}
            aria-selected={i === active}
            // mousedown, not click: the input's blur would close the list before a click lands.
            onMouseDown={(e: React.MouseEvent) => {
              e.preventDefault();
              pick(hit);
            }}
            sx={{
              minHeight: skyShape.targetMin,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              px: 1.25,
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: 14,
              color: cgVar('textPrimary'),
              bgcolor: i === active ? cgVar('surfaceTile') : 'transparent',
            }}
          >
            {hit.label}
            {hit.survivorLabel && (
              <Box component="span" sx={{ fontSize: 12, color: cgVar('textSecondary') }}>
                folded into {hit.survivorLabel}
              </Box>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  );
}
