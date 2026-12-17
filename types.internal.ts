import { components, operations } from './types';
import type { ReactNode } from 'react';
import type { Socket } from 'socket.io-client';

/**
 * Authentication type for user sessions
 * @property "guest" - Anonymous user with persistent pseudonym (not logged in)
 * @property "user" - Logged-in regular user
 * @property "admin" - Logged-in admin user with access to admin features
 */
export type AuthType = 'guest' | 'user' | 'admin';

export interface BaseComponentProps {
  className?: string; // Optional Tailwind styling
}

/**
 * Props for the Event and EventForm component
 * @property {string} [id] - The ID of the event to edit or "new" to create a new event.
 * @property {string} [token] - The access token for API authentication.
 * @property {boolean} [experiment] - Indicate if the event is an experiment.
 */
export type EventProps = {
  id?: string;
  token?: string;
  experiment?: boolean;
};

export interface EventUrl {
  url: string;
  label: string;
}

export interface EventUrls {
  moderator: EventUrl[];
  participant: EventUrl[];
  presentation: EventUrl[];
  zoom?: EventUrl;
}

export type Conversation = components['schemas']['Conversation'] & {
  type: components['schemas']['ConversationType'];
  eventUrls: EventUrls;
  platformTypes?: components['schemas']['PlatformConfig'][];
  /**
   * True until every field required to run this conversation as a scheduled event is
   * present and valid (llm_engine's conversation.service). Not yet in the generated
   * schema because the backend branch that adds it (cj/draft-status) hasn't merged —
   * remove this manual addition once types.ts is regenerated against a main that has it.
   */
  draft?: boolean;
};

/**
 * Error message type representing an error structure.
 * @property {boolean} error - Indicates if there is an error.
 * @property {Object} message - The error message details.
 * @property {number} message.code - The error code.
 * @property {string} message.message - The error message text.
 * @property {string} message.stack - The stack trace of the error.
 */
export type ErrorMessage = {
  error: boolean;
  message: {
    code: number;
    message: string;
    stack: string;
  };
};

// Define a fixed type for page names
// TODO: this is here just so the build succeeds; removed in PR #133
export type PageName = 'Conversation' | 'Survey';

export interface HeaderProps extends BaseComponentProps {
  variant?: 'transparent' | 'solid'; // Optional styling variants
  authType?: AuthType; // Optional authentication type
}

/**
 * Message type for pseudonymous messages used by specific agents.
 * Extends the base Message schema with additional properties.
 * @property {any} body - The body of the message. Null on a stub standing in for a hidden message.
 */
export type PseudonymousMessage = components['schemas']['Message'] & {
  body: any;
  /**
   * Set only on client-side placeholders for a message the server has not accepted:
   * 'waiting' while it is queued for delivery, 'failed' once the server refused it.
   * Never present on a message that came back from the API or the socket.
   */
  pending?: 'waiting' | 'failed';
  /**
   * Whether the author holds the admin role right now, not when they posted. Declared here as
   * well as in the generated schema because types.ts is regenerated from whichever backend is
   * running, so a build against a backend without this field would otherwise stop compiling.
   * Absent in any conversation that does not use real names.
   */
  ownerIsAdmin?: boolean;
  /**
   * True when a moderator has hidden this message. The server sets it only for admins, who still
   * see the message; everyone else never receives a hidden message, or gets a body-less stub when
   * the server's display policy is 'placeholder'. Declared here until types.ts is regenerated.
   */
  hidden?: boolean;
};

/** How a non-admin's feed treats a hidden message: drop it, or keep a body-less stub in its place. */
export type HiddenDisplay = 'omit' | 'placeholder';

/**
 * Websocket `message:hidden`. The server resolves hide-all and reply cascades to concrete ids,
 * and sends ids only, never bodies.
 */
export interface MessageHiddenEvent {
  messageIds: string[];
  hidden: boolean;
  display: HiddenDisplay;
}

/** Websocket `message:deleted`: messages the server removed for good, such as Unpacker posts deleted with the transcript. */
export interface MessageDeletedEvent {
  messageIds: string[];
}

/** A human in a conversation's room, as reported by presence events and the `conversation:join` ack. */
export interface Participant {
  id: string;
  name: string;
}

