import { describe, expect } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { MessageSetRead, ThreadList } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { createInbox, receive } from "#test/support/fixtures";
import { call, callFailure, callInvalid, callRaw } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

export const threadList = ({ test, connect }: Target) =>
  describe("thread_list", () => {
    testRefusals({ test, connect }, ThreadList, { inboxId: "inbox" });

    test(
      "should list a thread with its subject, snippet, counts and last activity",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "summary");
        yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });
        const reply = yield* receive(client, deliver, inbox, {
          subject: "Re: Plan",
          text: "Agreed.",
          inReplyTo: "<plan@test.invalid>",
        });

        const page = yield* call(client, ThreadList, { inboxId: inbox.id });

        expect(page.threads).toHaveLength(1);
        expect(page.threads[0]).toMatchObject({
          id: reply.threadId,
          inboxId: inbox.id,
          subject: "Plan",
          snippet: "Agreed.",
          messageCount: 2,
          unreadCount: 2,
        });
        expect(page.threads[0]?.lastMessageAt).toEqual(reply.receivedAt);
        expect(page.nextCursor).toBeNull();
      }),
    );

    test(
      "should list threads by latest activity, newest first",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "activity");
        yield* receive(client, deliver, inbox, {
          subject: "Alpha",
          text: "First.",
          messageId: "<a@test.invalid>",
        });
        yield* receive(client, deliver, inbox, { subject: "Beta", text: "Second." });
        yield* receive(client, deliver, inbox, {
          subject: "Re: Alpha",
          text: "Back to the first.",
          inReplyTo: "<a@test.invalid>",
        });

        const page = yield* call(client, ThreadList, { inboxId: inbox.id });

        expect(page.threads.map((thread) => thread.subject)).toEqual(["Alpha", "Beta"]);
      }),
    );

    test(
      "should continue from the cursor",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "pages");
        for (const subject of ["First", "Second", "Third"]) {
          yield* receive(client, deliver, inbox, { subject, text: subject });
        }

        const firstPage = yield* call(client, ThreadList, { inboxId: inbox.id, limit: 2 });
        const secondPage = yield* call(client, ThreadList, {
          inboxId: inbox.id,
          limit: 2,
          cursor: firstPage.nextCursor ?? undefined,
        });

        expect(firstPage.threads.map((thread) => thread.subject)).toEqual(["Third", "Second"]);
        expect(firstPage.nextCursor).not.toBeNull();
        expect(secondPage.threads.map((thread) => thread.subject)).toEqual(["First"]);
        expect(secondPage.nextCursor).toBeNull();
      }),
    );

    test(
      "should keep paging after the cursor's thread gets new mail",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "busy");
        yield* receive(client, deliver, inbox, { subject: "Alpha", text: "1" });
        yield* receive(client, deliver, inbox, { subject: "Beta", text: "2" });
        yield* receive(client, deliver, inbox, {
          subject: "Gamma",
          text: "3",
          messageId: "<c@test.invalid>",
        });
        const firstPage = yield* call(client, ThreadList, { inboxId: inbox.id, limit: 1 });

        yield* receive(client, deliver, inbox, {
          subject: "Re: Gamma",
          text: "4",
          inReplyTo: "<c@test.invalid>",
        });
        const secondPage = yield* call(client, ThreadList, {
          inboxId: inbox.id,
          limit: 1,
          cursor: firstPage.nextCursor ?? undefined,
        });

        expect(firstPage.threads.map((thread) => thread.subject)).toEqual(["Gamma"]);
        expect(secondPage.threads.map((thread) => thread.subject)).toEqual(["Beta"]);
      }),
    );

    test(
      "should keep paging after the cursor's thread is merged away",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "merged");
        yield* receive(client, deliver, inbox, {
          subject: "Alpha",
          text: "1",
          messageId: "<a@test.invalid>",
        });
        yield* receive(client, deliver, inbox, { subject: "Beta", text: "2" });
        yield* receive(client, deliver, inbox, {
          subject: "Gamma",
          text: "3",
          messageId: "<c@test.invalid>",
        });
        const firstPage = yield* call(client, ThreadList, { inboxId: inbox.id, limit: 1 });

        yield* receive(client, deliver, inbox, {
          subject: "Re: Alpha and Gamma",
          text: "4",
          references: "<c@test.invalid> <a@test.invalid>",
        });
        const secondPage = yield* call(client, ThreadList, {
          inboxId: inbox.id,
          limit: 1,
          cursor: firstPage.nextCursor ?? undefined,
        });

        expect(firstPage.threads.map((thread) => thread.subject)).toEqual(["Gamma"]);
        expect(secondPage.threads.map((thread) => thread.subject)).toEqual(["Beta"]);
      }),
    );

    test(
      "should list only threads with unread mail with unreadOnly",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "unread");
        const plan = yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });
        yield* receive(client, deliver, inbox, {
          subject: "Re: Plan",
          text: "Agreed.",
          inReplyTo: "<plan@test.invalid>",
        });
        const lunch = yield* receive(client, deliver, inbox, { subject: "Lunch", text: "Noon?" });
        for (const message of [plan, lunch]) {
          yield* call(client, MessageSetRead, {
            inboxId: inbox.id,
            messageId: message.id,
            read: true,
          });
        }

        const page = yield* call(client, ThreadList, { inboxId: inbox.id, unreadOnly: true });

        expect(page.threads).toMatchObject([{ subject: "Plan", messageCount: 2, unreadCount: 1 }]);
      }),
    );

    test(
      "should return an empty page for an inbox without mail",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "empty");

        const page = yield* call(client, ThreadList, { inboxId: inbox.id });

        expect(page.threads).toEqual([]);
        expect(page.nextCursor).toBeNull();
      }),
    );

    test(
      "should send a page as JSON, with ISO 8601 times and the cursor as a string",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "wire");
        yield* receive(client, deliver, inbox, { subject: "First", text: "1" });
        yield* receive(client, deliver, inbox, { subject: "Second", text: "2" });

        const result = yield* callRaw(client, ThreadList.name, { inboxId: inbox.id, limit: 1 });

        const sent = Schema.decodeUnknownSync(
          Schema.Struct({
            threads: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                inboxId: Schema.String,
                subject: Schema.String,
                snippet: Schema.String,
                messageCount: Schema.Number,
                unreadCount: Schema.Number,
                lastMessageAt: Schema.String,
              }),
            ),
            nextCursor: Schema.String,
          }),
        )(result.structuredContent, { onExcessProperty: "error" });
        const lastMessageAt = sent.threads[0]?.lastMessageAt ?? "";
        expect(new Date(lastMessageAt).toISOString()).toBe(lastMessageAt);
      }),
    );

    test(
      "should refuse a cursor it did not issue, naming the field",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "forged");

        const message = yield* callInvalid(client, ThreadList.name, {
          inboxId: inbox.id,
          cursor: "nonsense",
        });

        expect(message).toMatch(/\bcursor\b/u);
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, ThreadList, { inboxId });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
