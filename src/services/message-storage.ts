import type { Effect } from "effect";
import { Context, Schema } from "effect";

import type { StoredAttachment } from "#/models/attachment";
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

/** What a message's mail headers say about the messages it belongs with. */
export interface MessageLinks {
  /** Its Message-ID header, without angle brackets; null when it has none. */
  readonly messageId: string | null;
  /** The ids it names in In-Reply-To then References, once each, never `messageId`. */
  readonly references: ReadonlyArray<string>;
}

/** One page of an inbox, newest first. */
export interface PageQuery {
  /** 1 to 100. */
  readonly limit: number;
  /** The id of the last message of the previous page. */
  readonly cursor: string | undefined;
  readonly unreadOnly: boolean;
  /** Only this thread's messages. */
  readonly threadId: string | undefined;
}

/** One page of an inbox's threads, latest activity first. */
export interface ThreadPageQuery {
  /** 1 to 100. */
  readonly limit: number;
  /** Where the previous page ended. */
  readonly after: ThreadPosition | undefined;
  /** Only threads with at least one unread message. */
  readonly unreadOnly: boolean;
}

/** Each inbox's messages, with their attachments' metadata, in threads. */
export class MessageStorage extends Context.Service<
  MessageStorage,
  {
    /**
     * Stores a received message and its attachments' metadata, all or nothing.
     * `mail.attachments` is the metadata of `attachments`.
     *
     * The message joins a thread as it is stored, atomically. Its linked
     * messages are the stored messages whose Message-ID it references, those
     * that reference its Message-ID, and those with its Message-ID. With none,
     * it starts the thread `mail.threadId`. Otherwise it joins their thread:
     * when they are in several, those become one, keeping the id of the
     * thread whose oldest message is oldest.
     */
    append(
      mail: Mail,
      attachments: ReadonlyArray<StoredAttachment>,
      links: MessageLinks,
    ): Effect.Effect<void>;
    list(inboxId: string, query: PageQuery): Effect.Effect<MailPage, ThreadNotFound>;
    listThreads(
      inboxId: string,
      query: ThreadPageQuery,
    ): Effect.Effect<{
      readonly threads: ReadonlyArray<ThreadSummary>;
      /** Where this page ended, when more threads follow. */
      readonly next: ThreadPosition | null;
    }>;
    get(inboxId: string, messageId: string): Effect.Effect<Mail, MessageNotFound>;
    setRead(
      inboxId: string,
      messageId: string,
      read: boolean,
    ): Effect.Effect<MailSummary, MessageNotFound>;
    getAttachment(
      inboxId: string,
      messageId: string,
      attachmentId: string,
    ): Effect.Effect<StoredAttachment, AttachmentNotFound>;
  }
>()("toth/services/MessageStorage") {}