/** Websocket `participant:joined`. */
export type ParticipantJoinedEvent = Participant;

/** Websocket `participant:left`. */
export interface ParticipantLeftEvent {
  id: string;
}

/**
 * Websocket `message:hidden-notice`, sent only to the author of hidden messages. It travels on the
 * author's per-user room, which spans every conversation, so `conversationId` says which one it is about.
 */
export interface MessageHiddenNoticeEvent {
  conversationId: string;
  scope: 'message' | 'user';
  messageIds: string[];
}

/**
 * Why an admin removed a message. Optional on every hide request. Kept local until openapi.json
 * carries it and types.ts is regenerated.
 */
export type ModerationReason = 'pii' | 'harassment' | 'off-topic' | 'other';

/** What a hide or unhide request returns: the ids whose state actually changed (empty for a no-op). */
export interface HideResult {
  conversationId: string;
  messageIds: string[];
  hidden: boolean;
  /** Only on hide-all. */
  userId?: string;
}

/**
 * Message type for moderator metrics messages.
 * Extends the PseudonymousMessage with a specific body structure.
 * @property {Object} body - The body of the message containing metrics and timestamp.
 * @property {Array<{ comments: any[]; name: string; value: number }>} body.metrics - An array of metric objects.
 * @property {Object} body.timestamp - The timestamp object with start and end times.
 * @property {number} body.timestamp.start - The start time of the metrics.
 * @property {number} body.timestamp.end - The end time of the metrics.
 */
export type ModeratorMetricsMessage = PseudonymousMessage & {
  body: {
    metrics: {
      comments: any[];
      name: string;
      value: number;
    }[];
    timestamp: {
      start: number;
      end: number;
    };
  };
};

/**
 * Message type for moderator insights messages.
 * Extends the PseudonymousMessage with a specific body structure.
 * @property {Object} body - The body of the message containing insights and timestamp.
 * @property {Array<{ comments: Array<{ user: string; text: string }>; value: string }>} body.insights - An array of insight objects.
 * @property {Object} body.timestamp - The timestamp object with start and end times.
 * @property {number} body.timestamp.start - The start time of the insights.
 * @property {number} body.timestamp.end - The end time of the insights.
 */
export type ModeratorInsightsMessage = PseudonymousMessage & {
  body: {
    insights: {
      comments: {
        user: string;
        text: string;
      }[];
      value: string;
      source?: 'ai' | 'participant';
      recommendations?: string[];
    }[];
    timestamp: {
      start: number;
      end: number;
    };
  };
};

/**
 * A moderator-only synthesis of participant replies to a private prompt message (today, always a
 * pregame warm-up question; any future private poll-style question reuses this same shape).
 * `questionType` is whatever that original prompt's own body.type already is, so a new question
 * kind never needs a parallel naming scheme kept in sync with this one — only its label, if any,
 * needs frontend styling of its own.
 */
export type ModeratorQuestionResultsMessage = PseudonymousMessage & {
  body: {
    type: 'questionResults';
    questionResults: {
      questionType: string;
      question: string;
      format: 'text' | 'singleChoice';
      results: { label: string; count: number; examples?: string[] }[];
    };
    timestamp: {
      start: number;
      end: number;
    };
  };
};

export interface MessageProps {
  message: components['schemas']['Message'];
}

export interface ControlledInputConfig {
  prefix: string;
  icon: React.ReactNode;
  label: string;
}

/**
 * Feedback configuration for message feedback UI
 * @property {Set<string>} eligibleMessageIds - Set of message IDs that should display feedback UI
 * @property {Map<string, string>} messageRatings - Map of message IDs to their submitted ratings
 * @property {function} onPopulateFeedbackText - Callback to populate feedback text input
 * @property {function} onSendRating - Callback to send feedback rating
 */
export interface FeedbackConfig {
  eligibleMessageIds: Set<string>;
  messageRatings: Map<string, string>;
  onPopulateFeedbackText: (config: ControlledInputConfig) => void;
  onSendRating: (messageId: string, rating: string) => void;
}

/**
 * Media item structure for multimodal messages
 * @property {"image" | "audio" | "video"} type - The type of media
 * @property {string} data - Base64 encoded media data
 * @property {string} mimeType - MIME type of the media (e.g., "image/png", "audio/mp3")
 */
