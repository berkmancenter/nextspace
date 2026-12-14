import { isTokenPage, stripArtifactPasscode, scrubSentryEvent, scrubSensitiveText } from '../../utils/tokenPrivacy';

describe('scrubSensitiveText', () => {
  it('redacts the token from an absolute URL', () => {
    expect(scrubSensitiveText('https://app.example.com/reset-password?token=abc.def.ghi')).toBe(
      'https://app.example.com/reset-password?token=REDACTED',
    );
  });

  it('redacts the token when it is not the first query parameter', () => {
    expect(scrubSensitiveText('/reset-password?utm=email&token=abc&x=1#top')).toBe(
      '/reset-password?utm=email&token=REDACTED&x=1#top',
    );
  });

  it('leaves URLs without a token alone', () => {
    expect(scrubSensitiveText('/login?redirectTo=/hallway')).toBe('/login?redirectTo=/hallway');
  });

  it('redacts a token in the URL hash', () => {
    expect(scrubSensitiveText('/invite#token=abc')).toBe('/invite#token=REDACTED');
  });

  it('redacts a token inside a URL-encoded URL', () => {
    expect(scrubSensitiveText('/api/request?apiEndpoint=invite%3Ftoken%3Dabc%26view%3D1')).toBe(
      '/api/request?apiEndpoint=invite%3Ftoken%3DREDACTED%26view%3D1',
    );
  });

  it('redacts the artifact passcode', () => {
    expect(scrubSensitiveText('/artifacts/c1?artifactPasscode=abc&view=orbit')).toBe(
      '/artifacts/c1?artifactPasscode=REDACTED&view=orbit',
    );
  });

  it('redacts each channel passcode and keeps the channel names', () => {
    expect(scrubSensitiveText('/moderator/?conversationId=c1&channel=moderator,pw1&channel=chat,pw2')).toBe(
      '/moderator/?conversationId=c1&channel=moderator,REDACTED&channel=chat,REDACTED',
    );
  });

  it('redacts a channel passcode in URL-encoded form', () => {
    expect(scrubSensitiveText('/api/request?apiEndpoint=messages%2Fc1%3Fchannel%3Dchat%2Cpw2')).toBe(
      '/api/request?apiEndpoint=messages%2Fc1%3Fchannel%3Dchat%2CREDACTED',
    );
  });

  it('redacts a JWT anywhere in the text', () => {
    expect(scrubSensitiveText('Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln was refused')).toBe(
      'Bearer REDACTED was refused',
    );
  });

  it('redacts sensitive fields inside JSON text and keeps the rest', () => {
    expect(scrubSensitiveText('failed {"accessToken":"abc","passcode":1234,"conversationId":"c1"}')).toBe(
      'failed {"accessToken":"REDACTED","passcode":"REDACTED","conversationId":"c1"}',
    );
  });

  it('does not touch parameters that only end in "token"', () => {
    expect(scrubSensitiveText('/x?csrftoken=keep')).toBe('/x?csrftoken=keep');
  });
});

