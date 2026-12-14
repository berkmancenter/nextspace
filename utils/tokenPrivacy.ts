/** Pages whose URL carries a one-time token in the `token` query parameter. */
const TOKEN_PAGES = ['/reset-password', '/invite', '/confirm-organizer'];

const REDACTED = 'REDACTED';

/** Field names whose values are always redacted, matched anywhere in the name (`accessToken`, `cookies`). */
const SENSITIVE_FIELD = /token|password|passcode|secret|email|pseudonym|username|authorization|cookie/i;

// A URL can sit encoded inside another URL's query (`/api/request?apiEndpoint=a%3Ftoken%3D...`), so the encoded
// forms of `?`, `&`, `#`, `=` and `,` count as separators too.
const PARAM_START = '(?:^|[?&#]|%3F|%26|%23)';
const PARAM_EQUALS = '(?:=|%3D)';
const PARAM_VALUE = `(?:(?!%26|%23)[^&#\\s"'])*`;
const SECRET_PARAM_PATTERN = new RegExp(`(${PARAM_START}(?:token|artifactPasscode)${PARAM_EQUALS})${PARAM_VALUE}`, 'gi');
/** `channel=<name>,<passcode>`: the name is kept so a report still says which channel was involved. */
const CHANNEL_PASSCODE_PATTERN = new RegExp(
  `(${PARAM_START}channel${PARAM_EQUALS}(?:(?!%2C|%26|%23)[^,&#\\s"'])*(?:,|%2C))${PARAM_VALUE}`,
  'gi',
);
const JWT_PATTERN = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;
/** A log message is its arguments joined as text, so an object passed to `console.error` arrives as JSON text. */
const JSON_FIELD_PATTERN = new RegExp(
  `("[^"]*(?:${SENSITIVE_FIELD.source})[^"]*"\\s*:\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|[^,}\\]\\s]+)`,
  'gi',
);

const PASSCODE_PARAM_PATTERN = /([?&])artifactPasscode=[^&#]*(&?)/g;

/**
 * Removes the `artifactPasscode` query parameter (the shareable-link read secret) from a relative or absolute URL
 * and keeps every other parameter and the hash. Used for anything sent to analytics.
 */
export const stripArtifactPasscode = (url: string | null | undefined): string =>
  (url ?? '')
    .replace(PASSCODE_PARAM_PATTERN, (_match, lead: string, trail: string) =>
      lead === '?' && trail ? '?' : trail ? lead : '',
    )
    .replace(/[?&]$/, '');

export const isTokenPage = (pathname: string): boolean => TOKEN_PAGES.includes(pathname);

/** Redacts one-time tokens, passcodes, JWTs, and sensitive fields written as JSON from a piece of text. */
export const scrubSensitiveText = (text: string): string =>
  text
    .replace(SECRET_PARAM_PATTERN, `$1${REDACTED}`)
    .replace(CHANNEL_PASSCODE_PATTERN, `$1${REDACTED}`)
    .replace(JWT_PATTERN, REDACTED)
    .replace(JSON_FIELD_PATTERN, `$1"${REDACTED}"`);

/** Sentry reads an empty or partial `dataCollection` object as "collect everything", so every category is listed. */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  queryParams: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [],
  genAI: { inputs: false, outputs: false },
};

/** Sentry keeps live SDK objects here that link back to each other; it is never sent, so it is skipped. */
const SKIPPED_KEYS = ['sdkProcessingMetadata'];

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** A parsed `channel` query value is `<name>,<passcode>`. */
const scrubChannelValue = (value: string): string => value.replace(/^([^,]*,)[\s\S]+$/, `$1${REDACTED}`);

const scrubValue = (value: unknown, key: string | undefined, scrubbed: WeakMap<object, unknown>): unknown => {
  if (key !== undefined && SENSITIVE_FIELD.test(key) && value != null && typeof value !== 'boolean') return REDACTED;
  if (typeof value === 'string') return scrubSensitiveText(key === 'channel' ? scrubChannelValue(value) : value);
  if (!Array.isArray(value) && !isPlainObject(value)) return value;
  if (scrubbed.has(value)) return scrubbed.get(value);

  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    scrubbed.set(value, copy);
    value.forEach((item) => copy.push(scrubValue(item, key, scrubbed)));
    return copy;
  }
  const copy: Record<string, unknown> = {};
  scrubbed.set(value, copy);
  for (const [childKey, child] of Object.entries(value)) {
    copy[childKey] = SKIPPED_KEYS.includes(childKey) ? child : scrubValue(child, childKey, scrubbed);
  }
  return copy;
};

/**
 * Redacts tokens, passcodes, and personal fields from every string in a Sentry event, log, span, or breadcrumb before
 * it is sent. Only plain objects and arrays are walked, so class instances such as Sentry scopes pass through
 * unchanged. Array items are checked against the field name of their array.
 */
export const scrubSentryEvent = <T>(event: T): T => scrubValue(event, undefined, new WeakMap()) as T;

/**
 * Like `scrubSentryEvent`, and also drops the request body. Sentry's API route wrapper copies `req.body` onto every
 * event and `dataCollection.httpBodies` does not stop it; `/api/session` bodies hold access and refresh tokens.
 */
export const scrubServerSentryEvent = <T>(event: T): T => {
  const scrubbed = scrubSentryEvent(event) as { request?: { data?: unknown } };
  delete scrubbed.request?.data;
  return scrubbed as T;
};
