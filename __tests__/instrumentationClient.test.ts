import * as Sentry from '@sentry/nextjs';

jest.mock('@sentry/nextjs', () => ({
  init: jest.fn(),
  replayIntegration: jest.fn(() => ({ name: 'Replay' })),
  breadcrumbsIntegration: jest.fn((options) => ({ name: 'Breadcrumbs', options })),
  browserTracingIntegration: jest.fn((options) => ({ name: 'BrowserTracing', options })),
  consoleLoggingIntegration: jest.fn((options) => ({ name: 'ConsoleLogs', options })),
  captureRouterTransitionStart: jest.fn(),
}));

const loadClientConfig = (path: string) => {
  window.history.replaceState({}, '', path);
  jest.isolateModules(() => {
    require('../instrumentation-client');
  });
  return (Sentry.init as jest.Mock).mock.calls.at(-1)[0];
};

describe('client Sentry config', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('redacts reset tokens from errors, transactions, and breadcrumbs', () => {
    const config = loadClientConfig('/');
    const url = 'https://app.example.com/reset-password?token=secret';

    expect(config.beforeSend({ request: { url } }).request.url).not.toContain('secret');
    expect(config.beforeSendTransaction({ request: { url } }).request.url).not.toContain('secret');
    expect(config.beforeBreadcrumb({ data: { from: url } }).data.from).not.toContain('secret');
  });

  it('never records session replays', () => {
    (Sentry.replayIntegration as jest.Mock).mockClear();

    const config = loadClientConfig('/hallway');

    expect(Sentry.replayIntegration).not.toHaveBeenCalled();
    expect(config).not.toHaveProperty('replaysSessionSampleRate');
    expect(config).not.toHaveProperty('replaysOnErrorSampleRate');
  });

  it('collects no IP addresses, cookies, headers, query strings, or bodies', () => {
    const config = loadClientConfig('/');

    expect(config.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      queryParams: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      genAI: { inputs: false, outputs: false },
    });
  });

  it('redacts invite tokens from errors', () => {
    const config = loadClientConfig('/');
    const url = 'https://app.example.com/invite?token=secret';

    expect(config.beforeSend({ request: { url } }).request.url).not.toContain('secret');
  });

  it('redacts secrets from logs, spans, and breadcrumbs', () => {
    const config = loadClientConfig('/');
    const url = '/messages/c1?channel=chat,pw1&token=secret';

    expect(
      JSON.stringify(config.beforeSendLog({ message: `failed ${url}`, attributes: { accessToken: 'secret' } })),
    ).not.toMatch(/secret|pw1/);
    expect(JSON.stringify(config.beforeSendSpan({ description: `GET ${url}`, data: { 'url.full': url } }))).not.toMatch(
      /secret|pw1/,
    );
    expect(JSON.stringify(config.beforeBreadcrumb({ data: { url } }))).not.toMatch(/secret|pw1/);
  });

  it('does not record console output, clicked elements, or interaction timing', () => {
    const config = loadClientConfig('/');

    expect(config.integrations).toEqual(
      expect.arrayContaining([
        { name: 'Breadcrumbs', options: { console: false, dom: false } },
        { name: 'BrowserTracing', options: { enableInp: false } },
      ]),
    );
  });

  it('forwards console errors, and only errors, to Sentry Logs on every page', () => {
    for (const path of ['/hallway', '/invite?token=secret', '/reset-password?token=secret']) {
      const config = loadClientConfig(path);

      expect(config.enableLogs).toBe(true);
      expect(config.integrations).toContainEqual({ name: 'ConsoleLogs', options: { levels: ['error'] } });
    }
  });
});
