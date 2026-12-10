import { describe, expect } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { MessageList, MessageSetRead } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { addressOf, createInbox, receive } from "#test/support/fixtures";
import { call, callFailure, callRaw } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

export const messageList = ({ test, connect }: Target) =>
  describe("message_list", () => {
    testRefusals({ test, connect }, MessageList, { inboxId: "inbox" });

    test(
      "should list a delivered message as unread, with its envelope, subject and snippet",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "list");
        const before = Date.now();
        yield* receive(client, deliver, inbox, {
          from: "alice@example.org",
          subject: "Quarterly report",
          text: "The numbers are in.",
        });

        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages).toHaveLength(1);
        expect(page.messages[0]).toMatchObject({
          inboxId: inbox.id,
          from: "alice@example.org",
          to: addressOf(inbox),
          subject: "Quarterly report",
          snippet: "The numbers are in.",
          read: false,
        });
        expect(page.nextCursor).toBeNull();
        expect(page.messages[0]?.receivedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
        expect(page.messages[0]?.receivedAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
      }),
    );

    test(
      "should list a message's attachments with it",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "attached");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Invoice",
          text: "Attached.",
          attachments: [{ filename: "invoice.csv", mimeType: "text/csv", content: "total,42\n" }],
        });

        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages[0]?.attachments).toMatchObject([
          { messageId: summary.id, filename: "invoice.csv", mimeType: "text/csv", size: 9 },
        ]);
      }),
    );

    test(
      "should return an empty page for an inbox without mail",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "empty");

        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages).toEqual([]);
        expect(page.nextCursor).toBeNull();
      }),
    );

    test(
      "should list newest first and continue from the cursor",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "pages");
        for (const subject of ["first", "second", "third"]) {
          yield* receive(client, deliver, inbox, { subject, text: subject });
        }

        const firstPage = yield* call(client, MessageList, { inboxId: inbox.id, limit: 2 });
        const secondPage = yield* call(client, MessageList, {
          inboxId: inbox.id,
          limit: 2,
          cursor: firstPage.nextCursor ?? undefined,
        });

        expect(firstPage.messages.map((message) => message.subject)).toEqual(["third", "second"]);
        expect(firstPage.nextCursor).not.toBeNull();
        expect(secondPage.messages.map((message) => message.subject)).toEqual(["first"]);
        expect(secondPage.nextCursor).toBeNull();
      }),
    );

    test(
      "should list 20 messages per page by default",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "default");
        for (let index = 0; index < 21; index += 1) {
          yield* receive(client, deliver, inbox, { subject: `#${index}`, text: "Hello." });
        }

        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages).toHaveLength(20);
        expect(page.nextCursor).not.toBeNull();
      }),
    );

    test(
      "should list at most 100 messages per page",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "cap");
        for (let index = 0; index < 101; index += 1) {
          yield* receive(client, deliver, inbox, { subject: `#${index}`, text: "Hello." });
        }

        const page = yield* call(client, MessageList, { inboxId: inbox.id, limit: 500 });

        expect(page.messages).toHaveLength(100);
        expect(page.nextCursor).not.toBeNull();
      }),
    );

    test(
      "should send a page as JSON, with ISO 8601 times and a null cursor on the last",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "wire");
        yield* receive(client, deliver, inbox, {
          subject: "Hi",
          text: "Hi",
          attachments: [{ filename: "a.txt", mimeType: "text/plain", content: "a" }],
        });

        const result = yield* callRaw(client, MessageList.name, { inboxId: inbox.id });

        const sent = Schema.decodeUnknownSync(
          Schema.Struct({
            messages: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                inboxId: Schema.String,
                from: Schema.String,
                to: Schema.String,
                subject: Schema.String,
                snippet: Schema.String,
                receivedAt: Schema.String,
                read: Schema.Boolean,
                threadId: Schema.String,
                attachments: Schema.Array(
                  Schema.Struct({
                    id: Schema.String,
                    messageId: Schema.String,
                    filename: Schema.String,
                    mimeType: Schema.String,
                    size: Schema.Number,
                  }),
                ),
              }),
            ),
            nextCursor: Schema.Null,
          }),
        )(result.structuredContent, { onExcessProperty: "error" });
        const receivedAt = sent.messages[0]?.receivedAt ?? "";
        expect(new Date(receivedAt).toISOString()).toBe(receivedAt);
      }),
    );

    test(
      "should list only unread messages with unreadOnly",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "unread");
        const seen = yield* receive(client, deliver, inbox, { subject: "seen", text: "seen" });
        yield* receive(client, deliver, inbox, { subject: "unseen", text: "unseen" });
        yield* call(client, MessageSetRead, { inboxId: inbox.id, messageId: seen.id, read: true });

        const page = yield* call(client, MessageList, { inboxId: inbox.id, unreadOnly: true });

        expect(page.messages.map((message) => message.subject)).toEqual(["unseen"]);
      }),
    );

    test(
      "should return a single message when asked for fewer than one",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "tiny");
        yield* receive(client, deliver, inbox, { subject: "older", text: "older" });
        yield* receive(client, deliver, inbox, { subject: "newer", text: "newer" });

        const page = yield* call(client, MessageList, { inboxId: inbox.id, limit: 0 });

        expect(page.messages.map((message) => message.subject)).toEqual(["newer"]);
        expect(page.nextCursor).not.toBeNull();
      }),
    );

    test(
      "should list only one thread's messages with threadId",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "one-thread");
        const plan = yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });
        yield* receive(client, deliver, inbox, { subject: "Lunch", text: "Noon?" });
        yield* receive(client, deliver, inbox, {
          subject: "Re: Plan",
          text: "Agreed.",
          inReplyTo: "<plan@test.invalid>",
        });

        const page = yield* call(client, MessageList, {
          inboxId: inbox.id,
          threadId: plan.threadId,
        });

        expect(page.messages.map((message) => message.subject)).toEqual(["Re: Plan", "Plan"]);
      }),
    );

    test(
      "should combine threadId with unreadOnly",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "thread-unread");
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
        yield* receive(client, deliver, inbox, { subject: "Lunch", text: "Noon?" });
        yield* call(client, MessageSetRead, { inboxId: inbox.id, messageId: plan.id, read: true });

        const page = yield* call(client, MessageList, {
          inboxId: inbox.id,
          threadId: plan.threadId,
          unreadOnly: true,
        });

        expect(page.messages.map((message) => message.subject)).toEqual(["Re: Plan"]);
      }),
    );

    test(
      "should report a thread id no message has as not found",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "no-thread");
        yield* receive(client, deliver, inbox, { subject: "Hi", text: "Hi" });
        const threadId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageList, { inboxId: inbox.id, threadId });

        expect(failure).toMatchObject({ _tag: "ThreadNotFound", inboxId: inbox.id, threadId });
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageList, { inboxId });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
