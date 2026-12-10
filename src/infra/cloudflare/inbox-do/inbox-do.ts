import * as Cloudflare from "@alchemy.run/cloudflare";
import type { SqlStorageValue } from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Schema } from "effect";

import { insertInto } from "#/infra/cloudflare/sql";
import type { AttachmentMeta, StoredAttachment } from "#/models/attachment";
import { MailAddress } from "#/models/mail";
import type { Mail, MailSummary } from "#/models/mail";
import type { ThreadSummary } from "#/models/thread";
import type { PageQuery, ThreadPageQuery } from "#/services/message-storage";

/**
 * A model's fields as plain data, the only form RPC carries, without the
 * `inboxId` that addresses the object.
 */
type Stored<Model> = Omit<{ readonly [Field in keyof Model]: Model[Field] }, "inboxId">;

type SummaryRow = {
  id: string;
  thread_id: string;
  direction: MailSummary["direction"];
  sender: string;
  to_addresses: string;
  cc_addresses: string;
  reply_to_addresses: string;
  subject: string;
  snippet: string;
  received_at: string;
  read: number;
  internet_message_id: string | null;
};

type MessageRow = SummaryRow & {
  text: string | null;
  html: string | null;
};

type ThreadRow = {
  thread_id: string;
  subject: string;
  snippet: string;
  message_count: number;
  unread_count: number;
  last_message_at: string;
};

type AttachmentRow = {
  id: string;
  message_id: string;
  filename: string;
  mime_type: string;
  size: number;
  key: string;
};

const SUMMARY_COLUMNS = `id, thread_id, direction, sender, to_addresses, cc_addresses,
  reply_to_addresses, subject, snippet, received_at, read, internet_message_id`;
const MESSAGE_COLUMNS = `${SUMMARY_COLUMNS}, text, html`;

/**
 * The threads of the messages a new message is linked to, the one whose
 * oldest message is oldest first. Bound to its references as one JSON array,
 * then its Message-ID twice. A null Message-ID matches nothing.
 */
const LINKED_THREADS = `
  WITH linked (thread_id) AS (
    SELECT thread_id FROM messages
    WHERE internet_message_id IN (SELECT value FROM json_each(?))
    UNION
    SELECT messages.thread_id FROM message_references
    JOIN messages ON messages.id = message_references.message_id
    WHERE message_references.referenced = ?
    UNION
    SELECT thread_id FROM messages WHERE internet_message_id = ?
  )
  SELECT thread_id FROM messages
  WHERE thread_id IN (SELECT thread_id FROM linked)
  GROUP BY thread_id
  ORDER BY MIN(received_at), thread_id`;
const ATTACHMENT_COLUMNS = "id, message_id, filename, mime_type, size, key";

/** A JSON address column, as RPC carries it. */
const parseAddress = Schema.decodeSync(Schema.fromJsonString(Schema.toEncoded(MailAddress)));
const parseAddresses = Schema.decodeSync(
  Schema.fromJsonString(Schema.Array(Schema.toEncoded(MailAddress))),
);

const toSummary = (
  row: SummaryRow,
  attachments: ReadonlyArray<Stored<AttachmentMeta>>,
): Stored<MailSummary> => ({
  id: row.id,
  threadId: row.thread_id,
  direction: row.direction,
  from: parseAddress(row.sender),
  to: parseAddresses(row.to_addresses),
  cc: parseAddresses(row.cc_addresses),
  replyTo: parseAddresses(row.reply_to_addresses),
  subject: row.subject,
  snippet: row.snippet,
  receivedAt: new Date(row.received_at),
  read: row.read !== 0,
  internetMessageId: row.internet_message_id,
  attachments,
});

const toMail = (
  row: MessageRow,
  attachments: ReadonlyArray<Stored<AttachmentMeta>>,
): Stored<Mail> => ({
  ...toSummary(row, attachments),
  text: row.text,
  html: row.html,
});

const toThread = (row: ThreadRow): Stored<ThreadSummary> => ({
  id: row.thread_id,
  subject: row.subject,
  snippet: row.snippet,
  messageCount: row.message_count,
  unreadCount: row.unread_count,
  lastMessageAt: new Date(row.last_message_at),
});

const toAttachmentMeta = (row: AttachmentRow): Stored<AttachmentMeta> => ({
  id: row.id,
  messageId: row.message_id,
  filename: row.filename,
  mimeType: row.mime_type,
  size: row.size,
});

