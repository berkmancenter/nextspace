/** Shared `sx` for the composer's round enhancer (chip) buttons and send button, used by the message box and thread reply. */
export const chipButtonSx = {
  width: { xs: 38, sm: 36 },
  height: { xs: 38, sm: 36 },
  flexShrink: 0,
  fontSize: 17,
  fontWeight: 600,
  color: 'var(--nx-composer-chip-fg)',
  backgroundColor: 'var(--nx-composer-chip-bg)',
  border: 'var(--nx-chip-btn-border)',
  '&:hover': { color: 'var(--nx-composer-chip-hover-fg)', backgroundColor: 'var(--nx-composer-chip-hover-bg)' },
};

export const sendButtonSx = {
  width: { xs: 38, sm: 36 },
  height: { xs: 38, sm: 36 },
  flexShrink: 0,
  color: 'var(--nx-send-fg)',
  backgroundColor: 'var(--nx-composer-send-bg)',
  '&:hover': { backgroundColor: 'var(--nx-composer-send-hover-bg)' },
  '&.Mui-disabled': { color: 'var(--nx-send-fg)', backgroundColor: 'var(--nx-composer-send-bg)', opacity: 0.5 },
};
