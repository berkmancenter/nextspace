import { renderHook, waitFor, act } from '@testing-library/react';
import type { NextRouter } from 'next/router';

// Mock the utils barrel (Api, RetrieveData, GetChannelPasscode, QueryParamsError)
const mockGetAccessToken = jest.fn();
const mockGetConfig = jest.fn();

jest.mock('../../utils', () => ({
  Api: {
    get: jest.fn(() => ({
      getAccessToken: mockGetAccessToken,
      GetConfig: mockGetConfig,
    })),
  },
  RetrieveData: jest.fn(),
  GetChannelPasscode: jest.fn(),
  QueryParamsError: jest.fn(),
}));

// Mock Helpers directly, since createConversationFromData/resolveConversationBotName
// are imported from '../utils/Helpers' rather than the barrel.
jest.mock('../../utils/Helpers', () => ({
  createConversationFromData: jest.fn(),
  resolveConversationBotName: jest.fn(),
}));

import { useConversationSetup } from '../../hooks/useConversationSetup';
import { savePresentationChannels } from '../../utils/presentationChannels';
import { RetrieveData, GetChannelPasscode, QueryParamsError } from '../../utils';
import { createConversationFromData, resolveConversationBotName } from '../../utils/Helpers';

const mockRetrieveData = RetrieveData as jest.Mock;
const mockGetChannelPasscode = GetChannelPasscode as jest.Mock;
const mockQueryParamsError = QueryParamsError as jest.Mock;
const mockCreateConversationFromData = createConversationFromData as jest.Mock;
const mockResolveConversationBotName = resolveConversationBotName as jest.Mock;

function makeRouter(overrides: Partial<NextRouter> = {}): NextRouter {
  return {
    query: { conversationId: 'test-conversation-id' },
    isReady: true,
    ...overrides,
  } as unknown as NextRouter;
}

function makeConversation(overrides: Record<string, any> = {}) {
  return {
    type: { name: 'eventAssistant' },
    features: [{ name: 'featureA', enabled: true }],
    name: 'My Event',
    properties: { feedbackFrequency: 3 },
    description: 'An event description',
    presenters: [{ name: 'Speaker One', bio: 'bio-one' }],
    moderators: [{ name: 'Mod One', bio: 'mod-bio' }],
    resources: [{ id: 'resource-1' }],
    agents: [
      { id: 'agent-1', agentType: 'eventAssistant' },
      { id: 'agent-2', agentType: 'other' },
    ],
    active: true,
    ...overrides,
  };
}

function renderSetup(routerOverrides: Partial<NextRouter> = {}, presentation = false) {
  const setConversationType = jest.fn();
  const setBotNameContext = jest.fn();
  const setResources = jest.fn();
  const router = makeRouter(routerOverrides);

  const view = renderHook(
    (props: { router: NextRouter }) =>
      useConversationSetup({
        socket: null,
        userId: 'user-1',
        router: props.router,
        setConversationType,
        setBotNameContext,
        setResources,
        presentation,
      }),
    { initialProps: { router } },
  );

  return { ...view, setConversationType, setBotNameContext, setResources, router };
}

