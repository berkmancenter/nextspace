// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from '@sentry/nextjs';
import { SENTRY_DATA_COLLECTION, scrubSentryEvent, scrubServerSentryEvent } from './utils/tokenPrivacy';

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Replaces the Next.js default Http integration, so its disableIncomingRequestSpans setting is repeated here.
  integrations: [Sentry.httpIntegration({ disableIncomingRequestSpans: true, maxIncomingRequestBodySize: 'none' })],

  // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
  tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 1),

  // Enable logs to be sent to Sentry
  enableLogs: true,

  beforeSend: scrubServerSentryEvent,
  beforeSendTransaction: scrubServerSentryEvent,
  beforeSendLog: scrubSentryEvent,
  beforeSendSpan: scrubSentryEvent,
  beforeBreadcrumb: scrubSentryEvent,

  dataCollection: SENTRY_DATA_COLLECTION,
});
