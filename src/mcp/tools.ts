import { Effect, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";

import { Inbox, Username } from "#/models/inbox";
import { Mail, MailPage, MailSummary } from "#/models/mail";
import { ThreadCursor, ThreadPage, threadCursor } from "#/models/thread";
import { AttachmentStorage } from "#/services/attachment-storage";
import { InboxAlreadyExists, InboxNotFound, InboxStorage } from "#/services/inbox-storage";
import { MailDomain } from "#/services/mail-domain";
import {
  AttachmentNotFound,
  MessageNotFound,
  MessageStorage,
  ThreadNotFound,
} from "#/services/message-storage";

export const InboxCreate = Tool.make("inbox_create", {
  description: "Create an inbox that receives mail at username@ the deployment's mail domain.",
  parameters: Schema.Struct({
    username: Username,
    name: Schema.String,
  }),
  success: Inbox,
  failure: InboxAlreadyExists,
});

export const InboxList = Tool.make("inbox_list", {
  description: "List every inbox in this deployment.",
  success: Schema.Array(Inbox),
});

export const ThreadList = Tool.make("thread_list", {
  description:
    "List one inbox's threads, latest activity first: each with its subject, the snippet of its newest message, and its message and unread counts.",
  parameters: Schema.Struct({
    inboxId: Schema.String,
    limit: Schema.optional(Schema.Int),
    cursor: Schema.optional(ThreadCursor),
    unreadOnly: Schema.optional(Schema.Boolean),
  }),
  success: ThreadPage,
  failure: InboxNotFound,
});

export const MessageList = Tool.make("message_list", {
  description:
    "List the messages received by one inbox, newest first, each with its attachments' names, types and sizes.",
  parameters: Schema.Struct({
    inboxId: Schema.String,
    limit: Schema.optional(Schema.Int),
    cursor: Schema.optional(Schema.String),
    unreadOnly: Schema.optional(Schema.Boolean),
    threadId: Schema.optional(Schema.String).annotate({
      description: "Only this thread's messages, as thread_list names it.",
    }),
  }),
  success: MailPage,
  failure: Schema.Union([InboxNotFound, ThreadNotFound]),
});

export const MessageGet = Tool.make("message_get", {
  description:
    "Read one message, including its parsed text and HTML bodies and its attachments' metadata.",
  parameters: Schema.Struct({
    inboxId: Schema.String,
    messageId: Schema.String,
  }),
  success: Mail,
  failure: Schema.Union([InboxNotFound, MessageNotFound]),
});

export const MessageSetRead = Tool.make("message_set_read", {
  description: "Mark a message read, or unread with read: false.",
  parameters: Schema.Struct({
    inboxId: Schema.String,
    messageId: Schema.String,
    read: Schema.Boolean,
  }),
  success: MailSummary,
  failure: Schema.Union([InboxNotFound, MessageNotFound]),
});

/** How long a download URL lives when the agent does not say. */
const defaultExpiresIn = 900;
/** The longest R2 and S3 presigned URLs live: 7 days. */
const maxExpiresIn = 604_800;

export const AttachmentDownloadUrl = Tool.make("attachment_download_url", {
  description: "Mint a short-lived presigned URL to download one attachment.",
  parameters: Schema.Struct({
    inboxId: Schema.String,
    messageId: Schema.String,
    attachmentId: Schema.String,
    expiresIn: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxExpiresIn })).annotate({
        description: `Seconds the URL stays valid: ${defaultExpiresIn} when omitted, at most ${maxExpiresIn}.`,
      }),
    ),
  }),
  success: Schema.Struct({ url: Schema.String }),
  failure: Schema.Union([InboxNotFound, AttachmentNotFound]),
});

export const TothToolkit = Toolkit.make(
  InboxCreate,
  InboxList,
  ThreadList,
  MessageList,
  MessageGet,
  MessageSetRead,
  AttachmentDownloadUrl,
);

/** Messages or threads per page: 20 unless asked, never fewer than 1 or more than 100. */
const pageSize = (limit: number | undefined) =>
  limit === undefined ? 20 : Math.min(Math.max(limit, 1), 100);

export const TothHandlers = Effect.gen(function* () {
  const inboxes = yield* InboxStorage;
  const messages = yield* MessageStorage;
  const files = yield* AttachmentStorage;
  const { domain } = yield* MailDomain;

  /** Runs `use` once `inboxId` is known to name an inbox, so no other id reaches message storage. */
  const inInbox = <A, E>(inboxId: string, use: () => Effect.Effect<A, E>) =>
    inboxes.get(inboxId).pipe(Effect.andThen(use));

  return TothToolkit.of({
    inbox_create: (input) => {
      const inbox = new Inbox({ ...input, domain, id: crypto.randomUUID(), createdAt: new Date() });
      return inboxes.create(inbox).pipe(Effect.as(inbox));
    },
    inbox_list: () => inboxes.list(),
    thread_list: ({ inboxId, limit, cursor, unreadOnly }) =>
      inInbox(inboxId, () =>
        messages.listThreads(inboxId, {
          limit: pageSize(limit),
          after: cursor,
          unreadOnly: unreadOnly === true,
        }),
      ).pipe(
        Effect.map(
          ({ threads, next }) =>
            new ThreadPage({ threads, nextCursor: next === null ? null : threadCursor(next) }),
        ),
      ),
    message_list: ({ inboxId, limit, cursor, unreadOnly, threadId }) =>
      inInbox(inboxId, () =>
        messages.list(inboxId, {
          limit: pageSize(limit),
          cursor,
          unreadOnly: unreadOnly === true,
          threadId,
        }),
      ),
    message_get: ({ inboxId, messageId }) =>
      inInbox(inboxId, () => messages.get(inboxId, messageId)),
    message_set_read: ({ inboxId, messageId, read }) =>
      inInbox(inboxId, () => messages.setRead(inboxId, messageId, read)),
    attachment_download_url: ({ inboxId, messageId, attachmentId, expiresIn }) =>
      inInbox(inboxId, () => messages.getAttachment(inboxId, messageId, attachmentId)).pipe(
        Effect.flatMap((attachment) =>
          files.downloadUrl(attachment, expiresIn ?? defaultExpiresIn),
        ),
        Effect.map((url) => ({ url })),
      ),
  });
});
