import { Effect, Schema, SchemaTransformation } from "effect";
import { Tool, Toolkit } from "effect/ai";

import { Inbox, Username } from "#/models/inbox";
import { Mail, MailPage, MailSummary } from "#/models/mail";
import { ThreadCursor, ThreadPage } from "#/models/thread";
import { MailNotStored, NoReplyAddress } from "#/outbound/outbox";
import { InboxAlreadyExists, InboxNotFound } from "#/services/inbox-storage";
import { MailSendFailed } from "#/services/mail-sender";
import { AttachmentNotFound, MessageNotFound, ThreadNotFound } from "#/services/message-storage";

const defaultPageSize = 20;
const maxPageSize = 100;

const PageSize = Schema.Int.annotate({
  description: `Items per page: ${defaultPageSize} when omitted. A number outside 1 to ${maxPageSize} counts as the nearer bound.`,
}).pipe(
  Schema.decodeTo(
    Schema.Int,
    SchemaTransformation.transform({
      decode: (limit) => Math.min(Math.max(limit, 1), maxPageSize),
      encode: (limit) => limit,
    }),
  ),
  Schema.withDecodingDefaultKey(Effect.succeed(defaultPageSize)),
);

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
    limit: PageSize,
    cursor: Schema.optional(ThreadCursor),
    unreadOnly: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  }),
  success: ThreadPage,
  failure: InboxNotFound,
});

export const MessageList = Tool.make("message_list", {
  description:
    "List one inbox's messages, received and sent, newest first, each with its attachments' names, types and sizes.",
  parameters: Schema.Struct({
    inboxId: Schema.String,
    limit: PageSize,
    cursor: Schema.optional(Schema.String),
    unreadOnly: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    threadId: Schema.optional(Schema.String).annotate({
      description: "Only this thread's messages, as thread_list names it.",
    }),
  }),
  success: MailPage,
  failure: Schema.Union([InboxNotFound, ThreadNotFound]),
});

export const MessageGet = Tool.make("message_get", {
  description:
    "Read one message, including its parsed text and HTML bodies and its attachments' metadata. A received message with only an HTML body gets the text of its HTML as its text body.",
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

const EmailAddress = Schema.String.check(
  Schema.isPattern(/^[^\s@<>]+@[^\s@<>]+$/u, {
    message: "Expected an email address, like name@example.com",
  }),
);

const Recipients = Schema.Array(EmailAddress).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed([])),
);

const Body = Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));

const hasBody = Schema.makeFilter<{ readonly text: string | null; readonly html: string | null }>(
  (message) => message.text !== null || message.html !== null || "Expected text, html or both",
);

const sentNotStored =
  "MailNotStored means it was sent but is not in the inbox: do not send it again.";

export const MessageSend = Tool.make("message_send", {
  description: `Send a new message from an inbox, starting a thread there. It goes from the inbox's username on the sending domain, and replies come back to the inbox, in that thread. Give text, html or both. ${sentNotStored}`,
  parameters: Schema.Struct({
    inboxId: Schema.String,
    to: Schema.NonEmptyArray(EmailAddress),
    cc: Recipients,
    bcc: Recipients,
    subject: Schema.String,
    text: Body,
    html: Body,
  }).check(hasBody),
  success: Mail,
  failure: Schema.Union([InboxNotFound, MailSendFailed, MailNotStored]),
});

export const MessageReply = Tool.make("message_reply", {
  description: `Reply to one of an inbox's messages, in its thread: to its Reply-To addresses, else its sender, or, for a message the inbox sent, to its recipients again. The subject is the message's, with Re:. Give text, html or both. ${sentNotStored}`,
  parameters: Schema.Struct({
    inboxId: Schema.String,
    messageId: Schema.String,
    cc: Recipients,
    bcc: Recipients,
    text: Body,
    html: Body,
  }).check(hasBody),
  success: Mail,
  failure: Schema.Union([
    InboxNotFound,
    MessageNotFound,
    NoReplyAddress,
    MailSendFailed,
    MailNotStored,
  ]),
});

const defaultExpiresIn = 900;
/** The longest an R2 presigned URL lives: 7 days. */
const maxExpiresIn = 604_800;

export const AttachmentDownloadUrl = Tool.make("attachment_download_url", {
  description: "Mint a short-lived presigned URL to download one attachment.",
  parameters: Schema.Struct({
    inboxId: Schema.String,
    messageId: Schema.String,
    attachmentId: Schema.String,
    expiresIn: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxExpiresIn }))
      .annotate({
        description: `Seconds the URL stays valid: ${defaultExpiresIn} when omitted, at most ${maxExpiresIn}.`,
      })
      .pipe(Schema.withDecodingDefaultKey(Effect.succeed(defaultExpiresIn))),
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
  MessageSend,
  MessageReply,
  AttachmentDownloadUrl,
);
