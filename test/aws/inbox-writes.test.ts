import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber } from "effect";
import { SerializationError, SqlError, UniqueViolation } from "effect/sql/SqlError";
import { TestClock } from "effect/testing";

import { retryConflicts } from "#/infra/aws/dsql/inbox-writes";

/** What DSQL answers a transaction that lost a conflict at commit (SQLSTATE 40001). */
const conflict = new SqlError({
  reason: new SerializationError({
    cause: null,
    message: "change conflicts with another transaction",
  }),
});

const duplicate = new SqlError({
  reason: new UniqueViolation({ cause: null, constraint: "inboxes_domain_username_key" }),
});

const writeFailing = (failures: ReadonlyArray<SqlError>) => {
  let attempts = 0;
  return Effect.suspend(() => {
    const failure = failures[attempts];
    attempts += 1;
    return failure === undefined ? Effect.succeed("ok") : Effect.fail(failure);
  });
};

const settle = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.exit(effect));
    yield* TestClock.adjust("1 minute");
    return yield* Fiber.join(fiber);
  });

describe("retryConflicts", () => {
  it.effect("should retry a write that lost a conflict until it commits", () =>
    Effect.gen(function* () {
      const exit = yield* settle(retryConflicts(writeFailing([conflict, conflict])));

      expect(exit).toStrictEqual(Exit.succeed("ok"));
    }),
  );

  it.effect("should give up on a write that keeps losing conflicts", () =>
    Effect.gen(function* () {
      const write = writeFailing(Array.from({ length: 100 }, () => conflict));

      const exit = yield* settle(retryConflicts(write));

      expect(exit).toStrictEqual(Exit.fail(conflict));
    }),
  );

  it.effect("should not retry any other SQL failure", () =>
    Effect.gen(function* () {
      const exit = yield* settle(retryConflicts(writeFailing([duplicate])));

      expect(exit).toStrictEqual(Exit.fail(duplicate));
    }),
  );
});
