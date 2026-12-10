import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { InboxCreate, InboxList } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { createInbox, freshUsername } from "#test/support/fixtures";
import { call, callFailure } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

export const inboxList = ({ test, connect }: Target) =>
  describe("inbox_list", () => {
    testRefusals({ test, connect }, InboxList, {});

    test(
      "should list every created inbox",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const sales = yield* createInbox(client, "sales");
        const billing = yield* createInbox(client, "billing");

        const inboxes = yield* call(client, InboxList, {});

        expect(inboxes).toContainEqual(sales);
        expect(inboxes).toContainEqual(billing);
      }),
    );

    test(
      "should list an address once after a refused duplicate",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const username = freshUsername("once");
        yield* call(client, InboxCreate, { username, name: "Original" });
        yield* callFailure(client, InboxCreate, {
          username,
          name: "Duplicate",
        });

        const inboxes = yield* call(client, InboxList, {});

        const matching = inboxes.filter((inbox) => inbox.username === username);
        expect(matching).toHaveLength(1);
        expect(matching[0]).toMatchObject({ name: "Original" });
      }),
    );
  });
