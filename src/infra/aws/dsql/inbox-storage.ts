import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Inbox } from "#/models/inbox";
import { InboxAlreadyExists, InboxNotFound, InboxStorage } from "#/services/inbox-storage";
import { retryConflicts } from "./inbox-writes";
import { SqlClientDsql } from "./sql-client";

interface InboxRow {
  readonly id: string;
  readonly domain: string;
  readonly username: string;
  readonly name: string;
  readonly created_at: string;
}

const toInbox = (row: InboxRow): Inbox =>
  new Inbox({
    id: row.id,
    domain: row.domain,
    username: row.username,
    name: row.name,
    createdAt: new Date(row.created_at),
  });

export const InboxStorageDsql = Layer.effect(
  InboxStorage,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const columns = sql`id, domain, username, name, created_at`;

    return InboxStorage.of({
      list: () =>
        sql<InboxRow>`SELECT ${columns} FROM inboxes ORDER BY created_at`.pipe(
          Effect.map((rows) => rows.map((row) => toInbox(row))),
          Effect.orDie,
        ),
      get: (inboxId) =>
        sql<InboxRow>`SELECT ${columns} FROM inboxes WHERE id = ${inboxId}`.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row === undefined
              ? Effect.fail(new InboxNotFound({ inboxId }))
              : Effect.succeed(toInbox(row)),
          ),
        ),
      findByAddress: (address) =>
        sql<InboxRow>`SELECT ${columns} FROM inboxes WHERE domain = ${address.domain} AND username = ${address.username}`.pipe(
          Effect.map(([row]) => (row === undefined ? null : toInbox(row))),
          Effect.orDie,
        ),
      create: (inbox) =>
        retryConflicts(
          sql`INSERT INTO inboxes ${sql.insert({
            id: inbox.id,
            domain: inbox.domain,
            username: inbox.username,
            name: inbox.name,
            created_at: inbox.createdAt.toISOString(),
          } satisfies InboxRow)}`,
        ).pipe(
          Effect.asVoid,
          // The address is the only unique key a fresh inbox can collide on.
          Effect.catchReason("SqlError", "UniqueViolation", () =>
            Effect.fail(new InboxAlreadyExists({ domain: inbox.domain, username: inbox.username })),
          ),
          Effect.catchTag("SqlError", Effect.die),
        ),
    });
  }),
).pipe(Layer.provide(SqlClientDsql));
