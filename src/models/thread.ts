import { Schema } from "effect";

/** A thread as agents see it, computed from its messages. */
export class ThreadSummary extends Schema.Class<ThreadSummary>("ThreadSummary")({
  id: Schema.String,
  inboxId: Schema.String,
  /** Its oldest message's subject. */
  subject: Schema.String,
  /** Its newest message's snippet. */
  snippet: Schema.String,
  messageCount: Schema.Int,
  unreadCount: Schema.Int,
  /** When its newest message arrived. */
  lastMessageAt: Schema.Date,
}) {}

/**
 * Where a page of threads ended: its last thread and that thread's last
 * activity. The next page starts after this position rather than after the
 * thread, whose place changes when it gets mail or is merged away.
 */
export const ThreadPosition = Schema.Struct({
  lastMessageAt: Schema.DateFromString,
  threadId: Schema.String,
});
export type ThreadPosition = typeof ThreadPosition.Type;

/**
 * A position as agents hold it: an opaque string they only pass back.
 * Decoding refuses any string `threadCursor` did not make.
 */
export const ThreadCursor = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(Schema.fromJsonString(ThreadPosition)),
);

/** The cursor agents pass back to continue after `position`. */
export const threadCursor = (position: ThreadPosition): string =>
  Schema.encodeSync(ThreadCursor)(position);

export class ThreadPage extends Schema.Class<ThreadPage>("ThreadPage")({
  threads: Schema.Array(ThreadSummary),
  nextCursor: Schema.NullOr(Schema.String),
}) {}
