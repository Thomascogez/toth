import { Cause, Context, Effect, Layer, Schema } from "effect";

import { MailStore } from "#/mailbox/store-mail";
import type { Inbox } from "#/models/inbox";
import type { Mail } from "#/models/mail";
import { mailAddress, snippetOf } from "#/models/mail";
import { AttachmentStorage, uploadKey } from "#/services/attachment-storage";
import { InboxStorage } from "#/services/inbox-storage";
import type { InboxNotFound } from "#/services/inbox-storage";
import { MailSender } from "#/services/mail-sender";
import { maxAttachmentBytes, refusedExtension } from "#/services/mail-sender";
import type { MailSendFailed, OutgoingAttachment } from "#/services/mail-sender";
import { MessageStorage } from "#/services/message-storage";
import type { MessageNotFound } from "#/services/message-storage";

/**
 * The mail service accepted the message, but the inbox could not store it:
 * it went out, so sending it again would send it twice.
 */
export class MailNotStored extends Schema.TaggedError<MailNotStored>()("MailNotStored", {
  inboxId: Schema.String,
  internetMessageId: Schema.String,
}) {}

/** The message names no address to reply to, as with a bounce. */
export class NoReplyAddress extends Schema.TaggedError<NoReplyAddress>()("NoReplyAddress", {
  inboxId: Schema.String,
  messageId: Schema.String,
}) {}

/**
 * The inbox holds no upload by that id: its URL was never used, a message
 * sent it already, or it expired.
 */
export class UploadNotFound extends Schema.TaggedError<UploadNotFound>()("UploadNotFound", {
  inboxId: Schema.String,
  uploadId: Schema.String,
}) {}

/** The message's files hold more bytes together than one message carries. */
export class AttachmentsTooLarge extends Schema.TaggedError<AttachmentsTooLarge>()(
  "AttachmentsTooLarge",
  {
    size: Schema.Int,
    limit: Schema.Int,
  },
) {}

/** Mail services refuse to send a file whose name has this extension. */
export class AttachmentTypeRefused extends Schema.TaggedError<AttachmentTypeRefused>()(
  "AttachmentTypeRefused",
  {
    filename: Schema.String,
    extension: Schema.String,
  },
) {}

/**
 * An upload's id: a UUID, as `Outbox.uploadUrl` mints them. Checking it keeps
 * the key an id names under its inbox's uploads.
 */
export const UploadId = Schema.String.check(
  Schema.isUUID(undefined, {
    message: "Expected an uploadId, as attachment_upload_url returns it",
  }),
);

/** A file uploaded through `Outbox.uploadUrl`, to send under `filename`. */
export interface AttachmentUpload {
  readonly uploadId: string;
  readonly filename: string;
}

interface Answer {
  readonly threadId: string;
  readonly inReplyTo: string | null;
  /** The conversation's Message-IDs, oldest first, the answered message's last. */
  readonly references: ReadonlyArray<string>;
}

interface ReplyBody {
  readonly cc: ReadonlyArray<string>;
  readonly bcc: ReadonlyArray<string>;
  readonly text: string | null;
  readonly html: string | null;
  readonly attachments: ReadonlyArray<AttachmentUpload>;
}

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

type SendFailure =
  | MailSendFailed
  | MailNotStored
  | UploadNotFound
  | AttachmentsTooLarge
  | AttachmentTypeRefused;

/**
 * Sends mail from inboxes and stores it there, read, once the mail service
 * accepted it. A message goes from the inbox's username on the sending
 * domain, and answers go to the inbox's own address. Every recipient of every
 * message passes through here, where a policy on who inboxes may write to
 * belongs.
 *
 * Files to send are uploaded first, each to a URL `uploadUrl` signs, under
 * the inbox's uploads. A message that sends them stores them as its own
 * attachments, then deletes the uploads.
 */
export class Outbox extends Context.Service<
  Outbox,
  {
    /** A URL that takes a PUT of one file of type `mimeType` for `expiresIn` seconds. */
    uploadUrl(
      inboxId: string,
      mimeType: string,
      expiresIn: number,
    ): Effect.Effect<{ readonly uploadId: string; readonly url: string }, InboxNotFound>;
    send(inboxId: string, message: NewMessage): Effect.Effect<Mail, InboxNotFound | SendFailure>;
    reply(
      inboxId: string,
      messageId: string,
      body: ReplyBody,
    ): Effect.Effect<Mail, InboxNotFound | MessageNotFound | NoReplyAddress | SendFailure>;
  }
