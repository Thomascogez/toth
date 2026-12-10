import { Effect, Schema } from "effect";
import PostalMime from "postal-mime";

import { StoredAttachment } from "#/models/attachment";
import { recipientAddress } from "#/models/inbox";
import { Mail } from "#/models/mail";
import { AttachmentStorage } from "#/services/attachment-storage";
import { InboxStorage } from "#/services/inbox-storage";
import { MessageStorage } from "#/services/message-storage";
import { messageLinks } from "./message-links";

/** No inbox takes mail for this recipient: the platform should bounce it permanently. */
export class RecipientRejected extends Schema.TaggedError<RecipientRejected>()(
  "RecipientRejected",
  {
    recipient: Schema.String,
    reason: Schema.String,
  },
) {}

/** One envelope delivery, in the terms every platform's inbound trigger can provide. */
export interface InboundMail {
  /** SMTP envelope sender. */
  readonly from: string;
  /** SMTP envelope recipient. */
  readonly to: string;
  /** The raw RFC 5322 message. Only read once the recipient resolves to an inbox. */
  readonly raw: Effect.Effect<ArrayBuffer>;
}

/** The start of a message's text, for listings: from its text body, else its HTML. */
const snippetOf = (text: string | undefined, html: string | undefined): string =>
  (text ?? html?.replaceAll(/<[^>]*>/gu, " ") ?? "").replaceAll(/\s+/gu, " ").trim().slice(0, 200);

/** Attachment content as postal-mime returns it with `attachmentEncoding: "arraybuffer"`. */
const toBytes = (content: ArrayBuffer | Uint8Array | string): Uint8Array => {
  if (typeof content === "string") {
    throw new TypeError("postal-mime returned text content despite the arraybuffer encoding");
  }
  return ArrayBuffer.isView(content) ? content : new Uint8Array(content);
};

/**
 * Parse one inbound message and store it, with its attachments, in the inbox
 * its recipient names. Fails with `RecipientRejected` when no inbox matches.
 * Every other failure should reach the platform as a temporary delivery
 * failure, so the sending server retries: attachment bytes are stored first
 * and the message last, so a failed attempt leaves no message behind.
 */
export const ingestMail = Effect.fn("ingestMail")(function* (mail: InboundMail) {
  const inboxes = yield* InboxStorage;
  const messages = yield* MessageStorage;
  const files = yield* AttachmentStorage;

  const address = yield* recipientAddress(mail.to).pipe(
    Effect.mapError(
      () => new RecipientRejected({ recipient: mail.to, reason: "Invalid recipient address" }),
    ),
  );

  const inbox = yield* inboxes.findByAddress(address);
  if (inbox === null) {
    return yield* new RecipientRejected({
      recipient: mail.to,
      reason: `No inbox for ${mail.to}`,
    });
  }

  const raw = yield* mail.raw;
  const email = yield* Effect.promise(() =>
    PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" }),
  );
  const messageId = crypto.randomUUID();

  const attachments = yield* Effect.forEach(email.attachments, (attachment) =>
    Effect.gen(function* () {
      const id = crypto.randomUUID();
      const content = toBytes(attachment.content);
      const stored = new StoredAttachment({
        id,
        messageId,
        filename: attachment.filename ?? "attachment",
        mimeType: attachment.mimeType,
        size: content.byteLength,
        key: `attachments/${inbox.id}/${messageId}/${id}`,
      });
      yield* files.put(stored, content);
      return stored;
    }),
  );

  const message = new Mail({
    id: messageId,
    inboxId: inbox.id,
    threadId: crypto.randomUUID(),
    from: mail.from,
    to: mail.to,
    subject: email.subject ?? "(no subject)",
    snippet: snippetOf(email.text, email.html),
    text: email.text ?? null,
    html: email.html ?? null,
    receivedAt: new Date(),
    read: false,
    attachments,
  });
  yield* messages.append(message, attachments, messageLinks(email));
});
