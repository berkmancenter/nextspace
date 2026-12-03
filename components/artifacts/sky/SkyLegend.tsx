import { Box } from '@mui/material';
import { MANY_SESSIONS, SkyScene } from './scene';
import {
  PromptPillMark,
  QuoteLineMark,
  SessionBadge,
  StarMark,
  StatementDiamondMark,
  SummaryDiamondMark,
  SummaryLineMark,
} from './SkyMarks';
import { SESSION_PALETTE, cgVar } from './tokens';

const itemSx = { display: 'inline-flex', alignItems: 'center', gap: 1 };

/**
 * What each mark means. The session key and the origin-prompt entry appear only when the
 * graph has sessions or prompts to point at: a legend entry for something the sky never draws
 * would be a question with no answer.
 */
export function SkyLegend({ scene }: { scene: SkyScene }) {
  const sessions = Array.from({ length: scene.sessionCount }, (_, i) => i);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, fontSize: 13, color: cgVar('textSecondary') }}>
      <Box
        component="ul"
        aria-label="Legend"
        sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: '10px 28px' }}
      >
        <Box component="li" sx={itemSx}>
          <StarMark size={22} />
          Concept star, brighter with more connections
        </Box>
        <Box component="li" sx={itemSx}>
          <StatementDiamondMark size={20} />
          Quote
        </Box>
        <Box component="li" sx={itemSx}>
          <SummaryDiamondMark size={20} />
          Summary only
        </Box>
        <Box component="li" sx={itemSx}>
          <QuoteLineMark width={32} />
          Quote joining two concepts
        </Box>
        <Box component="li" sx={itemSx}>
          <SummaryLineMark width={32} />
          Summary joining two concepts
        </Box>
        {scene.prompts.size > 0 && (
          <Box component="li" sx={itemSx}>
            <PromptPillMark color={cgVar('sessionFallback')} />
            Origin prompt
          </Box>
        )}
      </Box>
      {sessions.length > 0 && <SessionKey scene={scene} sessions={sessions} />}
    </Box>
  );
}

/**
 * The session key: a numbered, coloured ring per session. Past the palette the colours repeat and the number
 * is what tells sessions apart; past six the key folds into a disclosure so many events do not push the sky away.
 */
function SessionKey({ scene, sessions }: { scene: SkyScene; sessions: number[] }) {
  const list = (
    <Box
      component="ul"
      aria-label="Session colours"
      sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: '8px 18px', alignItems: 'center' }}
    >
      {sessions.map((i) => (
        <Box component="li" key={i} sx={itemSx}>
          <SessionBadge index={i} size={20} ring />
          {scene.sessionLabels[i]}
        </Box>
      ))}
    </Box>
  );
  const intro =
    sessions.length > SESSION_PALETTE.length
      ? `Ring colour and number are the session (colours repeat after ${SESSION_PALETTE.length}; read the number)`
      : 'Ring colour and number are the session';
  if (sessions.length <= MANY_SESSIONS) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Box component="span">{intro}</Box>
        {list}
      </Box>
    );
  }
  return (
    <Box component="details" sx={{ '& > summary': { cursor: 'pointer', minHeight: 32, display: 'list-item' } }}>
      <summary>
        {intro}: {sessions.length} sessions
      </summary>
      <Box sx={{ mt: 1 }}>{list}</Box>
    </Box>
  );
}
