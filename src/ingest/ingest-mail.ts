import { Effect, Schema } from "effect";
import PostalMime from "postal-mime";
import type { Address } from "postal-mime";

import { StoredAttachment } from "#/models/attachment";
import { recipientAddress } from "#/models/inbox";
import { Mail, mailAddress, snippetOf, textOfHtml } from "#/models/mail";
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

export interface InboundMail {
  /**
   * Names this delivery of the message to `to`, the same on every retry of it:
   * the message's id comes from it, so a retry stores nothing new. A platform
   * that cannot tell a retry from a new delivery names each one afresh.
   */
  readonly deliveryId: string;
  /** SMTP envelope sender. */
  readonly from: string;
  /** SMTP envelope recipient. */
  readonly to: string;
  /** The raw RFC 5322 message. Only read once the recipient resolves to an inbox. */
  readonly raw: Effect.Effect<ArrayBuffer>;
}

const mailboxesIn = (addresses: ReadonlyArray<Address> | undefined) =>
  (addresses ?? [])
    .flatMap((address) => address.group ?? [address])
    .filter((mailbox) => mailbox.address !== "")
    .map((mailbox) => mailAddress(mailbox.address, mailbox.name));

/** A UUID (version 8, RFC 9562) that `seed` alone determines. */
const idFrom = (seed: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed))).pipe(
    Effect.map((digest) => {
      const bytes = new Uint8Array(digest, 0, 16);
      bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
      bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }),
  );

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
 * Every other failure should reach the platform as a temporary failure, so
 * the delivery is retried: attachment bytes are stored first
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
  const messageId = yield* idFrom(mail.deliveryId);
  const links = messageLinks(email);

  const attachments = yield* Effect.forEach(email.attachments, (attachment, index) =>
    Effect.gen(function* () {
      const id = yield* idFrom(`${messageId}/${index}`);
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

  const text =
    email.text !== undefined && email.text.trim() !== ""
      ? email.text
      : email.html === undefined
        ? null
        : textOfHtml(email.html);
  const message = new Mail({
    id: messageId,
    inboxId: inbox.id,
    threadId: crypto.randomUUID(),
    direction: "received",
    from:
      mailboxesIn(email.from === undefined ? [] : [email.from])[0] ?? mailAddress(mail.from, null),
    to: mailboxesIn(email.to),
    cc: mailboxesIn(email.cc),
    replyTo: mailboxesIn(email.replyTo),
    subject: email.subject ?? "(no subject)",
    snippet: snippetOf(text, email.html ?? null),
    text,
    html: email.html ?? null,
    receivedAt: new Date(),
    read: false,
    internetMessageId: links.messageId,
    attachments,
  });
  yield* messages.append(inbox, message, attachments, links.references);
});
