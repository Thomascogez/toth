import * as DSQL from "@alchemy.run/aws/DSQL";
import { PgClient } from "@effect/sql-pg";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { Database } from "./database";

/**
 * What the Lambda's init gets while Alchemy plans a deploy. Alchemy runs the
 * init then to record what it binds, before the cluster's endpoint exists,
 * and serves no request with it, so no statement may run.
 */
const planning = Layer.effect(
  SqlClient.SqlClient,
  SqlClient.make({
    driver: "pg",
    compiler: PgClient.makeCompiler(),
    spanAttributes: [],
    acquirer: Effect.die(new Error("No statement runs while Alchemy plans the deploy")),
  }),
).pipe(Layer.provide(Reactivity.layer));

/**
 * The cluster's SQL client: `@effect/sql-pg`'s, over TLS, connecting as
 * `admin` with IAM auth. Each new connection's password is a fresh token from
 * `DSQL.Connect`, since a token lasts minutes and the pool outlives it. The
 * pool opens its first connection with the first statement.
 */
export const SqlClientDsql = Layer.unwrap(
  Effect.gen(function* () {
    const connect = yield* DSQL.Connect(Database, { admin: true });
    // Alchemy's flag for the deployed code, which its bundler sets: unset while it plans.
    // oxlint-disable-next-line eslint/no-underscore-dangle
    if (globalThis.__ALCHEMY_RUNTIME__ !== true) {
      return planning;
    }
    // Alchemy runs the Lambda's init with its runtime context, which the endpoint is read from;
    // `phantom` only tells the type checker so. The pool connects from fibers of its own, so
    // each connection is handed that context.
    const runtime = yield* RuntimeContext.pipe(Effect.provide(RuntimeContext.phantom));
    const connection = connect.pipe(Effect.provideService(RuntimeContext, runtime), Effect.orDie);
    const { host, port, database, username } = yield* connection;
    return PgClient.layer({
      host,
      port,
      database,
      username,
      ssl: true,
      // DSQL closes a connection an hour after it opens: replace it before then.
      connectionTTL: "50 minutes",
      password: Effect.flatMap(connection, ({ password }) =>
        password === undefined
          ? Effect.die(new Error("DSQL.Connect gave no token for admin"))
          : Effect.succeed(password),
      ),
    }).pipe(Layer.orDie);
  }),
).pipe(Layer.provide(DSQL.ConnectHttp));
