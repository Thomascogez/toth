import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { MessageGet, MessageList, MessageSetRead } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { createInbox, receive } from "#test/support/fixtures";
import { call, callFailure } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

export const messageSetRead = ({ test, connect }: Target) =>
  describe("message_set_read", () => {
    testRefusals({ test, connect }, MessageSetRead, {
      inboxId: "inbox",
      messageId: "message",
      read: true,
    });

    test(
      "should mark a message read",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "read");
        const summary = yield* receive(client, deliver, inbox, { subject: "Hi", text: "Hi" });

        const updated = yield* call(client, MessageSetRead, {
          inboxId: inbox.id,
          messageId: summary.id,
          read: true,
        });
        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(updated).toMatchObject({ id: summary.id, subject: "Hi", read: true });
        expect(mail.read).toBe(true);
      }),
    );

    test(
      "should mark a read message unread again",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "reread");
        const summary = yield* receive(client, deliver, inbox, { subject: "Hi", text: "Hi" });
        yield* call(client, MessageSetRead, {
          inboxId: inbox.id,
          messageId: summary.id,
          read: true,
        });

        const updated = yield* call(client, MessageSetRead, {
          inboxId: inbox.id,
          messageId: summary.id,
          read: false,
        });
        const unread = yield* call(client, MessageList, { inboxId: inbox.id, unreadOnly: true });

        expect(updated.read).toBe(false);
        expect(unread.messages.map((message) => message.id)).toEqual([summary.id]);
      }),
    );

    test(
      "should leave the inbox's other messages unread",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "others");
        const target = yield* receive(client, deliver, inbox, {
          subject: "target",
          text: "target",
        });
        const bystander = yield* receive(client, deliver, inbox, {
          subject: "bystander",
          text: "bystander",
        });

        yield* call(client, MessageSetRead, {
          inboxId: inbox.id,
          messageId: target.id,
          read: true,
        });
        const mail = yield* call(client, MessageGet, {
          inboxId: inbox.id,
          messageId: bystander.id,
        });

        expect(mail.read).toBe(false);
      }),
    );

    test(
      "should report an unknown message id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "unknown");
        const messageId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageSetRead, {
          inboxId: inbox.id,
          messageId,
          read: true,
        });

        expect(failure).toMatchObject({ _tag: "MessageNotFound", inboxId: inbox.id, messageId });
      }),
    );

    test(
      "should not mark a message read through another inbox",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const owner = yield* createInbox(client, "owner");
        const other = yield* createInbox(client, "other");
        const summary = yield* receive(client, deliver, owner, {
          subject: "Private",
          text: "Mine.",
        });

        const failure = yield* callFailure(client, MessageSetRead, {
          inboxId: other.id,
          messageId: summary.id,
          read: true,
        });
        const mail = yield* call(client, MessageGet, { inboxId: owner.id, messageId: summary.id });

        expect(failure).toMatchObject({ _tag: "MessageNotFound", inboxId: other.id });
        expect(mail.read).toBe(false);
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageSetRead, {
          inboxId,
          messageId: crypto.randomUUID(),
          read: true,
        });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
