jest.mock('../../utils', () => ({
  fetchArtifactVersion: jest.fn(),
  listArtifactVersions: jest.fn(),
}));

import { render, screen, waitFor } from '@testing-library/react';
import { listArtifactVersions } from '../../utils';
import { ArtifactVersionHistory } from '../../components/artifacts/ArtifactVersionHistory';
import { Artifact } from '../../types.internal';

const legacyNote =
  'Refined from 3 conversations — folded 5 concepts into related ones to stay within 24; each is still listed under the concept it was folded into';

describe('ArtifactVersionHistory wording', () => {
  it('never shows the word "folded" for a legacy stored note', async () => {
    (listArtifactVersions as jest.Mock).mockResolvedValue({
      results: [
        { id: 'v6', versionNumber: 6, note: legacyNote, createdAt: '2026-11-01T10:00:00Z' },
        { id: 'v1', versionNumber: 1, note: 'Generated from 4 messages', createdAt: '2026-10-01T10:00:00Z' },
      ],
      page: 1,
      totalPages: 1,
    });
    const { container } = render(
      <ArtifactVersionHistory
        artifact={{ id: 'a1', currentVersionNumber: 6 } as unknown as Artifact}
        onSelectVersion={jest.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText(/grouped 5 concepts into related themes/)).toBeTruthy());
    expect(container.textContent).not.toMatch(/folded/i);
    expect(screen.getByText('Generated from 4 messages')).toBeTruthy();
  });
});
