import * as Lambda from "@alchemy.run/aws/Lambda";
import { Context, Effect, Exit, Layer, Schema } from "effect";
import type { Duration } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";

import { writeToInbox } from "#/infra/aws/dsql/inbox-writes";
import { SqlClientDsql } from "#/infra/aws/dsql/sql-client";

export const WriteOutcome = Schema.Struct({
  committed: Schema.Boolean,
  rowsAfter: Schema.Number,
});

export const RaceOutcome = Schema.Struct({
  /** The inbox's rows each write saw before adding its own, fewest first. */
  rowsSeen: Schema.Array(Schema.Number),
  rowsAfter: Schema.Number,
});

/**
 * A Lambda that writes through `SqlClientDsql` as the API's does, for the
 * tests to see what a transaction keeps, in a table of its own. `POST /write`
 * adds a row for a fresh inbox with `writeToInbox`.
 * `POST /write-after-caught-failure` then adds it again in the same
 * transaction, and catches the refusal as "already there", which aborts the
 * transaction before its `COMMIT`. `POST /race` runs two writes to one inbox
 * on two connections, the first holding its transaction open while the
 * second starts: each counts the inbox's rows, then adds one.
 */
export default Lambda.Function(
  "SqlClientProbe",
  { main: import.meta.url, functionUrl: true },
  Effect.gen(function* () {
    const services = yield* Layer.build(SqlClientDsql);
    const sql = Context.get(services, SqlClient.SqlClient);

    const table = yield* Effect.cached(
      sql`CREATE TABLE IF NOT EXISTS probe_rows (id text PRIMARY KEY, inbox_id text NOT NULL)`,
    );
    const rowOf = (inboxId: string, id: string) =>
      sql`INSERT INTO probe_rows ${sql.insert({ id, inbox_id: inboxId })}`;
    const rowsOf = (inboxId: string) =>
      Effect.map(
        sql<{
          readonly count: number;
        }>`SELECT count(*)::int AS count FROM probe_rows WHERE inbox_id = ${inboxId}`,
        ([row]) => row?.count ?? -1,
      );

    const write = (again: boolean) =>
      Effect.gen(function* () {
        const inboxId = crypto.randomUUID();
        yield* sql`INSERT INTO inboxes ${sql.insert({
          id: inboxId,
          domain: "example.com",
          username: inboxId,
          name: "Probe",
          created_at: new Date().toISOString(),
        })}`;
        const row = rowOf(inboxId, inboxId);

        const exit = yield* writeToInbox(
          sql,
          inboxId,
          Effect.gen(function* () {
            yield* row;
            if (again) {
              yield* row.pipe(Effect.catchReason("SqlError", "UniqueViolation", () => Effect.void));
            }
          }),
        ).pipe(Effect.exit);

        return WriteOutcome.make({
          committed: Exit.isSuccess(exit),
          rowsAfter: yield* rowsOf(inboxId),
        });
      });

    const race = Effect.gen(function* () {
      const inboxId = crypto.randomUUID();
      yield* sql`INSERT INTO inboxes ${sql.insert({
        id: inboxId,
        domain: "example.com",
        username: inboxId,
        name: "Probe",
        created_at: new Date().toISOString(),
      })}`;
      const writeSlowly = (hold: Duration.Input) =>
        writeToInbox(
          sql,
          inboxId,
          Effect.gen(function* () {
            const seen = yield* rowsOf(inboxId);
            yield* rowOf(inboxId, crypto.randomUUID());
            yield* Effect.sleep(hold);
            return seen;
          }),
        );
      // The second starts while the first still holds its transaction open.
      const rowsSeen = yield* Effect.all(
        [writeSlowly("600 millis"), Effect.delay(writeSlowly("0 millis"), "150 millis")],
        { concurrency: 2 },
      );
      return RaceOutcome.make({
        rowsSeen: rowsSeen.toSorted((a, b) => a - b),
        rowsAfter: yield* rowsOf(inboxId),
      });
    });

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = new URL(request.url, "http://probe").pathname;
        yield* table;
        if (path === "/write") {
          return HttpServerResponse.jsonUnsafe(yield* write(false));
        }
        if (path === "/write-after-caught-failure") {
          return HttpServerResponse.jsonUnsafe(yield* write(true));
        }
        if (path === "/race") {
          return HttpServerResponse.jsonUnsafe(yield* race);
        }
        return HttpServerResponse.empty({ status: 404 });
      }).pipe(Effect.provideContext(services), Effect.orDie),
    };
  }),
);
