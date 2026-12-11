import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { InboxCreate, MessageList, MessageSend, ThreadList } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { addressOf, createInbox, freshUsername, receive, threadsOf } from "#test/support/fixtures";
import { call, callFailure, callInvalid } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

export const messageSend = ({ test, connect }: Target) =>
  describe("message_send", () => {
    testRefusals({ test, connect }, MessageSend, {
      inboxId: "inbox",
      to: ["alice@example.org"],
      subject: "Refused",
      text: "Hello.",
    });

    test(
      "should store a sent message from the inbox, read, in a new thread",
      Effect.gen(function* () {
        const { client, sendingDomain } = yield* connect;
        const inbox = yield* createInbox(client, "outbox");

        const sent = yield* call(client, MessageSend, {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          cc: ["carol@example.org"],
          bcc: ["dave@example.org"],
          subject: "Plan",
          text: "Hello.",
        });
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(sent).toMatchObject({
          inboxId: inbox.id,
          direction: "sent",
          from: { address: `${inbox.username}@${sendingDomain}`, name: inbox.name },
          to: [{ address: "alice@example.org", name: null }],
          cc: [{ address: "carol@example.org", name: null }],
          replyTo: [{ address: addressOf(inbox), name: inbox.name }],
          subject: "Plan",
          snippet: "Hello.",
          text: "Hello.",
          html: null,
          read: true,
          attachments: [],
        });
        expect(sent.internetMessageId).toEqual(expect.any(String));
        expect(page.messages.map((message) => [message.id, message.threadId])).toEqual([
          [sent.id, sent.threadId],
        ]);
      }),
    );

    test(
      "should send from an inbox whose name a header must quote or encode",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const names = ['Acme, "Support"', "Équipe"];

        const sent = yield* Effect.forEach(names, (inboxName) =>
          Effect.gen(function* () {
            const inbox = yield* call(client, InboxCreate, {
              username: freshUsername("named"),
              name: inboxName,
            });
            return yield* call(client, MessageSend, {
              inboxId: inbox.id,
              to: ["alice@example.org"],
              subject: "Named",
              text: "Hello.",
            });
          }),
        );

        expect(sent.map((message) => message.from.name)).toEqual(names);
      }),
    );

    test(
      "should list a sent message's thread",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "sentthread");

        const sent = yield* call(client, MessageSend, {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          subject: "Plan",
          html: "<p>Hello.</p>",
        });
        const page = yield* call(client, ThreadList, { inboxId: inbox.id });

        expect(page.threads).toMatchObject([
          { id: sent.threadId, subject: "Plan", messageCount: 1, unreadCount: 0 },
        ]);
      }),
    );

    test(
      "should put a reply to a sent message in its thread",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "answered");
        const sent = yield* call(client, MessageSend, {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          subject: "Plan",
          text: "Hello.",
        });

        yield* receive(client, deliver, inbox, {
          from: "alice@example.org",
          subject: "Re: Plan",
          inReplyTo: `<${sent.internetMessageId}>`,
          text: "Agreed.",
        });

        expect(yield* threadsOf(client, inbox)).toEqual([["Plan", "Re: Plan"]]);
      }),
    );

    test(
      "should refuse a message without text or html, naming them",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "empty");

        const message = yield* callInvalid(client, MessageSend.name, {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          subject: "Empty",
        });

        expect(message).toMatch(/\btext\b.*\bhtml\b/su);
      }),
    );

    test(
      "should refuse an address mail cannot be sent to, naming the field",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "badaddress");

        const message = yield* callInvalid(client, MessageSend.name, {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          cc: ["not an address"],
          subject: "Plan",
          text: "Hello.",
        });

        expect(message).toMatch(/\["cc"\]/u);
      }),
    );

    test(
      "should refuse a message to no one",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "noone");

        const message = yield* callInvalid(client, MessageSend.name, {
          inboxId: inbox.id,
          to: [],
          subject: "Plan",
          text: "Hello.",
        });

        expect(message).toMatch(/\["to"\]/u);
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageSend, {
          inboxId,
          to: ["alice@example.org"],
          subject: "Plan",
          text: "Hello.",
        });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
