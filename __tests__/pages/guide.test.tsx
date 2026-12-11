import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { axe } from 'jest-axe';
import GuidePage from '../../pages/guide/[conversationId]';

jest.mock('next/router', () => ({
  useRouter: () => ({
    query: { conversationId: 'test-conv-id' },
    isReady: true,
  }),
}));

jest.mock('../../content/whatsNew', () => ({
  getRecentEntries: jest.fn(() => []),
}));

const mockFetch = jest.fn();
global.fetch = mockFetch;

const GUIDE_RESPONSE = {
  conversationType: 'eventAssistant',
  conversationBotName: 'TestBot',
  features: [
    {
      name: 'mindmap',
      label: 'Mind Map',
      category: 'assistant',
      slashCommand: 'mindmap',
      userControlled: true,
      default: true,
      enabled: true,
      agents: [],
      description: 'Generate a visual mind map.',
    },
    {
      name: 'visualPreference',
      label: 'Visuals',
      category: 'assistant',
      userControlled: true,
      default: true,
      enabled: true,
      agents: [],
      description: 'Generates a visual when it would help explain a concept.',
    },
    {
      name: 'collectiveVoice',
      label: 'Collective Voice',
      category: 'group-chat',
      userControlled: false,
      default: true,
      enabled: true,
      agents: [],
      description: 'Surfaces what participants are thinking.',
    },
    {
      name: 'librarian',
      label: 'Reading Recommendations',
      category: 'resources',
      userControlled: false,
      default: true,
      enabled: true,
      agents: [],
      description: 'Periodically recommends relevant reading.',
    },
  ],
};

// userControlled: true + enabled: false → "Not available" pill
const GUIDE_RESPONSE_WITH_DISABLED = {
  ...GUIDE_RESPONSE,
  features: [
    ...GUIDE_RESPONSE.features.slice(0, 1),
    {
      name: 'visualPreference',
      label: 'Visuals',
      category: 'assistant',
      userControlled: true,
      default: true,
      enabled: false,
      agents: [],
      description: 'Generates a visual when it would help explain a concept.',
    },
    ...GUIDE_RESPONSE.features.slice(2),
  ],
};

// slashCommand + enabled: false → "Not available" pill per row
const GUIDE_RESPONSE_WITH_DISABLED_SLASH = {
  ...GUIDE_RESPONSE,
  features: [
    {
      name: 'mindmap',
      label: 'Mind Map',
      category: 'assistant',
      slashCommand: 'mindmap',
      userControlled: true,
      default: true,
      enabled: false,
      agents: [],
      description: 'Generate a visual mind map.',
    },
    ...GUIDE_RESPONSE.features.slice(1),
  ],
};

// userControlled: false + enabled: false → "Not available" pill
const GUIDE_RESPONSE_WITH_UNAVAILABLE = {
  ...GUIDE_RESPONSE,
  features: [
    ...GUIDE_RESPONSE.features.slice(0, 2),
    {
      name: 'collectiveVoice',
      label: 'Collective Voice',
      category: 'group-chat',
      userControlled: false,
      default: true,
      enabled: false,
      agents: [],
      description: 'Surfaces what participants are thinking.',
    },
    ...GUIDE_RESPONSE.features.slice(3),
  ],
};

function resolveWith(data: object) {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    json: async () => data,
  } as unknown as Response);
}

function rejectWith(status: number) {
  mockFetch.mockResolvedValueOnce({ ok: false, status } as unknown as Response);
}