describe('useConversationSetup', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    mockGetAccessToken.mockReturnValue('mock-access-token');
    mockGetConfig.mockResolvedValue({ conversationBotName: 'Berkie' });
    mockQueryParamsError.mockReturnValue(null);
    mockRetrieveData.mockResolvedValue({ id: 'raw-conversation-data' });
    mockCreateConversationFromData.mockResolvedValue(makeConversation());
    mockResolveConversationBotName.mockReturnValue('Berkie');
    mockGetChannelPasscode.mockReturnValue(null);
  });

  describe('initial / reset state', () => {
    it('returns default state before any fetch resolves', () => {
      const { result } = renderSetup();

      expect(result.current.eventName).toBe('');
      expect(result.current.botName).toBe('Berkie');
      expect(result.current.agentActive).toBe(true);
      expect(result.current.agentId).toBeNull();
      expect(result.current.eventStatus).toBe('active');
      expect(result.current.eventStatusLoaded).toBe(false);
      expect(result.current.showEventStatusDialog).toBe(false);
      expect(result.current.initialJoinComplete).toBe(false);
      expect(result.current.paramsError).toBeNull();
      expect(result.current.generalError).toBeNull();
    });

    it('exposes empty refs by default', () => {
      const { result } = renderSetup();

      expect(result.current.chatIntroRef.current).toEqual([]);
      expect(result.current.assistantIntroRef.current).toEqual([]);
      expect(result.current.hasJoinedConvRef.current).toBe(false);
    });

    it('clears conversation type and resets bot name context on mount', async () => {
      const { setConversationType, setBotNameContext } = renderSetup();

      await waitFor(() => {
        expect(setConversationType).toHaveBeenCalledWith(null);
        expect(setBotNameContext).toHaveBeenCalledWith('Berkie');
      });
    });

    it('re-clears conversation type when conversationId changes', async () => {
      const { result, setConversationType, rerender } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      setConversationType.mockClear();

      rerender({ router: makeRouter({ query: { conversationId: 'different-id' } }) });

      await waitFor(() => {
        expect(setConversationType).toHaveBeenCalledWith(null);
      });
    });
  });

  describe('fetch guard conditions', () => {
    it('does not fetch when there is no access token', async () => {
      mockGetAccessToken.mockReturnValue('');

      renderSetup();

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockRetrieveData).not.toHaveBeenCalled();
    });

    it('does not fetch when the router is not ready', async () => {
      renderSetup({ isReady: false });

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockRetrieveData).not.toHaveBeenCalled();
    });

    it('sets paramsError and skips fetching when QueryParamsError returns an error', async () => {
      mockQueryParamsError.mockReturnValue({ header: 'Missing required parameters', params: ['channel'] });

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.paramsError).toEqual({ header: 'Missing required parameters', params: ['channel'] });
      });

      expect(mockRetrieveData).not.toHaveBeenCalled();
    });
  });

  describe('presentation view', () => {
    beforeEach(() => {
      window.sessionStorage.clear();
    });

    it('does not fetch again when the passcodes move from the address bar into storage', async () => {
      const fullQuery = { conversationId: 'test-conversation-id', channel: ['chat,chat-pass'] };
      const { rerender } = renderSetup({ query: fullQuery }, true);
      await waitFor(() => expect(mockRetrieveData).toHaveBeenCalledTimes(1));

      savePresentationChannels('test-conversation-id', fullQuery.channel);
      rerender({ router: makeRouter({ query: { conversationId: 'test-conversation-id' } }) });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockRetrieveData).toHaveBeenCalledTimes(1);
    });
  });

  describe('conversation-not-found / error responses', () => {
    it('sets a Conversation Not Found paramsError when no data is returned', async () => {
      mockRetrieveData.mockResolvedValue(null);

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.paramsError).toEqual({ header: 'Conversation Not Found', params: [] });
      });

      expect(mockCreateConversationFromData).not.toHaveBeenCalled();
    });

    it('sets both paramsError and generalError when the error message indicates "not found"', async () => {
      mockRetrieveData.mockResolvedValue({ error: true, message: { message: 'Conversation not found' } });

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.paramsError).toEqual({ header: 'Conversation Not Found', params: [] });
        expect(result.current.generalError).toBe('Conversation not found');
      });
    });

    it('sets only generalError for a non-"not found" error message', async () => {
      mockRetrieveData.mockResolvedValue({ error: true, message: { message: 'Some other failure' } });

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.generalError).toBe('Some other failure');
      });

      expect(result.current.paramsError).toBeNull();
    });

    it('falls back to a default generalError message when none is provided', async () => {
      mockRetrieveData.mockResolvedValue({ error: true });

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.generalError).toBe('Error retrieving conversation.');
      });
    });
  });

  describe('successful fetch', () => {
    it('populates event details, features, and feedback frequency', async () => {
      const { result, setConversationType } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventName).toBe('My Event');
      });

      expect(setConversationType).toHaveBeenCalledWith({ name: 'eventAssistant' });
      expect(result.current.conversationFeatures).toEqual([{ name: 'featureA', enabled: true }]);
      expect(result.current.feedbackFrequency).toBe(3);
      expect(result.current.eventDescription).toBe('An event description');
      expect(result.current.speakers).toEqual([{ name: 'Speaker One', bio: 'bio-one' }]);
      expect(result.current.moderators).toEqual([{ name: 'Mod One', bio: 'mod-bio' }]);
    });

    it('defaults feedbackFrequency to 1 when not provided', async () => {
      mockCreateConversationFromData.mockResolvedValue(makeConversation({ properties: {} }));

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      expect(result.current.feedbackFrequency).toBe(1);
    });

    it('forwards array resources to setResources', async () => {
      const { setResources, result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      expect(setResources).toHaveBeenCalledWith([{ id: 'resource-1' }]);
    });

    it('does not call setResources when resources is not an array', async () => {
      mockCreateConversationFromData.mockResolvedValue(makeConversation({ resources: undefined }));

      const { setResources, result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      expect(setResources).not.toHaveBeenCalled();
    });

    it('resolves the bot name via resolveConversationBotName and applies it', async () => {
      mockResolveConversationBotName.mockReturnValue('CustomBot');

      const { result, setBotNameContext } = renderSetup();

      await waitFor(() => {
        expect(result.current.botName).toBe('CustomBot');
      });

      expect(setBotNameContext).toHaveBeenLastCalledWith('CustomBot');
    });

    it('marks eventStatusLoaded true once fetch completes', async () => {
      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });
    });

    describe('participantUrl', () => {
      it("builds the join link from the page's own query channels, not the fetched conversation", async () => {
        // The API withholds channel passcodes from anyone but the owner/admin, so a guest-signed-in
        // viewer's fetched conversation can have no usable channel info even when their own tab does
        // (e.g. a venue laptop). eventUrls is deliberately left off makeConversation()'s mock here —
        // the fix must not depend on it at all.
        const { result } = renderSetup({
          query: {
            conversationId: 'test-conversation-id',
            channel: ['chat,chat-pass', 'pregame,pregame-pass'],
          },
        });

        await waitFor(() => {
          expect(result.current.eventStatusLoaded).toBe(true);
        });

        expect(result.current.participantUrl).toBe(
          `${window.location.origin}/assistant/?conversationId=test-conversation-id&channel=chat,chat-pass&channel=pregame,pregame-pass`,
        );
      });

      it('omits channel params when the query has none', async () => {
        const { result } = renderSetup();

        await waitFor(() => {
          expect(result.current.eventStatusLoaded).toBe(true);
        });

        expect(result.current.participantUrl).toBe(
          `${window.location.origin}/assistant/?conversationId=test-conversation-id`,
        );
      });
    });

    describe('participantShortUrl', () => {
      it("reads the participant link's short URL from the fetched conversation", async () => {
        mockCreateConversationFromData.mockResolvedValue(
          makeConversation({
            eventLinks: {
              nextspace: {
                participant: { url: 'https://example.com/assistant', shortUrl: 'https://short.link/abc123', label: 'Participant link' },
              },
            },
          }),
        );
        const { result } = renderSetup();

        await waitFor(() => {
          expect(result.current.eventStatusLoaded).toBe(true);
        });

        expect(result.current.participantShortUrl).toBe('https://short.link/abc123');
      });

      it('is undefined when the conversation has no eventLinks (link shortening not configured, or an older conversation)', async () => {
        const { result } = renderSetup();

        await waitFor(() => {
          expect(result.current.eventStatusLoaded).toBe(true);
        });

        expect(result.current.participantShortUrl).toBeUndefined();
      });
    });
  });

  describe('agent resolution', () => {
    it('sets agentId and keeps agentActive true when an eventAssistant agent is present', async () => {
      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.agentId).toBe('agent-1');
      });

      expect(result.current.agentActive).toBe(true);
      expect(result.current.agentIds).toEqual(['agent-1', 'agent-2']);
    });

    it('sets agentActive to false when no eventAssistant agent is present', async () => {
      mockCreateConversationFromData.mockResolvedValue(
        makeConversation({ agents: [{ id: 'agent-9', agentType: 'other' }] }),
      );

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.agentActive).toBe(false);
      });

      expect(result.current.agentId).toBeNull();
      expect(result.current.agentIds).toEqual(['agent-9']);
    });
  });

  describe('event status handling', () => {
    it('shows the ended dialog when the conversation is inactive and has an endTime', async () => {
      mockCreateConversationFromData.mockResolvedValue(makeConversation({ active: false, endTime: '2026-01-01' }));

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatus).toBe('ended');
      });

      expect(result.current.showEventStatusDialog).toBe(true);
    });

    it('shows the future dialog when the conversation is inactive and has no endTime', async () => {
      mockCreateConversationFromData.mockResolvedValue(makeConversation({ active: false }));

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatus).toBe('future');
      });

      expect(result.current.showEventStatusDialog).toBe(true);
    });

    it('markEventEnded sets eventStatus to ended and shows the dialog', async () => {
      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      expect(result.current.eventStatus).toBe('active');

      act(() => {
        result.current.markEventEnded();
      });

      expect(result.current.eventStatus).toBe('ended');
      expect(result.current.showEventStatusDialog).toBe(true);
    });

    it('leaves eventStatus as active when the conversation is active', async () => {
      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      expect(result.current.eventStatus).toBe('active');
      expect(result.current.showEventStatusDialog).toBe(false);
    });

    describe('pre-event window', () => {
      it('leaves eventStatus as active and skips the dialog inside the window', async () => {
        const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString(); // 5 minutes from now
        mockCreateConversationFromData.mockResolvedValue(
          makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }), // window opens 10 min before
        );

        const { result } = renderSetup();

        await waitFor(() => {
          expect(result.current.eventStatusLoaded).toBe(true);
        });

        expect(result.current.eventStatus).toBe('active');
        expect(result.current.showEventStatusDialog).toBe(false);
      });

      it('leaves the future dialog showing before the window opens', async () => {
        const scheduledTime = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // 30 minutes from now
        mockCreateConversationFromData.mockResolvedValue(
          makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }), // window only opens 10 min before
        );

        const { result } = renderSetup();

        await waitFor(() => {
          expect(result.current.eventStatus).toBe('future');
        });

        expect(result.current.showEventStatusDialog).toBe(true);
      });

      it('leaves the future dialog showing when preEventMinutes is not configured', async () => {
        const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
        mockCreateConversationFromData.mockResolvedValue(makeConversation({ active: false, scheduledTime }));

        const { result } = renderSetup();

        await waitFor(() => {
          expect(result.current.eventStatus).toBe('future');
        });
      });

      it('leaves the future dialog showing for a draft conversation, even inside the window', async () => {
        const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString(); // 5 minutes from now
        mockCreateConversationFromData.mockResolvedValue(
          makeConversation({ active: false, draft: true, scheduledTime, preEventMinutes: 10 }),
        );

        const { result } = renderSetup();

        await waitFor(() => {
          expect(result.current.eventStatus).toBe('future');
        });

        expect(result.current.showEventStatusDialog).toBe(true);
      });

      describe("auto-recheck when the gate's target time arrives", () => {
        it('flips eventStatus to active once the pre-event window opens, without a refetch', async () => {
          const preEventMinutes = 10;
          const scheduledTime = new Date(Date.now() + preEventMinutes * 60 * 1000 + 2000).toISOString();
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes }),
          );
          // A captured pregame passcode is required for the cheap preEventWindow recheck (see
          // "switches to the pregame channel" below) — without one, the hook falls back to
          // rechecking at the full scheduledTime instead, which this test's budget can't cover.
          mockGetChannelPasscode.mockImplementation((channel: string) =>
            channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
          );

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
          });

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });
          const fetchCallsBeforeWindow = mockRetrieveData.mock.calls.length;

          await waitFor(
            () => {
              expect(result.current.eventStatus).toBe('active');
            },
            { timeout: 5000 },
          );

          expect(result.current.showEventStatusDialog).toBe(false);
          // Purely a local clock-based transition — no extra conversation fetch was needed.
          expect(mockRetrieveData.mock.calls.length).toBe(fetchCallsBeforeWindow);
        }, 8000); // Jest's 5000ms default would otherwise cut off the 5000ms waitFor below first.

        it('switches to the pregame channel and its passcode once the window opens', async () => {
          const preEventMinutes = 10;
          const scheduledTime = new Date(Date.now() + preEventMinutes * 60 * 1000 + 2000).toISOString();
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes }),
          );
          mockGetChannelPasscode.mockImplementation((channel: string) =>
            channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
          );

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
          });

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });
          expect(result.current.groupChatChannelName).toBe('chat');

          await waitFor(
            () => {
              expect(result.current.groupChatChannelName).toBe('pregame');
            },
            { timeout: 5000 },
          );

          expect(result.current.chatPasscode).toBe('pregame-pass');
          expect(result.current.eventStatus).toBe('active');
        }, 8000);

        it('flips eventStatus to active at the real start for missingPregameAccess, leaving the chat channel alone', async () => {
          const scheduledTime = new Date(Date.now() + 2000).toISOString(); // already inside the window
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }),
          );
          mockGetChannelPasscode.mockImplementation((channel: string) => (channel === 'chat' ? 'chat-pass' : null));

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: 'chat,chat-pass' },
          });

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });
          expect(result.current.groupChatChannelName).toBe('chat');

          await waitFor(
            () => {
              expect(result.current.eventStatus).toBe('active');
            },
            { timeout: 5000 },
          );

          expect(result.current.groupChatChannelName).toBe('chat');
          expect(result.current.chatPasscode).toBe('chat-pass');
        }, 8000);

        it('flips eventStatus to active at the real start when no pre-event window is configured', async () => {
          const scheduledTime = new Date(Date.now() + 2000).toISOString();
          mockCreateConversationFromData.mockResolvedValue(makeConversation({ active: false, scheduledTime })); // no preEventMinutes
          mockGetChannelPasscode.mockImplementation((channel: string) => (channel === 'chat' ? 'chat-pass' : null));

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: 'chat,chat-pass' },
          });

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });
          expect(result.current.groupChatChannelName).toBe('chat');

          await waitFor(
            () => {
              expect(result.current.eventStatus).toBe('active');
            },
            { timeout: 5000 },
          );

          expect(result.current.groupChatChannelName).toBe('chat');
          expect(result.current.chatPasscode).toBe('chat-pass');
        }, 8000);

        it('never auto-recovers a draft conversation, even once the window would otherwise have opened', async () => {
          const scheduledTime = new Date(Date.now() + 2000).toISOString();
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, draft: true, scheduledTime, preEventMinutes: 10 }),
          );

          const { result } = renderSetup();

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });

          await new Promise((resolve) => setTimeout(resolve, 800));
          expect(result.current.eventStatus).toBe('future');
        });

        it('never lifts the gate for an unparseable scheduledTime, instead of firing almost immediately', async () => {
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime: 'not-a-real-date', preEventMinutes: 10 }),
          );
          mockGetChannelPasscode.mockImplementation((channel: string) =>
            channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
          );

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
          });

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });

          // An unparseable scheduledTime makes the computed recheck target NaN rather than null,
          // which would otherwise arm an effectively-0ms timer (NaN delay behaves like 0) and lift
          // the gate almost immediately on an event with no real start time at all.
          await new Promise((resolve) => setTimeout(resolve, 200));
          expect(result.current.eventStatus).toBe('future');
        });

        it('still lifts the gate when the recheck timer fires a few ms early, instead of giving up for good', async () => {
          const preEventMinutes = 10;
          const realDateNow = Date.now.bind(Date);
          const scheduleBase = realDateNow();
          const scheduledTime = new Date(scheduleBase + preEventMinutes * 60 * 1000 + 2000).toISOString();
          const target = scheduleBase + 2000; // matches the hook's own windowStart computation

          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes }),
          );
          mockGetChannelPasscode.mockImplementation((channel: string) =>
            channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
          );

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
          });

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });

          // Simulates the real-world timer jitter the issue reports (~11% of runs): the very next
          // Date.now() call — the fired timer's own guard check — reports 1ms before its target,
          // as if the engine's timer fired a hair early. Everything else (the delay already
          // computed above, and any retry after this one) sees the real clock, which has
          // genuinely caught up by then.
          let forceEarlyOnce = true;
          const dateNowSpy = jest.spyOn(Date, 'now').mockImplementation(() => {
            if (forceEarlyOnce) {
              forceEarlyOnce = false;
              return target - 1;
            }
            return realDateNow();
          });

          try {
            await waitFor(
              () => {
                expect(result.current.eventStatus).toBe('active');
              },
              { timeout: 5000 },
            );
            expect(result.current.groupChatChannelName).toBe('pregame');
          } finally {
            dateNowSpy.mockRestore();
          }
        }, 8000);
      });

      describe('eventScheduledTime', () => {
        it('is populated from the conversation fetch, for driving a pre-event countdown', async () => {
          const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }),
          );

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: 'chat,chat-pass' },
          });

          await waitFor(() => {
            expect(result.current.eventStatusLoaded).toBe(true);
          });

          expect(result.current.eventScheduledTime).toBe(scheduledTime);
        });

        it('stays null when the conversation has no scheduledTime', async () => {
          mockCreateConversationFromData.mockResolvedValue(makeConversation({ active: true }));

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: 'chat,chat-pass' },
          });

          await waitFor(() => {
            expect(result.current.eventStatusLoaded).toBe(true);
          });

          expect(result.current.eventScheduledTime).toBeNull();
        });
      });

      describe('group chat channel', () => {
        it('uses the pregame channel and its passcode inside the window, when the URL carries one', async () => {
          const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }),
          );
          mockGetChannelPasscode.mockImplementation((channel: string) =>
            channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
          );

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
          });

          await waitFor(() => {
            expect(result.current.groupChatChannelName).toBe('pregame');
          });

          expect(result.current.chatPasscode).toBe('pregame-pass');
        });

        it('falls back to the chat channel inside the window when the URL has no pregame passcode', async () => {
          const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }),
          );
          mockGetChannelPasscode.mockImplementation((channel: string) => (channel === 'chat' ? 'chat-pass' : null));

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: 'chat,chat-pass' },
          });

          await waitFor(() => {
            expect(result.current.eventStatusLoaded).toBe(true);
          });

          expect(result.current.groupChatChannelName).toBe('chat');
          expect(result.current.chatPasscode).toBe('chat-pass');
        });

        it('uses the chat channel outside the window, even when a pregame passcode is present', async () => {
          const scheduledTime = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // outside a 10-minute window
          mockCreateConversationFromData.mockResolvedValue(
            makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }),
          );
          mockGetChannelPasscode.mockImplementation((channel: string) =>
            channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
          );

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
          });

          await waitFor(() => {
            expect(result.current.eventStatus).toBe('future');
          });

          expect(result.current.groupChatChannelName).toBe('chat');
          expect(result.current.chatPasscode).toBe('chat-pass');
        });

        it('defaults to the chat channel when the conversation is active', async () => {
          mockGetChannelPasscode.mockReturnValue('chat-pass');

          const { result } = renderSetup({
            query: { conversationId: 'test-conversation-id', channel: 'chat,chat-pass' },
          });

          await waitFor(() => {
            expect(result.current.eventStatusLoaded).toBe(true);
          });

          expect(result.current.groupChatChannelName).toBe('chat');
        });

        describe('markEventStarted', () => {
          it('switches from pregame to the real chat channel and its own passcode', async () => {
            const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
            mockCreateConversationFromData.mockResolvedValue(
              makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }),
            );
            mockGetChannelPasscode.mockImplementation((channel: string) =>
              channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
            );

            const { result } = renderSetup({
              query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
            });

            await waitFor(() => {
              expect(result.current.groupChatChannelName).toBe('pregame');
            });

            act(() => {
              result.current.markEventStarted();
            });

            expect(result.current.groupChatChannelName).toBe('chat');
            expect(result.current.chatPasscode).toBe('chat-pass');
          });

          it('drops hasJoinedConvRef so the join effect re-emits conversation:join for the new channel', async () => {
            const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
            mockCreateConversationFromData.mockResolvedValue(
              makeConversation({ active: false, scheduledTime, preEventMinutes: 10 }),
            );
            mockGetChannelPasscode.mockImplementation((channel: string) =>
              channel === 'pregame' ? 'pregame-pass' : 'chat-pass',
            );

            const { result } = renderSetup({
              query: { conversationId: 'test-conversation-id', channel: ['chat,chat-pass', 'pregame,pregame-pass'] },
            });

            await waitFor(() => {
              expect(result.current.groupChatChannelName).toBe('pregame');
            });

            result.current.hasJoinedConvRef.current = true;

            act(() => {
              result.current.markEventStarted();
            });

            expect(result.current.hasJoinedConvRef.current).toBe(false);
          });

          it('is a no-op when already on the chat channel', async () => {
            mockGetChannelPasscode.mockReturnValue('chat-pass');

            const { result } = renderSetup({
              query: { conversationId: 'test-conversation-id', channel: 'chat,chat-pass' },
            });

            await waitFor(() => {
              expect(result.current.eventStatusLoaded).toBe(true);
            });

            result.current.hasJoinedConvRef.current = true;

            act(() => {
              result.current.markEventStarted();
            });

            expect(result.current.groupChatChannelName).toBe('chat');
            expect(result.current.hasJoinedConvRef.current).toBe(true);
          });
        });
      });
    });
  });

  describe('channel passcodes', () => {
    it('resolves transcript and chat passcodes when a channel query param is present', async () => {
      mockGetChannelPasscode.mockImplementation((channel: string) =>
        channel === 'transcript' ? 'transcript-pass' : 'chat-pass',
      );

      const { result } = renderSetup({ query: { conversationId: 'test-conversation-id', channel: 'transcript,chat' } });

      await waitFor(() => {
        expect(result.current.transcriptPasscode).toBe('transcript-pass');
      });

      expect(result.current.chatPasscode).toBe('chat-pass');
      expect(mockGetChannelPasscode).toHaveBeenCalledWith('transcript', expect.any(Object), expect.any(Function));
      expect(mockGetChannelPasscode).toHaveBeenCalledWith('chat', expect.any(Object), expect.any(Function));
    });

    it('does not look up passcodes when there is no channel query param', async () => {
      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      expect(mockGetChannelPasscode).not.toHaveBeenCalled();
      expect(result.current.transcriptPasscode).toBe('');
      expect(result.current.chatPasscode).toBe('');
    });
  });

  describe('error handling', () => {
    it('sets a generic generalError and logs when fetching throws', async () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation();
      mockRetrieveData.mockRejectedValue(new Error('network fail'));

      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.generalError).toBe('Failed to fetch conversation data.');
      });

      expect(consoleError).toHaveBeenCalledWith('Error fetching conversation data:', expect.any(Error));

      consoleError.mockRestore();
    });
  });

  describe('exposed setters', () => {
    it('allows updating initialJoinComplete, showEventStatusDialog, and generalError', async () => {
      const { result } = renderSetup();

      await waitFor(() => {
        expect(result.current.eventStatusLoaded).toBe(true);
      });

      act(() => {
        result.current.setInitialJoinComplete(true);
      });
      expect(result.current.initialJoinComplete).toBe(true);

      act(() => {
        result.current.setShowEventStatusDialog(true);
      });
      expect(result.current.showEventStatusDialog).toBe(true);

      act(() => {
        result.current.setGeneralError('custom error');
      });
      expect(result.current.generalError).toBe('custom error');
    });
  });
});
