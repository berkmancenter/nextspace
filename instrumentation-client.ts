// This file configures the initialization of Sentry on the client.
// The added config here will be used whenever a users loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from '@sentry/nextjs';
import { SENTRY_DATA_COLLECTION, scrubSentryEvent } from './utils/tokenPrivacy';

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Console lines and clicked elements' labels can hold chat text and pseudonyms. Interaction timing spans are
  // sent without passing through beforeSendSpan, so they cannot be redacted.
  integrations: [
    Sentry.breadcrumbsIntegration({ console: false, dom: false }),
    Sentry.browserTracingIntegration({ enableInp: false }),
    Sentry.consoleLoggingIntegration({ levels: ['error'] }),
  ],

  beforeSend: scrubSentryEvent,
  beforeSendTransaction: scrubSentryEvent,
  beforeBreadcrumb: scrubSentryEvent,
  beforeSendLog: scrubSentryEvent,
  beforeSendSpan: scrubSentryEvent,

  // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
  tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 1),
  // Enable logs to be sent to Sentry
  enableLogs: true,

  dataCollection: SENTRY_DATA_COLLECTION,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
