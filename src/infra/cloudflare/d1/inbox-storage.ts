import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer } from "effect";

import { insertInto } from "#/infra/cloudflare/sql";
import { Inbox } from "#/models/inbox";
import { InboxAlreadyExists, InboxNotFound, InboxStorage } from "#/services/inbox-storage";
import { Database } from "./database";

interface InboxRow {
  id: string;
  domain: string;
  username: string;
  name: string;
  created_at: string;
}

const columns = "id, domain, username, name, created_at";

const toInbox = (row: InboxRow): Inbox =>
  new Inbox({
    id: row.id,
    domain: row.domain,
    username: row.username,
    name: row.name,
    createdAt: new Date(row.created_at),
  });

export const InboxStorageD1 = Layer.effect(
  InboxStorage,
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.QueryDatabase(Database);

    return InboxStorage.of({
      list: () =>
        db
          .prepare(`SELECT ${columns} FROM inboxes ORDER BY created_at`)
          .all<InboxRow>()
          .pipe(
            Effect.provide(RuntimeContext.phantom),
            Effect.map((result) => result.results.map(toInbox)),
          ),
      get: (inboxId) =>
        db
          .prepare(`SELECT ${columns} FROM inboxes WHERE id = ?`)
          .bind(inboxId)
          .first<InboxRow>()
          .pipe(
            Effect.provide(RuntimeContext.phantom),
            Effect.flatMap((row) =>
              row === null
                ? Effect.fail(new InboxNotFound({ inboxId }))
                : Effect.succeed(toInbox(row)),
            ),
          ),
      findByAddress: (address) =>
        db
          .prepare(`SELECT ${columns} FROM inboxes WHERE domain = ? AND username = ?`)
          .bind(address.domain, address.username)
          .first<InboxRow>()
          .pipe(
            Effect.provide(RuntimeContext.phantom),
            Effect.map((row) => (row === null ? null : toInbox(row))),
          ),
      create: (inbox) =>
        Effect.gen(function* () {
          const { statement, values } = insertInto("inboxes", {
            id: inbox.id,
            domain: inbox.domain,
            username: inbox.username,
            name: inbox.name,
            created_at: inbox.createdAt.toISOString(),
          } satisfies InboxRow);
          const result = yield* db
            .prepare(`${statement} ON CONFLICT (domain, username) DO NOTHING`)
            .bind(...values)
            .run()
            .pipe(Effect.provide(RuntimeContext.phantom));

          if (result.meta.changes === 0) {
            return yield* new InboxAlreadyExists({
              domain: inbox.domain,
              username: inbox.username,
            });
          }
        }),
    });
  }),
).pipe(Layer.provide(Cloudflare.D1.QueryDatabaseBinding));
