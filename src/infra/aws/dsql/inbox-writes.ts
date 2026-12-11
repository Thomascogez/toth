import { Effect, Predicate, Schedule } from "effect";
import type { SqlClient } from "effect/sql";
import { SqlError } from "effect/sql";

/**
 * DSQL checks transactions for conflicts when they commit, and fails the
 * loser with SQLSTATE 40001, which the driver reports as a
 * `SerializationError`.
 */
const lostConflict = (error: unknown) =>
  SqlError.isSqlError(error) && Predicate.isTagged(error.reason, "SerializationError");

export const retryConflicts = <A, E, R>(
  effect: Effect.Effect<A, E | SqlError.SqlError, R>,
): Effect.Effect<A, E | SqlError.SqlError, R> =>
  Effect.retry(effect, {
    while: lostConflict,
    schedule: Schedule.exponential("20 millis").pipe(Schedule.jittered),
    times: 4,
  });

/**
 * Writes to one inbox apply one at a time, as the Durable Object applies
 * them on Cloudflare. DSQL only detects conflicts between transactions that
 * write the same rows: bumping the inbox's version makes each write to the
 * inbox write its row, so concurrent writes conflict, and the loser retries.
 * Without the bump, two transactions that each read before writing would both commit, and
 * miss each other's rows. Floci's PostgreSQL runs repeatable read too, and
 * raises the same serialization failure (40001) to the loser, so the retry
 * is exercised there as well.
 */
export const writeToInbox = <A, E, R>(
  sql: SqlClient.SqlClient,
  inboxId: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | SqlError.SqlError, R> =>
  retryConflicts(
    sql.withTransaction(
      Effect.andThen(sql`UPDATE inboxes SET version = version + 1 WHERE id = ${inboxId}`, effect),
    ),
  );