export interface MediaItem {
  type: 'image' | 'audio' | 'video';
  data: string;
  mimeType: string;
}

/**
 * Configuration for building a direct channel subscription for a specific agent.
 * @property {string} agentId - The agent's ID, used to construct the channel name.
 * @property {string} [preferenceKey] - If set, the channel is only included when
 *   the matching user preference is true. If omitted, the channel is always included.
 */
export interface AgentChannelConfig {
  agentId: string;
}

/**
 * A single "What's New" entry displayed in the Help panel.
 * @property {string} title - Short feature name or headline.
 * @property {string} body - One or two sentence description of the change.
 * @property {string} releasedAt - ISO date string (e.g. "2026-04-01"). Future-dated
 *   entries and malformed strings are silently excluded by getRecentEntries().
 */
export interface WhatsNewEntry {
  title: string;
  body: string;
  releasedAt: string;
}

/**
 * Payload carried on the `content` field of a message whose body type is
 * `memberIntro`. The bot posts one of these the first time a member appears in a
 * community room, and the room feed renders it as a MemberIntroCard instead of
 * an ordinary message bubble.
 * @property {string} name - The member's real name, as registered.
 * @property {string} bio - The bio the member supplied when they joined.
 * @property {string} [role] - Affiliation line, e.g. "Fellow, metaLAB".
 * @property {string} [joinedLabel] - Human-readable join recency, e.g. "joined this week".
 */
export interface MemberIntroContent {
  name: string;
  bio: string;
  role?: string;
  joinedLabel?: string;
}

/**
 * One entry from GET /v1/users/pseudonyms. A community room stamps messages with the
 * entry registered for that room rather than the account's active pseudonym, so both
 * flavors come back here and the caller picks.
 * @property {boolean} [isRealName] - True on the real-name entry created at registration.
 * @property {string[]} [conversations] - Conversation ids this entry is scoped to.
 */
export interface UserPseudonym {
  pseudonym: string;
  active?: boolean;
  isRealName?: boolean;
  conversations?: string[];
}

/**
 * A message a room member has sent that the server has not accepted yet, either
 * because the socket is down or because its POST is still in flight. The room
 * queues these and delivers them when the connection returns, so `id` is a
 * client-side handle with no server meaning.
 * @property {string} body - The text the member typed.
 * @property {'chat' | 'assistant'} tab - Which room feed the message belongs to.
 * @property {string} [parentMessageId] - Set when the message is a threaded reply.
 * @property {boolean} [failed] - True once the server refused it.
 */
export interface PendingRoomMessage {
  id: string;
  body: string;
  tab: 'chat' | 'assistant';
  parentMessageId?: string;
  /** Set once the server has refused this message, which stops further delivery attempts. */
  failed?: boolean;
  /** Why the server refused it, in words a member can act on. */
  failureReason?: string;
  /**
   * Set only when the refusal was that the room has no real name for the poster. Separate from
   * failureReason because the room acts on it, reopening the naming prompt, rather than just
   * showing it.
   */
  refusedForMissingName?: boolean;
}

/**
 * One row in the hallway: a community room the member belongs to, with just enough
 * of its latest activity to render a preview.
 * @property {string} preview - "Sender: message text", empty for a room with no messages.
 * @property {string | null} lastMessageAt - ISO timestamp of the newest message, null if there is none.
 * @property {boolean} hasUnread - Whether messages arrived since this device last opened the room.
 */
export interface HallwayRoom {
  id: string;
  name: string;
  preview: string;
  lastMessageAt: string | null;
  hasUnread: boolean;
}

/* Artifacts. The shapes come from the backend's OpenAPI spec through types.ts. The spec
   leaves most fields optional because one schema covers both a bare id and a populated
   document; the aliases below narrow to what the read routes actually return. */
type Schemas = components['schemas'];

export type ArtifactType = NonNullable<Schemas['Artifact']['type']>;

/**
 * `conversationId` names a session, not a person, and is safe to draw. `messageId` and
 * `pseudonym` re-identify a contributor of an event held under the Chatham House Rule and
 * must never be rendered to a passcode holder; gate anything built on them to organizers.
 */
