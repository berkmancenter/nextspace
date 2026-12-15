import * as Sentry from '@sentry/nextjs';

// Only init is replaced, to capture the app's options; everything else is the real SDK, so these tests check what
// would actually be sent rather than which options were passed.
jest.mock('@sentry/nextjs', () => ({ ...jest.requireActual('@sentry/nextjs'), init: jest.fn() }));

const sentEnvelopes: string[] = [];

const recordingTransport = (options: Parameters<typeof Sentry.createTransport>[0]) =>
  Sentry.createTransport(options, async (request) => {
    sentEnvelopes.push(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body));
    return { statusCode: 200 };
  });

const sentText = async () => {
  await Sentry.flush(2000);
  return sentEnvelopes.join('\n');
};

describe('what the browser sends to Sentry', () => {
  beforeAll(() => {
    // jsdom has no performance timeline, which page-load tracing reads at start-up.
    performance.getEntriesByType ??= () => [];
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    window.history.replaceState({}, '', '/assistant?conversationId=c1&channel=chat,chat-secret');
    jest.isolateModules(() => {
      require('../instrumentation-client');
    });
    const appOptions = (Sentry.init as jest.Mock).mock.calls.at(-1)[0];
    jest.requireActual('@sentry/nextjs').init({
      ...appOptions,
      dsn: 'https://public@sentry.example.com/1',
      transport: recordingTransport,
    });
  });

  beforeEach(() => {
    sentEnvelopes.length = 0;
  });

  afterAll(async () => {
    await Sentry.close();
    jest.restoreAllMocks();
  });

  it('forwards a console error as a log with secrets redacted', async () => {
    console.error('join failed', { accessToken: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln', conversationId: 'c1' });

    const sent = await sentText();

    expect(sent).toContain('join failed');
    expect(sent).toContain('c1');
    expect(sent).not.toContain('eyJhbGciOiJIUzI1NiJ9');
  });

  it('does not forward console.log', async () => {
    console.log('private words');

    expect(await sentText()).not.toContain('private words');
  });

  it('sends errors without console lines, clicked labels, passcodes, or replays', async () => {
    console.log('private words');
    const button = document.createElement('button');
    button.setAttribute('aria-label', 'Reply to Quiet Owl');
    document.body.appendChild(button);
    button.click();

    Sentry.captureException(new Error('sentry-check-error'));
    const sent = await sentText();

    expect(sent).toContain('sentry-check-error');
    expect(sent).not.toMatch(/private words|Quiet Owl|chat-secret/);
    expect(sent).toContain('channel=chat,REDACTED');
    expect(sent).not.toContain('replay_event');
    button.remove();
  });
});
