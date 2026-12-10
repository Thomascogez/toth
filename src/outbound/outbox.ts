import { Cause, Context, Effect, Layer, Schema } from "effect";

import type { Inbox } from "#/models/inbox";
import { Mail, mailAddress, snippetOf } from "#/models/mail";
import { InboxStorage } from "#/services/inbox-storage";
import type { InboxNotFound } from "#/services/inbox-storage";
import { MailSender } from "#/services/mail-sender";
import type { MailSendFailed } from "#/services/mail-sender";
import { MessageStorage } from "#/services/message-storage";
import type { MessageNotFound } from "#/services/message-storage";

/**
 * The mail service accepted the message, but the inbox could not store it:
 * it went out, so sending it again would send it twice.
 */
export class MailNotStored extends Schema.TaggedError<MailNotStored>()("MailNotStored", {
  inboxId: Schema.String,
  /** The Message-ID it went out with. */
  internetMessageId: Schema.String,
}) {}

/** The message names no address to reply to, as with a bounce. */
export class NoReplyAddress extends Schema.TaggedError<NoReplyAddress>()("NoReplyAddress", {
  inboxId: Schema.String,
  messageId: Schema.String,
}) {}

/** Where a reply goes in its conversation. */
interface Answer {
  /** The thread of the message it answers. */
  readonly threadId: string;
  /** The Message-ID it answers, when that message has one. */
  readonly inReplyTo: string | null;
  /** The conversation's Message-IDs, oldest first, the answered message's last. */
  readonly references: ReadonlyArray<string>;
}

/** What an agent writes in a reply. */
interface ReplyBody {
  readonly cc: ReadonlyArray<string>;
  readonly bcc: ReadonlyArray<string>;
  readonly text: string | null;
  readonly html: string | null;
}

/** What an agent writes in a new message. */
export interface NewMessage extends ReplyBody {
  readonly to: ReadonlyArray<string>;
  readonly subject: string;
}

interface Sending extends NewMessage {
  readonly inbox: Inbox;
  /** What it answers; null when it starts a conversation. */
  readonly answer: Answer | null;
}

/**
 * Whom a reply to `original` goes to, its subject, and where it stands in the
 * conversation. A reply to received mail goes to its Reply-To, else its
 * sender; one to a message the inbox sent follows it up, to the same people.
 * `references` are those `original` was stored with.
 */
const answering = (
  original: Pick<
    Mail,
    "threadId" | "direction" | "from" | "to" | "replyTo" | "subject" | "internetMessageId"
  >,
  references: ReadonlyArray<string>,
) => {
  const recipients =
    original.direction === "sent"
      ? original.to
      : original.replyTo.length > 0
        ? original.replyTo
        : [original.from];
  const inReplyTo = original.internetMessageId;
  return {
    to: recipients.map((recipient) => recipient.address).filter((address) => address !== ""),
    subject: /^re:/iu.test(original.subject) ? original.subject : `Re: ${original.subject}`,
    answer: {
      threadId: original.threadId,
      inReplyTo,
      references: inReplyTo === null ? references : [...references, inReplyTo],
    },
  };
};

/**
 * `text` with each line break made a space: in a header, a line break would
 * start another header, such as a Bcc. Received subjects can hold one too,
 * encoded, and replies reuse them.
 */
const oneLine = (text: string) => text.replaceAll(/[\r\n]+/gu, " ");

const recipients = (addresses: ReadonlyArray<string>) =>
  addresses.map((address) => mailAddress(address, null));

/**
 * Sends mail from inboxes and stores it there, read, once the mail service
 * accepted it. A message goes from the inbox's username on the sending
 * domain, and answers go to the inbox's own address. Every recipient of every
 * message passes through here, where a policy on who inboxes may write to
 * belongs.
 */
export class Outbox extends Context.Service<
  Outbox,
  {
    /** Starts a conversation from the inbox `inboxId`. */
    send(
      inboxId: string,
      message: NewMessage,
    ): Effect.Effect<Mail, InboxNotFound | MailSendFailed | MailNotStored>;
    /** Answers the message `messageId` of the inbox `inboxId`, as `answering` says. */
    reply(
      inboxId: string,
      messageId: string,
      body: ReplyBody,
    ): Effect.Effect<
      Mail,
      InboxNotFound | MessageNotFound | NoReplyAddress | MailSendFailed | MailNotStored
    >;
  }
>()("toth/outbound/Outbox") {
  static readonly layer = Layer.effect(
    Outbox,
    Effect.gen(function* () {
      const inboxes = yield* InboxStorage;
      const messages = yield* MessageStorage;
      const sender = yield* MailSender;

      const sendFrom = Effect.fn("Outbox.sendFrom")(function* (sending: Sending) {
        const { inbox } = sending;
        const inboxName = oneLine(inbox.name);
        const subject = oneLine(sending.subject);
        const from = mailAddress(`${inbox.username}@${sender.domain}`, inboxName);
        const replyTo = mailAddress(`${inbox.username}@${inbox.domain}`, inboxName);

        const { messageId } = yield* sender.send({
          from,
          replyTo,
          to: sending.to,
          cc: sending.cc,
          bcc: sending.bcc,
          subject,
          text: sending.text,
          html: sending.html,
          inReplyTo: sending.answer?.inReplyTo ?? null,
          references: sending.answer?.references ?? [],
        });

        const fields = {
          id: crypto.randomUUID(),
          inboxId: inbox.id,
          threadId: sending.answer?.threadId ?? crypto.randomUUID(),
          direction: "sent" as const,
          from,
          to: recipients(sending.to),
          cc: recipients(sending.cc),
          replyTo: [replyTo],
          subject,
          snippet: snippetOf(sending.text, sending.html),
          text: sending.text,
          html: sending.html,
          receivedAt: new Date(),
          read: true,
          internetMessageId: messageId,
          attachments: [],
        };
        const threadId = yield* messages
          .append(inbox, new Mail(fields), [], sending.answer?.references ?? [])
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logError("Sent a message the inbox could not store", Cause.pretty(cause)).pipe(
                Effect.andThen(
                  new MailNotStored({ inboxId: inbox.id, internetMessageId: messageId }),
                ),
              ),
            ),
          );
        return new Mail({ ...fields, threadId });
      });

      return Outbox.of({
        send: Effect.fn("Outbox.send")(function* (inboxId, message) {
          const inbox = yield* inboxes.get(inboxId);
          return yield* sendFrom({ inbox, ...message, answer: null });
        }),
        reply: Effect.fn("Outbox.reply")(function* (inboxId, messageId, body) {
          const inbox = yield* inboxes.get(inboxId);
          const original = yield* messages.get(inbox, messageId);
          const references = yield* messages.references(inbox, messageId);
          const reply = answering(original, references);
          if (reply.to.length === 0) {
            return yield* new NoReplyAddress({ inboxId, messageId });
          }
          return yield* sendFrom({ inbox, ...body, ...reply });
        }),
      });
    }),
  );
}