export type GraphNodeProvenance = Schemas['GraphNodeProvenance'];
/* `foldedFrom` is ahead of the generated spec: the backend added it for concept folding (a
   low-connection concept consolidated into a related one once a series graph grows past its
   size cap) before this ran against a deployed spec that has caught up. Narrowed here the
   same way ArtifactVersion below narrows what the spec leaves optional, rather than by
   hand-editing the generated file, which the next `openapi-types:generate` would overwrite. */
export type GraphConcept = Schemas['GraphConcept'] & {
  /* Labels of concepts folded into this one because the series graph outgrew its size cap —
     distinct from an ordinary cross-session merge, which leaves no trace since the two labels
     really were the same idea. A folded concept was a genuinely distinct idea, consolidated
     for space, so its label is kept so a reader can still find it. */
  foldedFrom?: string[];
  /* One to three sentences describing the concept. Ahead of the generated spec like
     `foldedFrom`: the backend emits it for about half of a series graph's concepts, and it is
     absent on the rest. */
  gloss?: string;
  /* Every conversation the concept came up in, ordered and de-duplicated. Ahead of the generated
     spec like `foldedFrom`: unlike `provenance.conversationId`, which stays the first (origin)
     session, this survives merges and folds, so a recurring concept keeps all its sessions. */
  conversationIds?: string[];
  /* Opaque id that is safe to send to analytics: a keyed hash of `id`, which is itself derived from
     discussion text and must never be sent. Ahead of the generated spec like `foldedFrom` (backend
     llm_engine#396); absent when the server has no ANALYTICS_ID_SECRET. */
  analyticsId?: string;
};

/* One session of a series graph. Ahead of the generated spec like `foldedFrom`. */
export interface GraphSession {
  conversationId: string;
  /* 1-based, by event date ascending. */
  order: number;
  title?: string;
  /* ISO date. */
  date?: string;
  /* The event's own concept graph (a conversation-scoped artifact), readable with the series passcode.
     Absent when the event has no graph, or the series version predates the field. */
  artifactId?: string;
}
/* A concept folded into a surface concept to keep the sky at its size cap, kept as its own record so a
   reader can still open it. Optional and ahead of the generated spec like `foldedFrom`: v1-v6 graphs carry
   only the `foldedFrom` labels, and those stay plain text. `foldedInto` always names a surface concept
   (the tree is flat). `conversationIds` are sessions, safe to draw; `contributions` are ids of surface
   contributions. There is deliberately no `provenance`: nothing here may identify a speaker. */
export interface GraphFoldedConcept {
  id: string;
  label: string;
  foldedInto: string;
  gloss?: string;
  conversationIds?: string[];
  contributions?: string[];
  /* Folded by the deterministic fallback to fit the cap, not because the model judged it close. */
  forced?: boolean;
}
export type GraphContribution = Schemas['GraphContribution'];
/* `analyticsId` is ahead of the generated spec, same as on GraphConcept above. */
export type GraphOriginPrompt = Schemas['GraphOriginPrompt'] & { analyticsId?: string };

/* The backend defaults every array to [], so a payload never lacks one. `concepts` is
   narrowed to the extended GraphConcept above (foldedFrom), same reason as there. `sessions` and
   `foldedConcepts` are omitted too: once the generated spec carries a field, `Required` makes it
   mandatory, and an intersection with an optional redefinition can't loosen that back - it has to
   be Omit'd out of the Required<> side first. */
export type ConceptGraphPayload = Omit<
  Required<Schemas['ConceptGraphPayload']>,
  'concepts' | 'sessions' | 'foldedConcepts'
> & {
  concepts: GraphConcept[];
  /* Series graphs only, and ahead of the generated spec like `foldedFrom`: the sessions in event
     order, so numbering follows the calendar rather than which node happened to appear first. */
  sessions?: GraphSession[];
  /* Every concept folded into a surface concept (see GraphFoldedConcept). Absent on v1-v6 graphs. */
  foldedConcepts?: GraphFoldedConcept[];
};

/* The spec types a document payload as an open object; this is the shape it holds. */
export interface DocumentPayload {
  body: string;
}

