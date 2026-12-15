/**
 * @jest-environment node
 */
import * as Sentry from '@sentry/nextjs';

// Only init is replaced, to capture the app's options; everything else is the real SDK, so these tests check what
// would actually be sent rather than which options were passed.
jest.mock('@sentry/nextjs', () => ({ ...jest.requireActual('@sentry/nextjs'), init: jest.fn() }));

// Kept away from the test bodies: Sentry attaches nearby source lines to each stack frame, which would echo them.
const MESSAGE_TEXT = 'private words';
const COOKIE_SECRET = 'cookie-secret';
const QUERY_SECRET = 'query-secret';
const CLIENT_IP = '203.0.113.9';

const sentEnvelopes: string[] = [];

const recordingTransport = (options: Parameters<typeof Sentry.createTransport>[0]) =>
  Sentry.createTransport(options, async (request) => {
    sentEnvelopes.push(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body));
    return { statusCode: 200 };
  });

describe('what the server sends to Sentry', () => {
  beforeAll(() => {
    jest.isolateModules(() => {
      require('../sentry.server.config');
    });
    const appOptions = (Sentry.init as jest.Mock).mock.calls.at(-1)[0];
    jest.requireActual('@sentry/nextjs').init({
      ...appOptions,
      dsn: 'https://public@sentry.example.com/1',
      transport: recordingTransport,
      skipOpenTelemetrySetup: true,
    });
  });

  afterAll(async () => {
    await Sentry.close();
  });

  it('sends an API route error without the request body, cookies, headers, or IP address', async () => {
    Sentry.withIsolationScope((scope) => {
      // The same request data Sentry's API route wrapper records for a POST /api/request carrying a message.
      scope.setSDKProcessingMetadata({
        normalizedRequest: {
          url: `https://app.example.com/api/request?token=${QUERY_SECRET}`,
          method: 'POST',
          headers: { cookie: `nextspace-session=${COOKIE_SECRET}`, 'x-forwarded-for': CLIENT_IP },
          cookies: { 'nextspace-session': COOKIE_SECRET },
          data: { apiEndpoint: 'messages', payload: { body: MESSAGE_TEXT } },
        },
        ipAddress: CLIENT_IP,
      });
      Sentry.captureException(new Error('sentry-check-server'));
    });
    await Sentry.flush(2000);
    const sent = sentEnvelopes.join('\n');

    expect(sent).toContain('sentry-check-server');
    for (const secret of [MESSAGE_TEXT, COOKIE_SECRET, QUERY_SECRET, CLIENT_IP]) {
      expect(sent).not.toContain(secret);
    }
  });
});
