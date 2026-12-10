import { Effect, Layer, Schema } from "effect";

import { StoredAttachment } from "#/models/attachment";
import { Mail, MailPage, MailSummary } from "#/models/mail";
import { ThreadSummary } from "#/models/thread";
import {
  AttachmentNotFound,
  MessageNotFound,
  MessageStorage,
  ThreadNotFound,
} from "#/services/message-storage";
import InboxDo from "./inbox-do";

/**
 * `MessageStorage` on one Durable Object per inbox. Binds the namespace to the
 * Worker that builds it. RPC carries plain data, so models are encoded on the
 * way in and decoded, with the inbox id, on the way out.
 */
export const MessageStorageDo = Layer.effect(
  MessageStorage,
  Effect.gen(function* () {
    const objects = yield* InboxDo;

    return MessageStorage.of({
      append: (mail, attachments, links) =>
        objects.getByName(mail.inboxId).append(
          Schema.encodeSync(Mail)(mail),
          attachments.map((attachment) => Schema.encodeSync(StoredAttachment)(attachment)),
          links,
        ),
      list: (inboxId, query) =>
        objects
          .getByName(inboxId)
          .list(query)
          .pipe(
            Effect.flatMap((page) =>
              page === null
                ? Effect.fail(new ThreadNotFound({ inboxId, threadId: query.threadId ?? "" }))
                : Effect.succeed(
                    new MailPage({
                      messages: page.messages.map((row) =>
                        Schema.decodeSync(MailSummary)({ ...row, inboxId }),
                      ),
                      nextCursor: page.nextCursor,
                    }),
                  ),
            ),
          ),
      listThreads: (inboxId, query) =>
        objects
          .getByName(inboxId)
          .listThreads(query)
          .pipe(
            Effect.map(({ threads, next }) => ({
              threads: threads.map((row) => Schema.decodeSync(ThreadSummary)({ ...row, inboxId })),
              next,
            })),
          ),
      get: (inboxId, messageId) =>
        objects
          .getByName(inboxId)
          .get(messageId)
          .pipe(
            Effect.flatMap((row) =>
              row === null
                ? Effect.fail(new MessageNotFound({ inboxId, messageId }))
                : Effect.succeed(Schema.decodeSync(Mail)({ ...row, inboxId })),
            ),
          ),
      setRead: (inboxId, messageId, read) =>
        objects
          .getByName(inboxId)
          .setRead(messageId, read)
          .pipe(
            Effect.flatMap((row) =>
              row === null
                ? Effect.fail(new MessageNotFound({ inboxId, messageId }))
                : Effect.succeed(Schema.decodeSync(MailSummary)({ ...row, inboxId })),
            ),
          ),
      getAttachment: (inboxId, messageId, attachmentId) =>
        objects
          .getByName(inboxId)
          .getAttachment(messageId, attachmentId)
          .pipe(
            Effect.flatMap((row) =>
              row === null
                ? Effect.fail(new AttachmentNotFound({ messageId, attachmentId }))
                : Effect.succeed(new StoredAttachment(row)),
            ),
          ),
    });
  }),
);