export type ArtifactPayload = Schemas['ArtifactVersion']['payload'];
/* Serialized documents always carry their id, whatever the spec marks optional. */
export type ArtifactVersion = Schemas['ArtifactVersion'] & { id: string };

/* Read routes return topic and conversation as ids, populate currentVersion, and always
   carry id, type and currentVersionNumber.
   generationStatus/generationError track a background generation run (see
   POST /v1/artifacts/generate below). They are hand-added here because types.ts (generated
   via `npm run openapi-types:generate:local` against a running backend) is stale relative
   to the backend's already-updated OpenAPI spec — this patch mirrors what a real regen
   would produce. Regenerate types.ts for real next time a local backend is available, so
   the two don't drift further. An artifact with generationStatus unset predates the field
   and should be treated the same as 'ready'. */
export type Artifact = Omit<
  Schemas['Artifact'],
  'id' | 'type' | 'topic' | 'conversation' | 'currentVersion' | 'currentVersionNumber'
> & {
  id: string;
  type: ArtifactType;
  topic: string;
  conversation?: string;
  currentVersion?: ArtifactVersion;
  currentVersionNumber: number;
  generationStatus?: 'ready' | 'pending' | 'failed';
  generationError?: string;
};

/* The paginate plugin fills every field, whatever the spec marks optional. */
type VersionPageResponse = Required<operations['listArtifactVersions']['responses'][200]['content']['application/json']>;
export type ArtifactVersionPage = Omit<VersionPageResponse, 'results'> & { results: ArtifactVersion[] };

/**
 * The `artifact:version` socket event, sent to the conversation room whenever a version is
 * appended. It names the version and its container and carries no content: the room is
 * joined without any passcode, so the content has to come from the REST route that checks
 * one. A received event does not say which room delivered it, so the container is what a
 * client filters on. `conversationId` is present only when `scope` is "conversation".
 */
export interface ArtifactVersionEvent {
  artifactId: string;
  versionNumber: number;
  scope: 'topic' | 'conversation';
  topicId: string;
  conversationId?: string;
}

/**
 * The `artifact:generationFailed` socket event, sent to the conversation room when a
 * background generation run errors, or finds nothing worth writing (too little of the
 * record to map, or nothing survives the Chatham House checks). Carries no container fields
 * — unlike ArtifactVersionEvent, a client filters by looking `artifactId` up among the
 * artifacts it already knows about, refetching on a match.
 */
export interface ArtifactGenerationFailedEvent {
  artifactId: string;
  reason: string;
}

/**
 * Which container's artifacts to read. Exactly one of the two is set — the API rejects
 * both and neither.
 */
export type ArtifactContainer = { conversationId: string; topicId?: never } | { topicId: string; conversationId?: never };

/**
 * What POST /v1/artifacts/generate answers with. Generation runs in a background job, not
 * inline in this request: this only confirms the run was claimed (or was already in
 * flight) and enqueued. `artifact.generationStatus` is 'pending' on a fresh claim. The
 * actual outcome — a new version, or a failure/skip — shows up later, via
 * GET /v1/artifacts/:artifactId or the artifact:version / artifact:generationFailed socket
 * events.
 */
export type ConceptGraphGenerationResult = {
  generated: true;
  artifact: Artifact;
  status: 'ready' | 'pending' | 'failed';
};

/**
 * What the room learns from trying to claim a real name. `taken` is separate from a plain
 * failure because it is the caller's to fix: another person in that room holds the name.
 */
export interface SaveRealNameResult {
  ok: boolean;
  taken?: boolean;
}

/**
 * One rule a new password must meet, shown to the person before they type.
 * @property {string} id - Stable key for the rule.
 * @property {string} label - Text shown in the rule list.
 * @property {(password: string) => boolean} isMet - Whether the password satisfies the rule.
 */
export interface PasswordRule {
  id: string;
  label: string;
  isMet: (password: string) => boolean;
}

/**
 * A one-time token read from the page's query string.
 * `loading` means the router has not parsed the query string yet.
 */
export type QueryTokenState = { status: 'loading' } | { status: 'missing' } | { status: 'present'; token: string };

/**
 * Outcome of submitting a new password with a reset token.
 * `invalid-token` covers a token that is expired, already used, or never existed.
 * `rejected` carries the backend's reason, such as a password that breaks a rule.
 */
