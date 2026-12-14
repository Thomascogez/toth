import { Effect } from "effect";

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
 * first and the message last, so a failure leaves no message behind.
 */
export const MailStore = Effect.gen(function* () {
  const messages = yield* MessageStorage;
  const storage = yield* AttachmentStorage;

  return Effect.fn("storeMail")(function* (
    inbox: Inbox,
    message: Omit<Mail, "attachments">,
    files: ReadonlyArray<MessageFile>,
    references: ReadonlyArray<string>,
  ) {
    const attachments = yield* Effect.forEach(files, ({ content, ...file }) => {
      const attachment = new StoredAttachment({
        ...file,
        messageId: message.id,
        size: content.byteLength,
        key: attachmentKey(inbox.id, message.id, file.id),
      });
      return storage.put(attachment, content).pipe(Effect.as(attachment));
    });
    const fields = { ...message, attachments: attachments.toSorted(attachmentOrder) };
    const threadId = yield* messages.append(inbox, new Mail(fields), attachments, references);
    return new Mail({ ...fields, threadId });
  });
});
