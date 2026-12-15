import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { InboxCreate } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { clockLeeway, freshUsername } from "#test/support/fixtures";
import { call, callFailure, callInvalid, callRaw } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";
import { WireInbox, fromWire } from "#test/support/wire";

export const inboxCreate = ({ test, connect }: Target) =>
  describe("inbox_create", () => {
    testRefusals({ test, connect }, InboxCreate, {
      username: freshUsername("refused"),
      name: "Refused",
    });

    test(
      "should create an inbox on the deployment's domain",
      Effect.gen(function* () {
        const { client, mailDomain } = yield* connect;
        const username = freshUsername("support");
        const before = Date.now();

        const inbox = yield* call(client, InboxCreate, {
          username,
          name: "Support",
        });

        expect(inbox).toMatchObject({ domain: mailDomain, username, name: "Support" });
        expect(inbox.createdAt.getTime()).toBeGreaterThanOrEqual(before - clockLeeway * 1000);
        expect(inbox.createdAt.getTime()).toBeLessThanOrEqual(Date.now() + clockLeeway * 1000);
      }),
    );

    test(
      "should send the inbox as JSON, with its creation time in ISO 8601",
      Effect.gen(function* () {
        const { client, mailDomain } = yield* connect;
        const username = freshUsername("wire");

        const result = yield* callRaw(client, InboxCreate.name, {
          username,
          name: "Wire",
        });

        const sent = fromWire(WireInbox, result.structuredContent);
        expect(sent).toMatchObject({ domain: mailDomain, username, name: "Wire" });
      }),
    );

    test(
      "should refuse an address that already has an inbox",
      Effect.gen(function* () {
        const { client, mailDomain } = yield* connect;
        const username = freshUsername("taken");
        yield* call(client, InboxCreate, { username, name: "Original" });

        const failure = yield* callFailure(client, InboxCreate, {
          username,
          name: "Duplicate",
        });

        expect(failure).toMatchObject({
          _tag: "InboxAlreadyExists",
          domain: mailDomain,
          username,
        });
      }),
    );

    test(
      "should refuse a call without a name, naming the missing field",
      Effect.gen(function* () {
        const { client } = yield* connect;

        const message = yield* callInvalid(client, InboxCreate.name, {
          username: freshUsername("nameless"),
        });

        expect(message).toMatch(/\["name"\]/u);
      }),
    );

    test(
      "should refuse a username mail cannot be addressed to, naming the field",
      Effect.gen(function* () {
        const { client } = yield* connect;

        const message = yield* callInvalid(client, InboxCreate.name, {
          username: `${freshUsername("two")} words`,
          name: "Spaced",
        });

        expect(message).toMatch(/\["username"\]/u);
      }),
    );
  });