export type ResetPasswordResult =
  | { status: 'success' }
  | { status: 'invalid-token' }
  | { status: 'rejected'; message: string }
  | { status: 'error' };

/**
 * What `GET /auth/invite` returns for a live invite link. The backend never sends the invited email address.
 * `hasAccount` is true when that address already has an account with a password, so the page asks for it.
 */
export interface InviteDetails {
  nonce: string;
  member: { name: string; hasAccount: boolean };
  conversation: { id: string; name: string };
}

/**
 * Outcome of checking an invite link on page load.
 * `dead` covers an expired, used, replaced, or unknown link. `incomplete` means the backend could not read a token.
 */
export type GetInviteResult =
  | { status: 'valid'; invite: InviteDetails }
  | { status: 'dead' }
  | { status: 'incomplete' }
  | { status: 'error' };

/** What `POST /auth/invite/consume` returns: the same `user` and `tokens` as `/auth/login`, plus the invite's room. */
export interface InviteSession {
  user: { id: string; pseudonyms: { pseudonym: string; active: boolean }[] };
  tokens: {
    access: { token: string; expires: string };
    refresh: { token: string; expires: string };
  };
  conversationId: string;
}

/**
 * Outcome of submitting a password with an invite link.
 * `stale-nonce` means the one-time value from the page load expired or was replaced; fetching a new one and resubmitting
 * is safe. `name-taken` means another member of the room is listed under the same real name.
 */
export type ConsumeInviteResult =
  | { status: 'success'; session: InviteSession }
  | { status: 'wrong-password' }
  | { status: 'stale-nonce' }
  | { status: 'name-taken' }
  | { status: 'dead' }
  | { status: 'error' };

/** The resend endpoint answers the same way whether or not it sent anything, so success only means it was received. */
export type ResendInviteResult = { status: 'accepted' } | { status: 'error' };

/** What `GET /organizer-confirmation` returns: the event being confirmed and a one-time nonce. */
export interface OrganizerConfirmationDetails {
  nonce: string;
  conversation: { id: string; name: string; scheduledTime?: string };
}

/**
 * Outcome of checking an organizer-confirmation link on page load.
 * `dead` covers an expired, already-confirmed, or unknown link. `incomplete` means the backend could not read a token.
 */
export type GetOrganizerConfirmationResult =
  | { status: 'valid'; confirmation: OrganizerConfirmationDetails }
  | { status: 'dead' }
  | { status: 'incomplete' }
  | { status: 'error' };

/** What `POST /organizer-confirmation/confirm` returns. `draft` true means some other required field is still missing. */
export interface OrganizerConfirmed {
  conversationId: string;
  draft: boolean;
}

/**
 * Outcome of confirming the organizer.
 * `stale-nonce` means the one-time value from the page load expired or was replaced; fetching a new one and
 * resubmitting is safe. `dead` means the link was already confirmed or expired in the meantime.
 */
export type ConfirmOrganizerResult =
  | { status: 'success'; result: OrganizerConfirmed }
  | { status: 'stale-nonce' }
  | { status: 'dead' }
  | { status: 'error' };

/** Outcome of asking for a password reset email. `sent` does not mean an account uses the address. */
export type RequestPasswordResetResult = { status: 'sent' } | { status: 'invalid-email' } | { status: 'error' };

/**
 * Props for the PasswordForm component
 * @property {string} heading - Page heading shown above the form.
 * @property {ReactNode} [intro] - Optional text under the heading.
 * @property {string} submitLabel - Text on the submit button.
 * @property {(password: string) => Promise<string | void>} onSubmit - Called with a password that meets the rules.
 *   Resolve with a message to show it as an error on the field and re-enable the form. Resolve with nothing when the
 *   caller has handled the result itself (for example by navigating away); the submit button then stays disabled.
 * @property {'new' | 'current'} [purpose] - `new` (the default) chooses a password and enforces the rules. `current`
 *   asks for an existing account's password and leaves checking it to the server.
 */
export interface PasswordFormProps {
  heading: string;
  intro?: ReactNode;
  submitLabel: string;
  onSubmit: (password: string) => Promise<string | void>;
  purpose?: 'new' | 'current';
}

