import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { MessageList } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { addressOf, createInbox, freshUsername, receive, threadsOf } from "#test/support/fixtures";
import { call, callFailure } from "#test/support/mcp";

export const inboundMail = ({ test, connect }: Target) =>
  describe("inbound mail", () => {
    test(
      "should deliver mail whose recipient domain is in upper case",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "shout");

        const delivery = yield* deliver({
          from: "sender@example.org",
          to: `${inbox.username}@${inbox.domain.toUpperCase()}`,
          subject: "Loud",
          text: "Hello.",
        });
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(delivery).toEqual({ accepted: true });
        expect(page.messages.map((message) => message.subject)).toEqual(["Loud"]);
      }),
    );

    test(
      "should bounce mail to an inbox's username on another domain",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "elsewhere");
        const address = `${inbox.username}@example.org`;

        const delivery = yield* deliver({
          from: "sender@example.org",
          to: address,
          subject: "Wrong domain",
          text: "Hello.",
        });
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(delivery).toEqual({ accepted: false, reason: `No inbox for ${address}` });
        expect(page.messages).toEqual([]);
      }),
    );

    test(
      "should route by the envelope recipient, as for Bcc'd mail",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "blind");

        const delivery = yield* deliver({
          from: "sender@example.org",
          to: "someone-else@example.net",
          envelope: { to: addressOf(inbox) },
          subject: "Blind copy",
          text: "Hello.",
        });
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(delivery).toEqual({ accepted: true });
        expect(page.messages).toHaveLength(1);
        expect(page.messages[0]).toMatchObject({
          subject: "Blind copy",
          to: [{ address: "someone-else@example.net", name: null }],
        });
      }),
    );

    test(
      "should take the sender from the From header, not the envelope",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "sender");

        yield* deliver({
          from: "Alice <alice@example.org>",
          to: addressOf(inbox),
          envelope: { from: "bounces@mailer.example.net" },
          subject: "Newsletter",
          text: "Hello.",
        });
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages.map((message) => message.from)).toEqual([
          { address: "alice@example.org", name: "Alice" },
        ]);
      }),
    );

    test(
      "should take the sender from the envelope when the message has no From header",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "anonymous");

        yield* deliver({
          from: null,
          to: addressOf(inbox),
          envelope: { from: "bounces@mailer.example.net" },
          subject: "Anonymous",
          text: "Hello.",
        });
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages.map((message) => message.from)).toEqual([
          { address: "bounces@mailer.example.net", name: null },
        ]);
      }),
    );

    test(
      "should keep the To, Cc and Reply-To addresses",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "headers");

        yield* deliver({
          from: "alice@example.org",
          to: `Bob <bob@example.org>, <${addressOf(inbox)}>`,
          envelope: { to: addressOf(inbox) },
          cc: "carol@example.org",
          replyTo: "Team <team@example.org>",
          subject: "Plan",
          text: "Hello.",
        });
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages[0]).toMatchObject({
          to: [
            { address: "bob@example.org", name: "Bob" },
            { address: addressOf(inbox), name: null },
          ],
          cc: [{ address: "carol@example.org", name: null }],
          replyTo: [{ address: "team@example.org", name: "Team" }],
        });
      }),
    );

    test(
      "should flatten an address group in Cc",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "group");

        const message = yield* receive(client, deliver, inbox, {
          cc: "Team: a@example.org, b@example.org;",
          subject: "Group",
          text: "Hello.",
        });

        expect(message.cc).toEqual([
          { address: "a@example.org", name: null },
          { address: "b@example.org", name: null },
        ]);
      }),
    );

    test(
      "should mark received mail as received, with its Message-ID",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "received");

        const message = yield* receive(client, deliver, inbox, {
          messageId: "<hello@test.invalid>",
          subject: "Hello",
          text: "Hello.",
        });

        expect(message).toMatchObject({
          direction: "received",
          internetMessageId: "hello@test.invalid",
          replyTo: [],
        });
      }),
    );

    test(
      "should bounce mail to an address no inbox can have",
      Effect.gen(function* () {
        const { deliver, mailDomain } = yield* connect;

        const delivery = yield* deliver({
          from: "sender@example.org",
          to: `@${mailDomain}`,
          subject: "Nobody",
          text: "Hello?",
        });

        expect(delivery).toEqual({ accepted: false, reason: "Invalid recipient address" });
      }),
    );

    test(
      "should bounce mail to an address with no inbox, with the reason",
      Effect.gen(function* () {
        const { deliver, mailDomain } = yield* connect;
        const address = `${freshUsername("nobody")}@${mailDomain}`;

        const delivery = yield* deliver({
          from: "sender@example.org",
          to: address,
          subject: "Anyone there?",
          text: "Hello?",
        });

        expect(delivery).toEqual({ accepted: false, reason: `No inbox for ${address}` });
      }),
    );

    test(
      "should put a reply naming its parent in In-Reply-To in the parent's thread",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "in-reply-to");
        yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });
        yield* receive(client, deliver, inbox, {
          subject: "Re: Plan",
          text: "Agreed.",
          inReplyTo: "<plan@test.invalid>",
        });

        expect(yield* threadsOf(client, inbox)).toEqual([["Plan", "Re: Plan"]]);
      }),
    );

    test(
      "should put a reply naming its parent only in References in the parent's thread",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "references");
        yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });
        yield* receive(client, deliver, inbox, {
          subject: "Re: Plan",
          text: "Agreed.",
          references: "<plan@test.invalid>",
        });

        expect(yield* threadsOf(client, inbox)).toEqual([["Plan", "Re: Plan"]]);
      }),
    );

    test(
      "should put a parent delivered after its reply in the reply's thread",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "late-parent");
        yield* receive(client, deliver, inbox, {
          subject: "Re: Plan",
          text: "Agreed.",
          inReplyTo: "<plan@test.invalid>",
        });
        yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });

        expect(yield* threadsOf(client, inbox)).toEqual([["Plan", "Re: Plan"]]);
      }),
    );

    test(
      "should merge the threads a message links into the older one",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "merge");
        const alpha = yield* receive(client, deliver, inbox, {
          subject: "Alpha",
          text: "First.",
          messageId: "<a@test.invalid>",
        });
        const beta = yield* receive(client, deliver, inbox, {
          subject: "Beta",
          text: "Second.",
          messageId: "<b@test.invalid>",
        });
        yield* receive(client, deliver, inbox, {
          subject: "Both",
          text: "Answering both.",
          references: "<a@test.invalid> <b@test.invalid>",
        });

        const page = yield* call(client, MessageList, { inboxId: inbox.id });
        const mergedAway = yield* callFailure(client, MessageList, {
          inboxId: inbox.id,
          threadId: beta.threadId,
        });

        expect(beta.threadId).not.toBe(alpha.threadId);
        expect(page.messages.map((message) => message.threadId)).toEqual([
          alpha.threadId,
          alpha.threadId,
          alpha.threadId,
        ]);
        expect(mergedAway).toMatchObject({
          _tag: "ThreadNotFound",
          inboxId: inbox.id,
          threadId: beta.threadId,
        });
      }),
    );

    test(
      "should start a new thread for a message with the same subject and no reference",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "same-subject");
        yield* receive(client, deliver, inbox, { subject: "Question", text: "First." });
        yield* receive(client, deliver, inbox, { subject: "Question", text: "Second." });

        expect(yield* threadsOf(client, inbox)).toEqual([["Question"], ["Question"]]);
      }),
    );

    test(
      "should start a new thread for a reply to a message the inbox never received",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "orphan");
        yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });
        yield* receive(client, deliver, inbox, {
          subject: "Re: Other",
          text: "Agreed.",
          inReplyTo: "<other@test.invalid>",
        });

        expect(yield* threadsOf(client, inbox)).toEqual([["Plan"], ["Re: Other"]]);
      }),
    );

    test(
      "should not thread a reply with a message of another inbox",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const owner = yield* createInbox(client, "owner");
        const other = yield* createInbox(client, "other");
        const original = yield* receive(client, deliver, owner, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<plan@test.invalid>",
        });
        const reply = yield* receive(client, deliver, other, {
          subject: "Re: Plan",
          text: "Agreed.",
          inReplyTo: "<plan@test.invalid>",
        });

        expect(reply.threadId).not.toBe(original.threadId);
      }),
    );

    // Cloudflare caps a query's bound parameters at 100.
    test(
      "should thread a reply whose References names 150 messages",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "long-thread");
        yield* receive(client, deliver, inbox, {
          subject: "Plan",
          text: "Shall we?",
          messageId: "<parent@test.invalid>",
        });
        const ancestors = Array.from({ length: 149 }, (_, index) => `<m${index}@test.invalid>`);

        yield* receive(client, deliver, inbox, {
          subject: "Re: Plan",
          text: "Agreed.",
          references: [...ancestors, "<parent@test.invalid>"].join("\r\n "),
        });

        expect(yield* threadsOf(client, inbox)).toEqual([["Plan", "Re: Plan"]]);
      }),
    );

    test(
      "should find ids in a commented In-Reply-To and a folded References",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "commented");
        yield* receive(client, deliver, inbox, {
          subject: "Alpha",
          text: "First.",
          messageId: "<a@test.invalid>",
        });
        yield* receive(client, deliver, inbox, {
          subject: "Beta",
          text: "Second.",
          messageId: "<b@test.invalid>",
        });

        yield* receive(client, deliver, inbox, {
          subject: "Both",
          text: "Answering both.",
          inReplyTo: "<a@test.invalid> (Alice's message of Monday)",
          references: "<x@test.invalid>\r\n <b@test.invalid>",
        });

        expect(yield* threadsOf(client, inbox)).toEqual([["Alpha", "Beta", "Both"]]);
      }),
    );

    test(
      "should keep a message delivered twice in one thread",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "twice");
        const message = { subject: "Twice", text: "Hello.", messageId: "<twice@test.invalid>" };
        yield* receive(client, deliver, inbox, message);
        yield* receive(client, deliver, inbox, message);

        expect(yield* threadsOf(client, inbox)).toEqual([["Twice", "Twice"]]);
      }),
    );

    test(
      "should give each message with an empty Message-ID a thread of its own",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "anonymous");
        yield* receive(client, deliver, inbox, { subject: "First", text: "1", messageId: "<>" });
        yield* receive(client, deliver, inbox, { subject: "Second", text: "2", messageId: "<>" });

        expect(yield* threadsOf(client, inbox)).toEqual([["First"], ["Second"]]);
      }),
    );
  });
