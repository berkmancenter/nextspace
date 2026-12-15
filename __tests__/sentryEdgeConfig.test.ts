import * as Sentry from '@sentry/nextjs';

jest.mock('@sentry/nextjs', () => ({
  init: jest.fn(),
}));

const loadConfig = () => {
  jest.isolateModules(() => {
    require('../sentry.edge.config');
  });
  return (Sentry.init as jest.Mock).mock.calls.at(-1)[0];
};

describe('edge Sentry config', () => {
  it('collects no IP addresses, cookies, headers, query strings, or bodies', () => {
    const config = loadConfig();

    expect(config.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      queryParams: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      genAI: { inputs: false, outputs: false },
    });
  });

  it('drops API request bodies from errors and transactions', () => {
    const config = loadConfig();
    const event = { request: { url: '/api/session', data: { accessToken: 'secret', refreshToken: 'secret' } } };

    expect(config.beforeSend(event).request).toEqual({ url: '/api/session' });
    expect(config.beforeSendTransaction(event).request).toEqual({ url: '/api/session' });
    expect(event.request.data).toEqual({ accessToken: 'secret', refreshToken: 'secret' });
  });

  it('redacts secrets from logs, spans, and breadcrumbs', () => {
    const config = loadConfig();
    const url = '/messages/c1?channel=chat,pw1&token=secret';

    expect(
      JSON.stringify(config.beforeSendLog({ message: `failed ${url}`, attributes: { accessToken: 'secret' } })),
    ).not.toMatch(/secret|pw1/);
    expect(JSON.stringify(config.beforeSendSpan({ description: `GET ${url}`, data: { 'url.full': url } }))).not.toMatch(
      /secret|pw1/,
    );
    expect(JSON.stringify(config.beforeBreadcrumb({ data: { url } }))).not.toMatch(/secret|pw1/);
  });
});
