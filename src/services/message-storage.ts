import type { Effect } from "effect";
import { Context, Schema } from "effect";

import type { StoredAttachment } from "#/models/attachment";
import type { Inbox } from "#/models/inbox";
import type { Mail, MailPage, MailSummary } from "#/models/mail";
import type { ThreadPosition, ThreadSummary } from "#/models/thread";

export class MessageNotFound extends Schema.TaggedError<MessageNotFound>()("MessageNotFound", {
  inboxId: Schema.String,
  messageId: Schema.String,
}) {}

/** No message of the inbox is in the thread: it never existed, or was merged into another. */
export class ThreadNotFound extends Schema.TaggedError<ThreadNotFound>()("ThreadNotFound", {
  inboxId: Schema.String,
  threadId: Schema.String,
}) {}

export class AttachmentNotFound extends Schema.TaggedError<AttachmentNotFound>()(
  "AttachmentNotFound",
  {
    messageId: Schema.String,
    attachmentId: Schema.String,
  },
) {}

/** One page of an inbox, newest first. */
export interface PageQuery {
  /** At least 1. */
  readonly limit: number;
  /** The id of the last message of the previous page. */
  readonly cursor: string | undefined;
  readonly unreadOnly: boolean;
  readonly threadId: string | undefined;
}

/** One page of an inbox's threads, latest activity first. */
export interface ThreadPageQuery {
  /** At least 1. */
  readonly limit: number;
  /** Where the previous page ended. */
  readonly after: ThreadPosition | undefined;
  readonly unreadOnly: boolean;
}

/**
 * Each inbox's messages, with their attachments' metadata, in threads. Every
 * method takes the `Inbox` itself, not an id: a backend may create storage for
 * any id it is given, so only an inbox `InboxStorage` returned should reach it.
 */
export class MessageStorage extends Context.Service<
  MessageStorage,
  {
    /**
     * Stores a message of `inbox` and its attachments' metadata, all or nothing.
     * `mail.attachments` is the metadata of `attachments`. `references` are
     * the Message-IDs, without angle brackets, the message names in its
     * References then In-Reply-To headers, once each, never its own.
     *
     * The message joins a thread as it is stored, atomically. Its linked
     * messages are the stored messages whose Message-ID it references, those
     * that reference its Message-ID, and those with its Message-ID. With none,
     * it is in the thread `mail.threadId`, new or not. Otherwise it joins
     * their thread: when they are in several, those become one, keeping the
     * id of the thread whose oldest message is oldest. Succeeds with the id
     * of the thread it joined. A message whose id is stored already is left
     * as it is, and the append succeeds with its thread's id.
     */
    append(
      inbox: Inbox,
      mail: Mail,
      attachments: ReadonlyArray<StoredAttachment>,
      references: ReadonlyArray<string>,
    ): Effect.Effect<string>;
    list(inbox: Inbox, query: PageQuery): Effect.Effect<MailPage, ThreadNotFound>;
    listThreads(
      inbox: Inbox,
      query: ThreadPageQuery,
    ): Effect.Effect<{
      readonly threads: ReadonlyArray<ThreadSummary>;
      /** Where this page ended, when more threads follow. */
      readonly next: ThreadPosition | null;
    }>;
    get(inbox: Inbox, messageId: string): Effect.Effect<Mail, MessageNotFound>;
    /** The `references` the message was stored with, in their order; none for an unknown message. */
    references(inbox: Inbox, messageId: string): Effect.Effect<ReadonlyArray<string>>;
    setRead(
      inbox: Inbox,
      messageId: string,
      read: boolean,
    ): Effect.Effect<MailSummary, MessageNotFound>;
    getAttachment(
      inbox: Inbox,
      messageId: string,
      attachmentId: string,
    ): Effect.Effect<StoredAttachment, AttachmentNotFound>;
  }
>()("toth/services/MessageStorage") {}
