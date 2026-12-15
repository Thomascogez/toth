import { Cause, Effect } from "effect";

import { StoredAttachment, attachmentOrder } from "#/models/attachment";
import type { Inbox } from "#/models/inbox";
import { Mail } from "#/models/mail";
import { AttachmentStorage, attachmentKey } from "#/services/attachment-storage";
import { MessageStorage } from "#/services/message-storage";

/** A file of a message, under the id its attachment gets. */
export interface MessageFile {
  readonly id: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly content: Uint8Array;
}

/**
 * Stores a message in an inbox with its files as attachments, and succeeds
 * with it as stored, in the thread it joined. The files' bytes are stored
 * first and the message last, so a failure leaves no message behind; the
 * files go too, unless the inbox holds the message: a failure can come after
 * storage committed it.
 */
export const MailStore = Effect.gen(function* () {
  const messages = yield* MessageStorage;
  const storage = yield* AttachmentStorage;

  const removeUnstored = (
    inbox: Inbox,
    messageId: string,
    attachments: ReadonlyArray<StoredAttachment>,
  ) =>
    messages.get(inbox, messageId).pipe(
      Effect.asVoid,
      Effect.catchTag("MessageNotFound", () =>
        Effect.forEach(attachments, ({ key }) => storage.remove(key), { discard: true }),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Kept the files of a message whose storing failed", Cause.pretty(cause)),
      ),
    );

  return Effect.fn("storeMail")(function* (
    inbox: Inbox,
    message: Omit<Mail, "attachments">,
    files: ReadonlyArray<MessageFile>,
    references: ReadonlyArray<string>,
  ) {
    const stored = files.map(({ id, filename, mimeType, content }) => ({
      content,
      attachment: new StoredAttachment({
        id,
        filename,
        mimeType,
        messageId: message.id,
        size: content.byteLength,
        key: attachmentKey(inbox.id, message.id, id),
      }),
    }));
    const attachments = stored.map(({ attachment }) => attachment);
    const fields = { ...message, attachments: attachments.toSorted(attachmentOrder) };
    const threadId = yield* Effect.forEach(
      stored,
      ({ attachment, content }) => storage.put(attachment, content),
      { discard: true },
    ).pipe(
      Effect.andThen(messages.append(inbox, new Mail(fields), attachments, references)),
      Effect.onError(() => removeUnstored(inbox, message.id, attachments)),
    );
    return new Mail({ ...fields, threadId });
  });
});
