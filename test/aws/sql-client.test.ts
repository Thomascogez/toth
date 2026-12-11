import * as AWS from "@alchemy.run/aws";
import * as Test from "@alchemy.run/test/Vitest";
import { describe, expect } from "@effect/vitest";
import * as Alchemy from "alchemy";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { trustFloci, warmUp } from "./floci";
import SqlClientProbe, { RaceOutcome, WriteOutcome } from "./sql-client-probe";

const Stack = Alchemy.Stack(
  "TothAwsSqlClient",
  { providers: AWS.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    yield* trustFloci;
    const probe = yield* SqlClientProbe;
    return { url: probe.functionUrl };
  }),
);

const { test, beforeAll, deploy } = Test.make({ providers: AWS.providers(), dev: true });

const probe = beforeAll(
  Effect.gen(function* () {
    const { url } = yield* deploy(Stack);
    if (url === undefined) {
      return yield* Effect.die(new Error("The probe Lambda has no function URL"));
    }
    yield* warmUp(new URL(url));
    return url;
  }),
  { timeout: 300_000 },
);

const write = (path: string) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const response = yield* http.execute(HttpClientRequest.post(new URL(path, yield* probe)));
    return yield* HttpClientResponse.schemaBodyJson(WriteOutcome)(response);
  });

const race = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const response = yield* http.execute(HttpClientRequest.post(new URL("/race", yield* probe)));
  return yield* HttpClientResponse.schemaBodyJson(RaceOutcome)(response);
});

describe("SqlClientDsql", () => {
  test(
    "should apply two overlapping writes to one inbox one after the other",
    Effect.gen(function* () {
      const outcome = yield* race;

      // One of the two saw the other's row: neither read around the other.
      expect(outcome).toEqual({ rowsSeen: [0, 1], rowsAfter: 2 });
    }),
  );

  test(
    "should commit a write to an inbox",
    Effect.gen(function* () {
      const outcome = yield* write("/write");

      expect(outcome).toEqual({ committed: true, rowsAfter: 1 });
    }),
  );

  test(
    "should fail a write that commits after a statement failed, keeping none of it",
    Effect.gen(function* () {
      const outcome = yield* write("/write-after-caught-failure");

      expect(outcome).toEqual({ committed: false, rowsAfter: 0 });
    }),
  );
});