export type UnpackSelection = components['schemas']['UnpackSelection'];
export type UnpackPreview = components['schemas']['UnpackPreview'];
export type UnpackPreviewExplanation = UnpackPreview['explanation'];
export type UnpackErrorReason = NonNullable<components['schemas']['UnpackError']['reason']>;
export type UnpackExplanation = components['schemas']['UnpackExplanation'];
export type UnpackVisualMessage = components['schemas']['UnpackVisualMessage'];
export type UnpackAskCount = components['schemas']['UnpackAskCount'];
/** Websocket `error`, sent when the server refuses a socket request. */
export interface SocketErrorPayload {
  /** Why it was refused, such as "jwt must be provided", or the request name for a failed `message:create`. */
  error: string;
  message?: string;
  statusCode?: number;
  request?: unknown;
}

/** Websocket `unpack:count`: how many people have now sent an ask about one transcript chunk. */
export type UnpackCountEvent = components['schemas']['UnpackCountEvent'];
export type AskedPassage = components['schemas']['UnpackAskedPassage'];
export type AskedPassagesResponse = components['schemas']['UnpackAskedPassages'];
export type UnpackGroupPostEvent = components['schemas']['UnpackGroupPostEvent'];
export type AskedPassagesStatus = 'loading' | 'failed' | 'ready';
/** The latest `unpack:groupPost` status for each chunk, by chunk ID. */
export type GroupChatUpdates = Record<string, UnpackGroupPostEvent['status']>;

export interface UseAskedPassagesParams {
  /** Must already be in the moderator channel's room, where `unpack:groupPost` arrives. */
  socket: Socket | null;
  conversationId: string;
  moderatorPasscode: string;
  /** Whether the event's Unpacker is on. Nothing loads while it is off. */
  enabled: boolean;
  transcript: TranscriptFeed;
  /** From useSessionJoin. A new value loads the list again to fill the gap the socket missed. */
  lastReconnectTime?: number | null;
}

export interface AskedPassagesProps {
  conversationId: string;
  status: AskedPassagesStatus;
  /** Most asked first. */
  passages: AskedPassage[];
  onRetry: () => void;
  /** Decides whether the drawer starts open, until the moderator opens or closes it in this tab. */
  eventEnded: boolean;
  selectedChunkId: string | null;
  onSelect: (passage: AskedPassage) => void;
}

/** The text of one transcript chunk as shown on the page, which is also what the server's offsets point into. */
export interface TranscriptChunkText {
  id: string;
  text: string;
  createdAt?: string;
}

export interface WidenedPassage {
  range: UnpackSelection;
  quote: string;
}

export type UnpackRefusal = { error: true; status?: number; reason?: UnpackErrorReason; message?: string };

/** What SendData resolves to for an unpack request: the body, a refusal, or undefined when the request failed. */
export type UnpackResponse = UnpackRefusal | Record<string, unknown> | undefined;

export interface UnpackErrorCopy {
  message: string;
  /** Asking again for the same passage can work. */
  canRetry: boolean;
  /** Sending this passage to Private Chat, or sharing its card to Group Chat, can still work. */
  canSend: boolean;
}

export type UnpackPreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'ready';
      explanation: UnpackPreviewExplanation;
      askCounts: UnpackAskCount[];
      sentToPrivateChat?: UnpackPreview['sentToPrivateChat'];
    }
  | { status: 'error'; reason?: UnpackErrorReason };

/** pending means bot posts the card once the explanation is written. */
export type UnpackSendOutcome = { ok: true; status: 'sent' | 'pending' } | { ok: false; reason?: UnpackErrorReason };

type UnpackShareResult = components['schemas']['UnpackShareResult'];

/** messageId is the Group Chat post to link to: the new one, or the one that already explains the passage. */
export type UnpackShareOutcome =
  | { ok: true; status: UnpackShareResult['status']; messageId: string; text?: string }
  | { ok: false; reason?: UnpackErrorReason; message?: string };

export type UnpackShareState = { phase: 'idle' } | { phase: 'sharing' } | { phase: 'done'; outcome: UnpackShareOutcome };

/** Where a browser selection starts and ends, for telling whether a press changed it. */
export type SelectionEnds = Pick<Selection, 'anchorNode' | 'anchorOffset' | 'focusNode' | 'focusOffset'>;