>()("toth/outbound/Outbox") {
  static readonly layer = Layer.effect(
    Outbox,
    Effect.gen(function* () {
      const inboxes = yield* InboxStorage;
      const messages = yield* MessageStorage;
      const sender = yield* MailSender;
      const storage = yield* AttachmentStorage;
      const storeMail = yield* MailStore;

      /**
       * The files of `uploads`, once every name is one mail services send,
       * every upload is in the inbox, and their bytes fit in one message
       * together. Tools' parameters bound how many there are.
       */
      const filesOf = Effect.fn("Outbox.filesOf")(function* (
        inbox: Inbox,
        uploads: ReadonlyArray<AttachmentUpload>,
      ) {
        for (const { filename } of uploads) {
          const extension = refusedExtension(filename);
          if (extension !== null) {
            return yield* new AttachmentTypeRefused({ filename, extension });
          }
        }
        const notFound = (uploadId: string) => new UploadNotFound({ inboxId: inbox.id, uploadId });
        const found = yield* Effect.forEach(uploads, (upload) =>
          storage.stat(uploadKey(inbox.id, upload.uploadId)).pipe(
            Effect.flatMap((info) =>
              info === null
                ? Effect.fail(notFound(upload.uploadId))
                : Effect.succeed({
                    ...upload,
                    size: info.size,
                    mimeType: info.mimeType ?? "application/octet-stream",
                  }),
            ),
          ),
        );
        const size = found.reduce((total, upload) => total + upload.size, 0);
        if (size > maxAttachmentBytes) {
          return yield* new AttachmentsTooLarge({ size, limit: maxAttachmentBytes });
        }
        return yield* Effect.forEach(found, ({ uploadId, filename, mimeType }) =>
          storage
            .read(uploadKey(inbox.id, uploadId))
            .pipe(
              Effect.flatMap((content) =>
                content === null
                  ? Effect.fail(notFound(uploadId))
                  : Effect.succeed<OutgoingAttachment>({ filename, mimeType, content }),
              ),
            ),
        );
      });

      const sendFrom = Effect.fn("Outbox.sendFrom")(function* (sending: Sending) {
        const { inbox } = sending;
        const inboxName = oneLine(inbox.name);
        const subject = oneLine(sending.subject);
        const from = mailAddress(`${inbox.username}@${sender.domain}`, inboxName);
        const replyTo = mailAddress(`${inbox.username}@${inbox.domain}`, inboxName);
        const files = yield* filesOf(inbox, sending.attachments);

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
          attachments: files,
        });

        const removeUploads = Effect.forEach(
          sending.attachments,
          ({ uploadId }) => storage.remove(uploadKey(inbox.id, uploadId)),
          { discard: true },
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Sent uploads the inbox could not delete", Cause.pretty(cause)),
          ),
        );
        return yield* storeMail(
          inbox,
          {
            id: crypto.randomUUID(),
            inboxId: inbox.id,
            threadId: sending.answer?.threadId ?? crypto.randomUUID(),
            direction: "sent",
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
          },
          files.map(({ filename, mimeType, content }) => ({
            id: crypto.randomUUID(),
            filename,
            mimeType,
            content,
          })),
          sending.answer?.references ?? [],
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logError("Sent a message the inbox could not store", Cause.pretty(cause)).pipe(
              Effect.andThen(
                new MailNotStored({ inboxId: inbox.id, internetMessageId: messageId }),
              ),
            ),
          ),
          Effect.ensuring(removeUploads),
        );
      });

      return Outbox.of({
        uploadUrl: Effect.fn("Outbox.uploadUrl")(function* (inboxId, mimeType, expiresIn) {
          const inbox = yield* inboxes.get(inboxId);
          const uploadId = crypto.randomUUID();
          const url = yield* storage.uploadUrl(uploadKey(inbox.id, uploadId), mimeType, expiresIn);
          return { uploadId, url };
        }),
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
