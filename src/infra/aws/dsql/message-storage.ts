import { Array as Arr, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { AttachmentMeta, StoredAttachment } from "#/models/attachment";
import type { Inbox } from "#/models/inbox";
import { Mail, MailAddress, MailPage, MailSummary } from "#/models/mail";
import { ThreadSummary } from "#/models/thread";
import {
  AttachmentNotFound,
  MessageNotFound,
  MessageStorage,
  ThreadNotFound,
} from "#/services/message-storage";
import type { PageQuery, ThreadPageQuery } from "#/services/message-storage";
import { writeToInbox } from "./inbox-writes";
import { SqlClientDsql } from "./sql-client";

interface SummaryRow {
  readonly id: string;
  readonly thread_id: string;
  readonly direction: MailSummary["direction"];
  readonly sender: string;
  readonly to_addresses: string;
  readonly cc_addresses: string;
  readonly reply_to_addresses: string;
  readonly subject: string;
  readonly snippet: string;
  readonly received_at: string;
  readonly read: boolean;
  readonly internet_message_id: string | null;
}

interface MessageRow extends SummaryRow {
  readonly text: string | null;
  readonly html: string | null;
}

interface ThreadRow {
  readonly thread_id: string;
  readonly subject: string;
  readonly snippet: string;
  readonly message_count: number;
  readonly unread_count: number;
  readonly last_message_at: string;
}

interface AttachmentRow {
  readonly id: string;
  readonly message_id: string;
  readonly filename: string;
  readonly mime_type: string;
  readonly size: number;
  readonly key: string;
}

type OfInbox<Row> = Row & { readonly inbox_id: string };

const parseAddress = Schema.decodeSync(Schema.fromJsonString(MailAddress));
const parseAddresses = Schema.decodeSync(Schema.fromJsonString(Schema.Array(MailAddress)));

const summaryFields = (
  inboxId: string,
  row: SummaryRow,
  attachments: ReadonlyArray<AttachmentMeta>,
) => ({
  id: row.id,
  inboxId,
  threadId: row.thread_id,
  direction: row.direction,
  from: parseAddress(row.sender),
  to: parseAddresses(row.to_addresses),
  cc: parseAddresses(row.cc_addresses),
  replyTo: parseAddresses(row.reply_to_addresses),
  subject: row.subject,
  snippet: row.snippet,
  receivedAt: new Date(row.received_at),
  read: row.read,
  internetMessageId: row.internet_message_id,
  attachments,
});

const toAttachmentMeta = (row: AttachmentRow) =>
  new AttachmentMeta({
    id: row.id,
    messageId: row.message_id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: row.size,
  });

/**
 * `MessageStorage` in the cluster's `messages`, `message_references` and
 * `attachments` tables, each row keyed by its inbox first. The queries are
 * the Durable Object's (`src/infra/cloudflare/inbox-do/inbox-do.ts`), scoped
 * to the inbox, so paging, ordering, cursors and thread merges are the same
 * on both platforms.
 */
export const MessageStorageDsql = Layer.effect(
  MessageStorage,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const summaryColumns = sql`id, thread_id, direction, sender, to_addresses, cc_addresses,
      reply_to_addresses, subject, snippet, received_at, read, internet_message_id`;
    const attachmentColumns = sql`id, message_id, filename, mime_type, size, key`;

    const findMessage = (inboxId: string, messageId: string) =>
      sql<MessageRow>`SELECT ${summaryColumns}, text, html FROM messages
        WHERE inbox_id = ${inboxId} AND id = ${messageId}`.pipe(Effect.map(([row]) => row));

    const attachmentsOf = (inboxId: string, messageIds: ReadonlyArray<string>) =>
      sql<AttachmentRow>`SELECT ${attachmentColumns} FROM attachments
        WHERE inbox_id = ${inboxId} AND message_id IN (SELECT unnest(${messageIds}::text[]))
        ORDER BY filename, id`.pipe(
        Effect.map((rows) => {
          const byMessage = new Map<string, Array<AttachmentMeta>>();
          for (const row of rows) {
            const attachments = byMessage.get(row.message_id) ?? [];
            attachments.push(toAttachmentMeta(row));
            byMessage.set(row.message_id, attachments);
          }
          return (messageId: string) => byMessage.get(messageId) ?? [];
        }),
      );

    const linkedThreads = (
      inboxId: string,
      internetMessageId: string | null,
      references: ReadonlyArray<string>,
    ) =>
      sql<{ readonly thread_id: string }>`
        WITH linked (thread_id) AS (
          SELECT thread_id FROM messages
          WHERE inbox_id = ${inboxId}
            AND internet_message_id IN (SELECT unnest(${references}::text[]))
          UNION
          SELECT messages.thread_id FROM message_references
          JOIN messages ON messages.inbox_id = message_references.inbox_id
            AND messages.id = message_references.message_id
          WHERE message_references.inbox_id = ${inboxId}
            AND message_references.referenced = ${internetMessageId}
          UNION
          SELECT thread_id FROM messages
          WHERE inbox_id = ${inboxId} AND internet_message_id = ${internetMessageId}
        )
        SELECT thread_id FROM messages
        WHERE inbox_id = ${inboxId} AND thread_id IN (SELECT thread_id FROM linked)
        GROUP BY thread_id
        ORDER BY MIN(received_at), thread_id`;

    return MessageStorage.of({
      append: (inbox, mail, attachments, references) =>
        writeToInbox(
          sql,
          inbox.id,
          Effect.gen(function* () {
            const [stored] = yield* sql<{
              readonly thread_id: string;
            }>`SELECT thread_id FROM messages WHERE inbox_id = ${inbox.id} AND id = ${mail.id}`;
            if (stored !== undefined) {
              return stored.thread_id;
            }
            const [kept, ...merged] = yield* linkedThreads(
              inbox.id,
              mail.internetMessageId,
              references,
            );
            const threadId = kept?.thread_id ?? mail.threadId;
            if (merged.length > 0) {
              const mergedIds = merged.map((row) => row.thread_id);
              yield* sql`UPDATE messages SET thread_id = ${threadId}
                WHERE inbox_id = ${inbox.id} AND thread_id IN (SELECT unnest(${mergedIds}::text[]))`;
            }
            yield* sql`INSERT INTO messages ${sql.insert({
              inbox_id: inbox.id,
              id: mail.id,
              thread_id: threadId,
              direction: mail.direction,
              sender: JSON.stringify(mail.from),
              to_addresses: JSON.stringify(mail.to),
              cc_addresses: JSON.stringify(mail.cc),
              reply_to_addresses: JSON.stringify(mail.replyTo),
              subject: mail.subject,
              snippet: mail.snippet,
              received_at: mail.receivedAt.toISOString(),
              read: mail.read,
              internet_message_id: mail.internetMessageId,
              text: mail.text,
              html: mail.html,
            } satisfies OfInbox<MessageRow>)}`;
            yield* sql`INSERT INTO message_references (inbox_id, message_id, referenced, position)
              SELECT ${inbox.id}::text, ${mail.id}::text, referenced, position - 1
              FROM unnest(${references}::text[]) WITH ORDINALITY AS refs (referenced, position)`;
            const rows = attachments.map(
              (attachment) =>
                ({
                  inbox_id: inbox.id,
                  id: attachment.id,
                  message_id: mail.id,
                  filename: attachment.filename,
                  mime_type: attachment.mimeType,
                  size: attachment.size,
                  key: attachment.key,
                }) satisfies OfInbox<AttachmentRow>,
            );
            if (Arr.isArrayNonEmpty(rows)) {
              yield* sql`INSERT INTO attachments ${sql.insert(rows)}`;
            }
            return threadId;
          }),
        ).pipe(Effect.orDie),
      list: Effect.fn("MessageStorageDsql.list")(
        function* (inbox: Inbox, page: PageQuery) {
          const filters = [sql`inbox_id = ${inbox.id}`];
          if (page.threadId !== undefined) {
            filters.push(sql`thread_id = ${page.threadId}`);
          }
          if (page.unreadOnly) {
            filters.push(sql`NOT read`);
          }
          if (page.cursor !== undefined) {
            filters.push(sql`(received_at, id) < (SELECT received_at, id FROM messages
              WHERE inbox_id = ${inbox.id} AND id = ${page.cursor})`);
          }
          const rowsPlusOne = yield* sql<SummaryRow>`SELECT ${summaryColumns} FROM messages
            WHERE ${sql.and(filters)}
            ORDER BY received_at DESC, id DESC
            LIMIT ${page.limit + 1}`;
          if (rowsPlusOne.length === 0 && page.threadId !== undefined) {
            const [inThread] = yield* sql`SELECT id FROM messages
              WHERE inbox_id = ${inbox.id} AND thread_id = ${page.threadId} LIMIT 1`;
            if (inThread === undefined) {
              return yield* new ThreadNotFound({ inboxId: inbox.id, threadId: page.threadId });
            }
          }
          const rows = rowsPlusOne.slice(0, page.limit);
          const attachmentsFor = yield* attachmentsOf(
            inbox.id,
            rows.map((row) => row.id),
          );
          return new MailPage({
            messages: rows.map(
              (row) => new MailSummary(summaryFields(inbox.id, row, attachmentsFor(row.id))),
            ),
            nextCursor: rowsPlusOne.length > page.limit ? (rows.at(-1)?.id ?? null) : null,
          });
        },
        Effect.catchTag("SqlError", Effect.die),
      ),
      listThreads: Effect.fn("MessageStorageDsql.listThreads")(
        function* (inbox: Inbox, page: ThreadPageQuery) {
          const filters = [];
          if (page.unreadOnly) {
            filters.push(sql`unread_count > 0`);
          }
          if (page.after !== undefined) {
            filters.push(
              sql`(last_message_at, thread_id) < (${page.after.lastMessageAt.toISOString()}, ${page.after.threadId})`,
            );
          }
          const rowsPlusOne = yield* sql<ThreadRow>`SELECT
              thread_id,
              last_message_at,
              message_count,
              unread_count,
              (SELECT subject FROM messages AS oldest
               WHERE oldest.inbox_id = threads.inbox_id AND oldest.thread_id = threads.thread_id
               ORDER BY received_at, id LIMIT 1) AS subject,
              (SELECT snippet FROM messages AS newest
               WHERE newest.inbox_id = threads.inbox_id AND newest.thread_id = threads.thread_id
               ORDER BY received_at DESC, id DESC LIMIT 1) AS snippet
            FROM (
              SELECT
                inbox_id,
                thread_id,
                MAX(received_at) AS last_message_at,
                COUNT(*)::int AS message_count,
                SUM(CASE WHEN read THEN 0 ELSE 1 END)::int AS unread_count
              FROM messages
              WHERE inbox_id = ${inbox.id}
              GROUP BY inbox_id, thread_id
            ) AS threads
            WHERE ${sql.and(filters)}
            ORDER BY last_message_at DESC, thread_id DESC
            LIMIT ${page.limit + 1}`;
          const rows = rowsPlusOne.slice(0, page.limit);
          const last = rows.at(-1);
          return {
            threads: rows.map(
              (row) =>
                new ThreadSummary({
                  id: row.thread_id,
                  inboxId: inbox.id,
                  subject: row.subject,
                  snippet: row.snippet,
                  messageCount: row.message_count,
                  unreadCount: row.unread_count,
                  lastMessageAt: new Date(row.last_message_at),
                }),
            ),
            next:
              rowsPlusOne.length > page.limit && last !== undefined
                ? { lastMessageAt: new Date(last.last_message_at), threadId: last.thread_id }
                : null,
          };
        },
        Effect.catchTag("SqlError", Effect.die),
      ),
      get: Effect.fn("MessageStorageDsql.get")(
        function* (inbox: Inbox, messageId: string) {
          const row = yield* findMessage(inbox.id, messageId);
          if (row === undefined) {
            return yield* new MessageNotFound({ inboxId: inbox.id, messageId });
          }
          const attachmentsFor = yield* attachmentsOf(inbox.id, [row.id]);
          return new Mail({
            ...summaryFields(inbox.id, row, attachmentsFor(row.id)),
            text: row.text,
            html: row.html,
          });
        },
        Effect.catchTag("SqlError", Effect.die),
      ),
      setRead: (inbox, messageId, read) =>
        writeToInbox(
          sql,
          inbox.id,
          Effect.gen(function* () {
            yield* sql`UPDATE messages SET read = ${read}
              WHERE inbox_id = ${inbox.id} AND id = ${messageId}`;
            const row = yield* findMessage(inbox.id, messageId);
            if (row === undefined) {
              return yield* new MessageNotFound({ inboxId: inbox.id, messageId });
            }
            const attachmentsFor = yield* attachmentsOf(inbox.id, [row.id]);
            return new MailSummary(summaryFields(inbox.id, row, attachmentsFor(row.id)));
          }),
        ).pipe(Effect.catchTag("SqlError", Effect.die)),
      references: (inbox, messageId) =>
        sql<{ readonly referenced: string }>`SELECT referenced FROM message_references
          WHERE inbox_id = ${inbox.id} AND message_id = ${messageId}
          ORDER BY position`.pipe(
          Effect.map((rows) => rows.map((row) => row.referenced)),
          Effect.orDie,
        ),
      getAttachment: (inbox, messageId, attachmentId) =>
        sql<AttachmentRow>`SELECT ${attachmentColumns} FROM attachments
          WHERE inbox_id = ${inbox.id} AND message_id = ${messageId} AND id = ${attachmentId}`.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row === undefined
              ? Effect.fail(new AttachmentNotFound({ messageId, attachmentId }))
              : Effect.succeed(
                  new StoredAttachment({
                    id: row.id,
                    messageId: row.message_id,
                    filename: row.filename,
                    mimeType: row.mime_type,
                    size: row.size,
                    key: row.key,
                  }),
                ),
          ),
        ),
    });
  }),
).pipe(Layer.provide(SqlClientDsql));
