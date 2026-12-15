import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { MessageReply, MessageSend } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { createInbox, receive, threadsOf, upload } from "#test/support/fixtures";
import { call, callFailure, callInvalid } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

export const messageReply = ({ test, connect }: Target) =>
  describe("message_reply", () => {
    testRefusals({ test, connect }, MessageReply, {
      inboxId: "inbox",
      messageId: "message",
      text: "Refused.",
    });

    test(
      "should reply to the sender, in the message's thread, with Re:",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "replier");
        const received = yield* receive(client, deliver, inbox, {
          from: "Alice <alice@example.org>",
          messageId: "<plan@test.invalid>",
          subject: "Plan",
          text: "Shall we?",
        });

        const reply = yield* call(client, MessageReply, {
          inboxId: inbox.id,
          messageId: received.id,
          cc: ["carol@example.org"],
          text: "Agreed.",
        });

        expect(reply).toMatchObject({
          direction: "sent",
          threadId: received.threadId,
          to: [{ address: "alice@example.org", name: null }],
          cc: [{ address: "carol@example.org", name: null }],
          subject: "Re: Plan",
          text: "Agreed.",
          read: true,
        });
        expect(yield* threadsOf(client, inbox)).toEqual([["Plan", "Re: Plan"]]);
      }),
    );

    test(
      "should reply to every Reply-To address",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "replyto");
        const received = yield* receive(client, deliver, inbox, {
          from: "alice@example.org",
          replyTo: "Team <team@example.org>, ops@example.org",
          subject: "Incident",
          text: "Help.",
        });

        const reply = yield* call(client, MessageReply, {
          inboxId: inbox.id,
          messageId: received.id,
          text: "On it.",
        });

        expect(reply.to.map((recipient) => recipient.address)).toEqual([
          "team@example.org",
          "ops@example.org",
        ]);
      }),
    );

    test(
      "should keep a subject that already starts with Re:",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "rere");
        const received = yield* receive(client, deliver, inbox, {
          subject: "RE: Plan",
          text: "Shall we?",
        });

        const reply = yield* call(client, MessageReply, {
          inboxId: inbox.id,
          messageId: received.id,
          text: "Agreed.",
        });

        expect(reply.subject).toBe("RE: Plan");
      }),
    );

    test(
      "should follow up a sent message to its recipients",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "followup");
        const sent = yield* call(client, MessageSend, {
          inboxId: inbox.id,
          to: ["alice@example.org", "bob@example.org"],
          subject: "Plan",
          text: "Shall we?",
        });

        const followUp = yield* call(client, MessageReply, {
          inboxId: inbox.id,
          messageId: sent.id,
          text: "Any news?",
        });

        expect(followUp).toMatchObject({
          threadId: sent.threadId,
          to: [
            { address: "alice@example.org", name: null },
            { address: "bob@example.org", name: null },
          ],
          subject: "Re: Plan",
        });
      }),
    );

    test(
      "should reply in the thread of a message without a Message-ID",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "noid");
        const received = yield* receive(client, deliver, inbox, {
          messageId: "<>",
          subject: "Plan",
          text: "Shall we?",
        });

        const reply = yield* call(client, MessageReply, {
          inboxId: inbox.id,
          messageId: received.id,
          text: "Agreed.",
        });

        expect(reply.threadId).toBe(received.threadId);
      }),
    );

    test(
      "should reply with an uploaded file as its attachment",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "reply-file");
        const received = yield* receive(client, deliver, inbox, {
          subject: "Invoice?",
          text: "Could you send it?",
        });
        const uploadId = yield* upload(client, inbox, {
          mimeType: "application/pdf",
          content: "%PDF-1.7",
        });

        const reply = yield* call(client, MessageReply, {
          inboxId: inbox.id,
          messageId: received.id,
          text: "Here it is.",
          attachments: [{ uploadId, filename: "invoice.pdf" }],
        });

        expect(reply.threadId).toBe(received.threadId);
        expect(reply.attachments).toMatchObject([
          { filename: "invoice.pdf", mimeType: "application/pdf", size: 8 },
        ]);
      }),
    );

    test(
      "should refuse a reply without text or html, naming them",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "emptyreply");
        const received = yield* receive(client, deliver, inbox, { subject: "Plan", text: "?" });

        const message = yield* callInvalid(client, MessageReply.name, {
          inboxId: inbox.id,
          messageId: received.id,
        });

        expect(message).toMatch(/\btext\b.*\bhtml\b/su);
      }),
    );

    test(
      "should report an unknown message id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "nomessage");
        const messageId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageReply, {
          inboxId: inbox.id,
          messageId,
          text: "Hello.",
        });

        expect(failure).toMatchObject({ _tag: "MessageNotFound", inboxId: inbox.id, messageId });
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageReply, {
          inboxId,
          messageId: crypto.randomUUID(),
          text: "Hello.",
        });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
