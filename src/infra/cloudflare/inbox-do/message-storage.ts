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

export const MessageStorageDo = Layer.effect(
  MessageStorage,
  Effect.gen(function* () {
    const objects = yield* InboxDo;

    return MessageStorage.of({
      append: (inbox, mail, attachments, references) =>
        objects.getByName(inbox.id).append(
          Schema.encodeSync(Mail)(mail),
          attachments.map((attachment) => Schema.encodeSync(StoredAttachment)(attachment)),
          references,
        ),
      list: (inbox, query) =>
        objects
          .getByName(inbox.id)
          .list(query)
          .pipe(
            Effect.flatMap((page) =>
              page === null
                ? Effect.fail(
                    new ThreadNotFound({ inboxId: inbox.id, threadId: query.threadId ?? "" }),
                  )
                : Effect.succeed(
                    new MailPage({
                      messages: page.messages.map((row) =>
                        Schema.decodeSync(MailSummary)({ ...row, inboxId: inbox.id }),
                      ),
                      nextCursor: page.nextCursor,
                    }),
                  ),
            ),
          ),
      listThreads: (inbox, query) =>
        objects
          .getByName(inbox.id)
          .listThreads(query)
          .pipe(
            Effect.map(({ threads, next }) => ({
              threads: threads.map((row) =>
                Schema.decodeSync(ThreadSummary)({ ...row, inboxId: inbox.id }),
              ),
              next,
            })),
          ),
      get: (inbox, messageId) =>
        objects
          .getByName(inbox.id)
          .get(messageId)
          .pipe(
            Effect.flatMap((row) =>
              row === null
                ? Effect.fail(new MessageNotFound({ inboxId: inbox.id, messageId }))
                : Effect.succeed(Schema.decodeSync(Mail)({ ...row, inboxId: inbox.id })),
            ),
          ),
      setRead: (inbox, messageId, read) =>
        objects
          .getByName(inbox.id)
          .setRead(messageId, read)
          .pipe(
            Effect.flatMap((row) =>
              row === null
                ? Effect.fail(new MessageNotFound({ inboxId: inbox.id, messageId }))
                : Effect.succeed(Schema.decodeSync(MailSummary)({ ...row, inboxId: inbox.id })),
            ),
          ),
      references: (inbox, messageId) => objects.getByName(inbox.id).references(messageId),
      getAttachment: (inbox, messageId, attachmentId) =>
        objects
          .getByName(inbox.id)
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