const toAttachment = (row: AttachmentRow): Stored<StoredAttachment> => ({
  id: row.id,
  messageId: row.message_id,
  filename: row.filename,
  mimeType: row.mime_type,
  size: row.size,
  key: row.key,
});

/**
 * One object per inbox, addressed by inbox id: the authoritative store for that
 * inbox's messages, read state and attachment metadata. The id "InboxDo" names
 * the namespace and its data; renaming it would delete every inbox's messages,
 * leaving their attachment bytes orphaned in R2.
 */
export default class InboxDo extends Cloudflare.DurableObject<InboxDo>()(
  "InboxDo",
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;
    const migrations = yield* Cloudflare.SqlMigrations(
      // Relative to the directory Alchemy runs from.
      "./src/infra/cloudflare/inbox-do/migrations",
    );

    const query = <Row extends Record<string, SqlStorageValue>>(
      statement: string,
      ...bindings: Array<unknown>
    ): Effect.Effect<Array<Row>> =>
      state.storage.sql.exec<Row>(statement, ...bindings).pipe(
        Effect.flatMap((cursor) => cursor.toArray()),
        Effect.provide(RuntimeContext.phantom),
      );

    const insert = (table: string, row: Readonly<Record<string, SqlStorageValue>>) => {
      const { statement, values } = insertInto(table, row);
      return query(statement, ...values);
    };

    const findMessage = (messageId: string) =>
      query<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`, messageId).pipe(
        Effect.map(([row]) => row),
      );

    /**
     * The attachments of each of `messageIds`, by file name, in one query. The
     * ids travel as one JSON parameter, however many there are: Cloudflare
     * caps bound parameters per query at 100.
     */
    const attachmentsOf = (messageIds: ReadonlyArray<string>) =>
      query<AttachmentRow>(
        `SELECT ${ATTACHMENT_COLUMNS} FROM attachments
         WHERE message_id IN (SELECT value FROM json_each(?))
         ORDER BY filename, id`,
        JSON.stringify(messageIds),
      ).pipe(
        Effect.map((rows) => {
          const byMessage = new Map<string, Array<Stored<AttachmentMeta>>>();
          for (const row of rows) {
            const attachments = byMessage.get(row.message_id) ?? [];
            attachments.push(toAttachmentMeta(row));
            byMessage.set(row.message_id, attachments);
          }
          return (messageId: string) => byMessage.get(messageId) ?? [];
        }),
      );

    return Effect.gen(function* () {
      yield* migrations.apply().pipe(Effect.provide(RuntimeContext.phantom), Effect.orDie);

      return {
        append: (
          mail: Stored<Mail>,
          attachments: ReadonlyArray<Stored<StoredAttachment>>,
          references: ReadonlyArray<string>,
        ) =>
          state.storage
            .transaction(
              Effect.gen(function* () {
                const referenced = JSON.stringify(references);
                const [kept, ...merged] = yield* query<{ thread_id: string }>(
                  LINKED_THREADS,
                  referenced,
                  mail.internetMessageId,
                  mail.internetMessageId,
                );
                const threadId = kept?.thread_id ?? mail.threadId;
                if (merged.length > 0) {
                  yield* query(
                    `UPDATE messages SET thread_id = ?
                     WHERE thread_id IN (SELECT value FROM json_each(?))`,
                    threadId,
                    JSON.stringify(merged.map((row) => row.thread_id)),
                  );
                }
                yield* insert("messages", {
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
                  read: mail.read ? 1 : 0,
                  internet_message_id: mail.internetMessageId,
                  text: mail.text,
                  html: mail.html,
                } satisfies MessageRow);
                yield* query(
                  `INSERT INTO message_references (message_id, referenced, position)
                   SELECT ?, value, key FROM json_each(?)`,
                  mail.id,
                  referenced,
                );
                yield* Effect.forEach(
                  attachments,
                  (attachment) =>
                    insert("attachments", {
                      id: attachment.id,
                      message_id: mail.id,
                      filename: attachment.filename,
                      mime_type: attachment.mimeType,
                      size: attachment.size,
                      key: attachment.key,
                    } satisfies AttachmentRow),
                  { discard: true },
                );
                return threadId;
              }),
            )
            .pipe(Effect.provide(RuntimeContext.phantom), Effect.orDie),
        list: (page: PageQuery) =>
          Effect.gen(function* () {
            // Each filter is written out only when in use: SQLite seeks an
            // index for conditions it can see, not ones a parameter turns off.
            const filters: Array<string> = [];
            const bindings: Array<SqlStorageValue> = [];
            if (page.threadId !== undefined) {
              filters.push("thread_id = ?");
              bindings.push(page.threadId);
            }
            if (page.unreadOnly) {
              filters.push("read = 0");
            }
            if (page.cursor !== undefined) {
              filters.push(
                "(received_at, id) < (SELECT received_at, id FROM messages WHERE id = ?)",
              );
              bindings.push(page.cursor);
            }
            const rowsPlusOne = yield* query<SummaryRow>(
              `SELECT ${SUMMARY_COLUMNS}
               FROM messages
               ${filters.length === 0 ? "" : `WHERE ${filters.join(" AND ")}`}
               ORDER BY received_at DESC, id DESC
               LIMIT ?`,
              ...bindings,
              page.limit + 1,
            );
            if (rowsPlusOne.length === 0 && page.threadId !== undefined) {
              const [inThread] = yield* query(
                `SELECT id FROM messages WHERE thread_id = ? LIMIT 1`,
                page.threadId,
              );
              if (inThread === undefined) {
                return null;
              }
            }
            const rows = rowsPlusOne.slice(0, page.limit);
            const attachmentsFor = yield* attachmentsOf(rows.map((row) => row.id));
            return {
              messages: rows.map((row) => toSummary(row, attachmentsFor(row.id))),
              nextCursor: rowsPlusOne.length > page.limit ? (rows.at(-1)?.id ?? null) : null,
            };
          }),
        listThreads: (page: ThreadPageQuery) =>
          Effect.gen(function* () {
            const filters: Array<string> = [];
            const bindings: Array<SqlStorageValue> = [];
            if (page.unreadOnly) {
              filters.push("unread_count > 0");
            }
            if (page.after !== undefined) {
              filters.push("(last_message_at, thread_id) < (?, ?)");
              bindings.push(page.after.lastMessageAt.toISOString(), page.after.threadId);
            }
            const rowsPlusOne = yield* query<ThreadRow>(
              `SELECT
                 thread_id,
                 last_message_at,
                 message_count,
                 unread_count,
                 (SELECT subject FROM messages AS oldest
                  WHERE oldest.thread_id = threads.thread_id
                  ORDER BY received_at, id LIMIT 1) AS subject,
                 (SELECT snippet FROM messages AS newest
                  WHERE newest.thread_id = threads.thread_id
                  ORDER BY received_at DESC, id DESC LIMIT 1) AS snippet
               FROM (
                 SELECT
                   thread_id,
                   MAX(received_at) AS last_message_at,
                   COUNT(*) AS message_count,
                   SUM(read = 0) AS unread_count
                 FROM messages
                 GROUP BY thread_id
               ) AS threads
               ${filters.length === 0 ? "" : `WHERE ${filters.join(" AND ")}`}
               ORDER BY last_message_at DESC, thread_id DESC
               LIMIT ?`,
              ...bindings,
              page.limit + 1,
            );
            const rows = rowsPlusOne.slice(0, page.limit);
            const last = rows.at(-1);
            return {
              threads: rows.map((row) => toThread(row)),
              next:
                rowsPlusOne.length > page.limit && last !== undefined
                  ? { lastMessageAt: new Date(last.last_message_at), threadId: last.thread_id }
                  : null,
            };
          }),
        get: (messageId: string) =>
          Effect.gen(function* () {
            const row = yield* findMessage(messageId);
            if (row === undefined) {
              return null;
            }
            const attachmentsFor = yield* attachmentsOf([row.id]);
            return toMail(row, attachmentsFor(row.id));
          }),
        setRead: (messageId: string, read: boolean) =>
          Effect.gen(function* () {
            yield* query(`UPDATE messages SET read = ? WHERE id = ?`, read ? 1 : 0, messageId);
            const row = yield* findMessage(messageId);
            if (row === undefined) {
              return null;
            }
            const attachmentsFor = yield* attachmentsOf([row.id]);
            return toSummary(row, attachmentsFor(row.id));
          }),
        references: (messageId: string) =>
          query<{ referenced: string }>(
            `SELECT referenced FROM message_references WHERE message_id = ? ORDER BY position`,
            messageId,
          ).pipe(Effect.map((rows) => rows.map((row) => row.referenced))),
        getAttachment: (messageId: string, attachmentId: string) =>
          query<AttachmentRow>(
            `SELECT ${ATTACHMENT_COLUMNS} FROM attachments WHERE message_id = ? AND id = ?`,
            messageId,
            attachmentId,
          ).pipe(Effect.map(([row]) => (row === undefined ? null : toAttachment(row)))),
      };
    });
  }),
) {}
