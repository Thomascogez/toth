import { Effect } from "effect";

import { Inbox } from "#/models/inbox";
import { ThreadPage, threadCursor } from "#/models/thread";
import { Outbox } from "#/outbound/outbox";
import { AttachmentStorage } from "#/services/attachment-storage";
import { InboxStorage } from "#/services/inbox-storage";
import { MailDomain } from "#/services/mail-domain";
import { MessageStorage } from "#/services/message-storage";
import { TothToolkit } from "./tools";

export const TothHandlers = Effect.gen(function* () {
  const inboxes = yield* InboxStorage;
  const messages = yield* MessageStorage;
  const files = yield* AttachmentStorage;
  const outbox = yield* Outbox;
  const { domain } = yield* MailDomain;

  return TothToolkit.of({
    inbox_create: (input) => {
      const inbox = new Inbox({ ...input, domain, id: crypto.randomUUID(), createdAt: new Date() });
      return inboxes.create(inbox).pipe(Effect.as(inbox));
    },
    inbox_list: () => inboxes.list(),
    thread_list: ({ inboxId, limit, cursor, unreadOnly }) =>
      inboxes.get(inboxId).pipe(
        Effect.flatMap((inbox) =>
          messages.listThreads(inbox, { limit, after: cursor, unreadOnly }),
        ),
        Effect.map(
          ({ threads, next }) =>
            new ThreadPage({ threads, nextCursor: next === null ? null : threadCursor(next) }),
        ),
      ),
    message_list: ({ inboxId, limit, cursor, unreadOnly, threadId }) =>
      inboxes
        .get(inboxId)
        .pipe(
          Effect.flatMap((inbox) => messages.list(inbox, { limit, cursor, unreadOnly, threadId })),
        ),
    message_get: ({ inboxId, messageId }) =>
      inboxes.get(inboxId).pipe(Effect.flatMap((inbox) => messages.get(inbox, messageId))),
    message_set_read: ({ inboxId, messageId, read }) =>
      inboxes
        .get(inboxId)
        .pipe(Effect.flatMap((inbox) => messages.setRead(inbox, messageId, read))),
    message_send: ({ inboxId, ...message }) => outbox.send(inboxId, message),
    message_reply: ({ inboxId, messageId, ...body }) => outbox.reply(inboxId, messageId, body),
    attachment_download_url: ({ inboxId, messageId, attachmentId, expiresIn }) =>
      inboxes.get(inboxId).pipe(
        Effect.flatMap((inbox) => messages.getAttachment(inbox, messageId, attachmentId)),
        Effect.flatMap((attachment) => files.downloadUrl(attachment, expiresIn)),
        Effect.map((url) => ({ url })),
      ),
    attachment_upload_url: ({ inboxId, mimeType, expiresIn }) =>
      outbox.uploadUrl(inboxId, mimeType, expiresIn),
  });
});