export interface TranscriptSelection {
  selection: UnpackSelection;
  /** The highlighted text, without the timestamps between chunks. */
  text: string;
  /** A copy of the browser's range. */
  range: Range;
}

/** sent: Private Chat took the transcript's place on screen. timedOut: the "sent" confirmation closed by itself. */
export type UnpackCloseReason = 'escape' | 'closeButton' | 'sent' | 'timedOut' | 'viewedInPrivateChat';

/** Where the "sent" confirmation shows: in the panel when Private Chat is beside the transcript, otherwise in Private Chat. */
export type UnpackConfirmPlace = 'panel' | 'privateChat';

/** A passage whose full description was sent to Private Chat. saidAt is when its first chunk was said. */
export interface UnpackSent {
  status: 'sent' | 'pending';
  saidAt?: string;
}

/** The passage the Unpacker panel is about. */
export interface UnpackPick {
  selection: UnpackSelection;
  /** The chunks picked by tapping on a phone, in spoken order. Unset for a highlight. */
  tappedIds?: string[];
  /** Set for a tap or Enter, which pick whole chunks and leave no browser highlight to show what was picked. */
  wholeChunks?: boolean;
  /** Off for a keyboard highlight, which may still be growing when the panel opens. */
  focusPanel: boolean;
}

export type UnpackSendState = { phase: 'idle' } | { phase: 'sending' } | { phase: 'done'; outcome: UnpackSendOutcome };

/** The bot's answer to a catch-up, kept while the participant is off Private Chat and hasn't seen it. */
export interface CatchUpNotice {
  id: string;
  /** The refusal's text, or null for a summary. */
  refusal: string | null;
  earlierSpeech: boolean;
}

/** What a message box needs to show Catch me up beside it. */
export interface CatchUpControl {
  onCatchUp: () => void;
  /** A catch-up is on its way to Private Chat, or its answer is waiting there unseen. */
  sent: boolean;
  /** The assistant is answering something else, so a new catch-up has to wait. */
  waiting?: boolean;
  /** Pressing the button while `sent` calls this, for a chat other than Private Chat. Without it the button is inert. */
  onViewSent?: () => void;
}

/**
 * What the live transcript feed tells its listeners, each just before the chunk list changes (or fails to), so a
 * view can measure its scroll position against the old list.
 */
export type TranscriptFeedEvent =
  | { type: 'historyLoading' }
  /** firstLoad is false for a reload after a reconnect. */
  | { type: 'historyLoaded'; chunks: PseudonymousMessage[]; firstLoad: boolean }
  /** refusal is the server's message when it refused the request, or null when the request failed. */
  | { type: 'historyFailed'; refusal: string | null; firstLoad: boolean }
  | { type: 'liveChunk' };

/** One page's copy of the live transcript, from useTranscriptChunks. */
export interface TranscriptFeed {
  /** Oldest first. Empty until the history loads. */
  chunks: PseudonymousMessage[];
  /** Turns true after the first successful load, so an empty list then means there is no transcript yet. */
  historyLoaded: boolean;
  transcriptActive: boolean;
  /** The latest live count of people who sent an ask about each chunk, by chunk ID. Only chunks asked about since the page loaded. */
  askCounts: Record<string, number>;
  /** Returns a function that removes the listener. */
  listen: (listener: (event: TranscriptFeedEvent) => void) => () => void;
}

/** Transcript chunks, oldest first, and where a passage starts and ends inside them. Without a range, every chunk is whole. */
export interface TranscriptPassageRef {
  chunkIds: string[];
  range?: UnpackSelection;
}

/** Asks the transcript to scroll to a passage and highlight it. A new requestId repeats the same request. */
export interface TranscriptFocus extends TranscriptPassageRef {
  requestId: number;
}

/** A passage this participant sent to their Private Chat, and the card it became. */
export interface UnpackedPassage extends TranscriptPassageRef {
  messageId: string;
}

/** Character positions in one chunk's text, end exclusive. */
export interface TextSpan {
  start: number;
  end: number;
}

export interface ChunkTextPiece {
  text: string;
  highlighted: boolean;
  underlined: boolean;
}