describe('GuidePage', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:3000/v1';
  });

  it('shows a loading spinner before the fetch resolves', () => {
    mockFetch.mockReturnValueOnce(new Promise(() => {}));
    render(<GuidePage />);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows an error message on 404', async () => {
    rejectWith(404);
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByText('Conversation not found.')).toBeInTheDocument());
  });

  it('shows a not-found error for a community room conversation id', async () => {
    resolveWith({ ...GUIDE_RESPONSE, conversationType: 'communityRoom' });
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByText('Conversation not found.')).toBeInTheDocument());
  });

  it('fetches from the correct endpoint', async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith('http://localhost:3000/v1/conversations/test-conv-id/features'),
    );
  });

  it('labels the assistant tab section "Private Chat" regardless of the configured bot name', async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Private Chat' })).toBeInTheDocument());
  });

  it('renders slash commands under the commands tier', async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByText('/mindmap')).toBeInTheDocument());
  });

  it("shows 'Active' pill for an enabled slash command", async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() => {
      expect(screen.getByText('/mindmap')).toBeInTheDocument();
      // Multiple Active pills may exist (one per enabled slash command row)
      expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    });
  });

  it("shows 'Not available' pill for a disabled slash command", async () => {
    resolveWith(GUIDE_RESPONSE_WITH_DISABLED_SLASH);
    render(<GuidePage />);
    await waitFor(() => {
      expect(screen.getByText('/mindmap')).toBeInTheDocument();
      expect(screen.getByText('Not available')).toBeInTheDocument();
    });
  });

  it('marks a disabled slash command row with aria-disabled', async () => {
    resolveWith(GUIDE_RESPONSE_WITH_DISABLED_SLASH);
    render(<GuidePage />);
    await waitFor(() => {
      const row = screen.getByText('/mindmap').closest('[aria-disabled]');
      expect(row).toHaveAttribute('aria-disabled', 'true');
    });
  });

  it('shows caveat when a slash command is disabled', async () => {
    resolveWith(GUIDE_RESPONSE_WITH_DISABLED_SLASH);
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByText(/feature availability varies by event/i)).toBeInTheDocument());
  });

  it('renders user-controlled passive features with settings instructional text', async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() => {
      expect(screen.getByText('Visuals')).toBeInTheDocument();
      expect(screen.getByText(/toggle these on or off anytime via/i)).toBeInTheDocument();
    });
  });

  it('renders always-active features in the guide', async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() => {
      expect(screen.getByText('Collective Voice')).toBeInTheDocument();
    });
  });

  it('renders the Resources tab section for librarian features', async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Resources' })).toBeInTheDocument();
      expect(screen.getByText('Reading Recommendations')).toBeInTheDocument();
    });
  });

  it("falls back to 'Berkie' when conversationBotName is absent", async () => {
    resolveWith({ ...GUIDE_RESPONSE, conversationBotName: undefined });
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByText(/dig into topics with Berkie/)).toBeInTheDocument());
  });

  it('still renders a disabled automatic feature (enabled:false) in the guide', async () => {
    resolveWith(GUIDE_RESPONSE_WITH_UNAVAILABLE);
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByText('Collective Voice')).toBeInTheDocument());
  });

  describe('Unpacker', () => {
    const unpacker = (enabled: boolean) => ({
      name: 'unpacker',
      label: 'Unpacker',
      category: 'assistant',
      userControlled: false,
      default: false,
      enabled,
      agents: [],
      description: 'Lets participants ask the assistant to explain what the speaker just said in plain language.',
    });

    it('lists the Unpacker when the event turns it on', async () => {
      resolveWith({ ...GUIDE_RESPONSE, features: [...GUIDE_RESPONSE.features, unpacker(true)] });
      render(<GuidePage />);
      await waitFor(() => expect(screen.getByText('Unpacker')).toBeInTheDocument());
    });

    it('lists the Unpacker grayed out, with the caveat, when the event has it off', async () => {
      resolveWith({ ...GUIDE_RESPONSE, features: [...GUIDE_RESPONSE.features, unpacker(false)] });
      render(<GuidePage />);
      await waitFor(() => expect(screen.getByText('Unpacker')).toBeInTheDocument());
      expect(screen.getByText('Unpacker').closest('[aria-disabled]')).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByText(/feature availability varies by event/i)).toBeInTheDocument();
    });
  });

  it('renders an enabled user-controlled feature in the Preferences section', async () => {
    resolveWith(GUIDE_RESPONSE);
    render(<GuidePage />);
    await waitFor(() => {
      expect(screen.getByText('Visuals')).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Preferences' })).toBeInTheDocument();
    });
  });

  it('omits a disabled user-controlled feature from the Preferences section', async () => {
    resolveWith(GUIDE_RESPONSE_WITH_DISABLED);
    render(<GuidePage />);
    await waitFor(() => expect(screen.queryByText('Visuals')).not.toBeInTheDocument());
  });

  it("shows 'Not available' pill for a disabled automatic feature", async () => {
    resolveWith(GUIDE_RESPONSE_WITH_UNAVAILABLE);
    render(<GuidePage />);
    await waitFor(() => {
      expect(screen.getByText('Collective Voice')).toBeInTheDocument();
      expect(screen.getAllByText('Not available').length).toBeGreaterThan(0);
    });
  });

  it('marks any disabled automatic feature with aria-disabled', async () => {
    resolveWith(GUIDE_RESPONSE_WITH_UNAVAILABLE);
    render(<GuidePage />);
    await waitFor(() => {
      const row = screen.getByText('Collective Voice').closest('[aria-disabled]');
      expect(row).toHaveAttribute('aria-disabled', 'true');
    });
  });

  it('shows a caveat when a section has disabled features', async () => {
    resolveWith(GUIDE_RESPONSE_WITH_DISABLED);
    render(<GuidePage />);
    await waitFor(() => expect(screen.getByText(/feature availability varies by event/i)).toBeInTheDocument());
  });

  it('has no accessibility violations in the loaded state', async () => {
    resolveWith(GUIDE_RESPONSE);
    const { container } = render(<GuidePage />);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Private Chat' })).toBeInTheDocument());
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations when features are disabled', async () => {
    resolveWith(GUIDE_RESPONSE_WITH_UNAVAILABLE);
    const { container } = render(<GuidePage />);
    await waitFor(() => expect(screen.getByText('Not available')).toBeInTheDocument());
    expect(await axe(container)).toHaveNoViolations();
  });
});