describe('scrubSentryEvent', () => {
  it('redacts the token from the request URL, query string, breadcrumbs, and spans', () => {
    const event = {
      transaction: '/reset-password?token=secret',
      request: {
        url: 'https://app.example.com/reset-password?token=secret',
        query_string: 'token=secret',
      },
      breadcrumbs: [{ category: 'navigation', data: { from: '/reset-password?token=secret', to: '/login' } }],
      spans: [{ description: 'GET /reset-password?token=secret', data: { url: '/reset-password?token=secret' } }],
    };

    const serialized = JSON.stringify(scrubSentryEvent(event));

    expect(serialized).not.toContain('secret');
    expect(serialized).toContain('token=REDACTED');
  });

  it('handles objects that refer back to themselves without recursing forever', () => {
    const replay: Record<string, unknown> = { url: '/reset-password?token=secret' };
    replay.self = replay;
    const event = { extra: { replay } };

    const scrubbed = scrubSentryEvent(event) as { extra: { replay: Record<string, unknown> } };

    expect(scrubbed.extra.replay.url).toBe('/reset-password?token=REDACTED');
  });

  it("leaves Sentry's internal processing metadata and class instances untouched", () => {
    class Scope {
      client = { scope: this as Scope };
    }
    const scope = new Scope();
    const event = { sdkProcessingMetadata: { capturedSpanScope: scope }, extra: { scope } };

    const scrubbed = scrubSentryEvent(event);

    expect(scrubbed.sdkProcessingMetadata).toBe(event.sdkProcessingMetadata);
    expect(scrubbed.extra.scope).toBe(scope);
  });

  it('redacts the values of sensitive field names, whatever their type', () => {
    const event = {
      extra: {
        accessToken: 'a',
        refreshToken: 'b',
        password: 'c',
        passcode: 1234,
        email: 'd@example.com',
        pseudonym: 'Quiet Owl',
        username: 'Quiet Owl',
        Authorization: 'Bearer x',
        cookies: { 'nextspace-session': 'e' },
        token: ['f', 'g'],
        conversationId: 'c1',
        isGuest: false,
      },
    };

    expect(scrubSentryEvent(event).extra).toEqual({
      accessToken: 'REDACTED',
      refreshToken: 'REDACTED',
      password: 'REDACTED',
      passcode: 'REDACTED',
      email: 'REDACTED',
      pseudonym: 'REDACTED',
      username: 'REDACTED',
      Authorization: 'REDACTED',
      cookies: 'REDACTED',
      token: 'REDACTED',
      conversationId: 'c1',
      isGuest: false,
    });
  });

  it('redacts channel passcodes in a query string Sentry has parsed into an object', () => {
    const event = { request: { query_string: { channel: ['chat,pw1', 'moderator,pw2'], conversationId: 'c1' } } };

    expect(scrubSentryEvent(event).request.query_string).toEqual({
      channel: ['chat,REDACTED', 'moderator,REDACTED'],
      conversationId: 'c1',
    });
  });

  it('redacts an object that appears more than once', () => {
    const shared = { url: '/invite?token=secret' };
    const event = { extra: { first: shared, second: shared } };

    const serialized = JSON.stringify(scrubSentryEvent(event));

    expect(serialized).not.toContain('secret');
  });

  it('redacts a query string that Sentry has parsed into an object', () => {
    const event = { request: { query_string: { token: 'secret', other: 'keep' } } };

    expect(scrubSentryEvent(event).request.query_string).toEqual({ token: 'REDACTED', other: 'keep' });
  });
});

describe('isTokenPage', () => {
  it('matches the password reset page', () => {
    expect(isTokenPage('/reset-password')).toBe(true);
  });

  it('matches the invite page', () => {
    expect(isTokenPage('/invite')).toBe(true);
  });

  it('matches the organizer confirmation page', () => {
    expect(isTokenPage('/confirm-organizer')).toBe(true);
  });

  it('does not match other pages', () => {
    expect(isTokenPage('/login')).toBe(false);
  });
});

describe('stripArtifactPasscode', () => {
  it('drops the query when the passcode is the only parameter', () => {
    expect(stripArtifactPasscode('/artifacts/c1?artifactPasscode=abc123')).toBe('/artifacts/c1');
  });

  it('keeps the other parameters, whatever the passcode position', () => {
    expect(stripArtifactPasscode('/artifacts/c1?artifactPasscode=abc&view=orbit')).toBe('/artifacts/c1?view=orbit');
    expect(stripArtifactPasscode('/artifacts/c1?view=orbit&artifactPasscode=abc')).toBe('/artifacts/c1?view=orbit');
    expect(stripArtifactPasscode('/a?x=1&artifactPasscode=abc&y=2#top')).toBe('/a?x=1&y=2#top');
  });

  it('leaves URLs without a passcode untouched', () => {
    expect(stripArtifactPasscode('/artifacts/c1')).toBe('/artifacts/c1');
    expect(stripArtifactPasscode('/artifacts/c1?view=orbit')).toBe('/artifacts/c1?view=orbit');
    expect(stripArtifactPasscode('/x?myartifactPasscode=keep')).toBe('/x?myartifactPasscode=keep');
  });

  it('returns an empty string when there is no URL', () => {
    expect(stripArtifactPasscode(undefined)).toBe('');
    expect(stripArtifactPasscode(null)).toBe('');
  });

  it('works on absolute URLs', () => {
    expect(stripArtifactPasscode('https://a.example/artifacts/topic/t?artifactPasscode=p%20q')).toBe(
      'https://a.example/artifacts/topic/t',
    );
  });
});
