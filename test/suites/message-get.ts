import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { MessageGet } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { addressOf, createInbox, receive } from "#test/support/fixtures";
import { call, callFailure, callRaw } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";
import { WireMessage, fromWire } from "#test/support/wire";

export const messageGet = ({ test, connect }: Target) =>
  describe("message_get", () => {
    testRefusals({ test, connect }, MessageGet, { inboxId: "inbox", messageId: "message" });

    test(
      "should return a message with its text and HTML bodies",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "bodies");
        const summary = yield* receive(client, deliver, inbox, {
          from: "alice@example.org",
          subject: "Quarterly report",
          text: "The numbers are in.",
          html: "<p>The numbers are <b>in</b>.</p>",
        });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail).toMatchObject({
          id: summary.id,
          inboxId: inbox.id,
          direction: "received",
          from: { address: "alice@example.org", name: null },
          to: [{ address: addressOf(inbox), name: null }],
          subject: "Quarterly report",
          read: false,
        });
        expect(mail.text?.trim()).toBe("The numbers are in.");
        expect(mail.html).toContain("<p>The numbers are <b>in</b>.</p>");
      }),
    );

    test(
      "should send a message as JSON, with an absent body as null",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "wire");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Plain",
          text: "Plain.",
          attachments: [{ filename: "a.txt", mimeType: "text/plain", content: "a" }],
        });

        const result = yield* callRaw(client, MessageGet.name, {
          inboxId: inbox.id,
          messageId: summary.id,
        });

        const sent = fromWire(WireMessage, result.structuredContent);
        expect(sent).toMatchObject({ id: summary.id, inboxId: inbox.id, html: null });
      }),
    );

    test(
      "should leave the message unread",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "unread");
        const summary = yield* receive(client, deliver, inbox, { subject: "Hi", text: "Hi" });

        yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });
        const again = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(again.read).toBe(false);
      }),
    );

    test(
      "should give a message without a subject a placeholder subject",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "nosubject");
        const summary = yield* receive(client, deliver, inbox, { text: "No subject here." });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.subject).toBe("(no subject)");
      }),
    );

    test(
      "should take the snippet from the start of the text body, on one line",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "snippet");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Long",
          text: `Dear reader,\n\n  the   numbers\tare in. ${"x".repeat(300)}`,
        });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.snippet).toBe(`Dear reader, the numbers are in. ${"x".repeat(167)}`);
      }),
    );

    test(
      "should give a message with only an HTML body the text of its HTML",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "htmltext");
        const html =
          "<style>p { color: red }</style><h1>Your invoice</h1>" +
          '<p>Hello Jane &amp; team,<br>confirm at <a href="https://acme.example/confirm">this link</a>.</p>' +
          '<img src="https://t.example/pixel.gif" alt="">';
        const summary = yield* receive(client, deliver, inbox, { subject: "Invoice", html });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.text).toBe(
          "Your invoice\n\nHello Jane & team,\nconfirm at this link [https://acme.example/confirm].",
        );
        expect(mail.html).toContain(html);
      }),
    );

    test(
      "should take the snippet from the HTML body when there is no text body",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "htmlonly");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Newsletter",
          html: "<h1>Hello</h1><p>there, <b>reader</b></p>",
        });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.snippet).toBe("Hello there, reader");
      }),
    );

    test(
      "should return a message's attachments with their name, type and size",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "single");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Invoice",
          text: "Attached.",
          attachments: [{ filename: "invoice.csv", mimeType: "text/csv", content: "total,42\n" }],
        });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.attachments).toMatchObject([
          { messageId: summary.id, filename: "invoice.csv", mimeType: "text/csv", size: 9 },
        ]);
      }),
    );

    test(
      "should return every attachment of a message, by file name",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "several");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Documents",
          text: "Both attached.",
          attachments: [
            { filename: "notes.txt", mimeType: "text/plain", content: "Sign page 2." },
            { filename: "contract.pdf", mimeType: "application/pdf", content: "%PDF-1.7" },
          ],
        });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.attachments.map((attachment) => attachment.filename)).toEqual([
          "contract.pdf",
          "notes.txt",
        ]);
      }),
    );

    test(
      "should return no attachments for a message without any",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "none");
        yield* receive(client, deliver, inbox, {
          subject: "With a file",
          text: "Attached.",
          attachments: [{ filename: "a.txt", mimeType: "text/plain", content: "a" }],
        });
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Plain",
          text: "Plain.",
        });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.attachments).toEqual([]);
      }),
    );

    test(
      'should name an attachment without a file name "attachment"',
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "nameless");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Data",
          text: "Attached.",
          attachments: [{ mimeType: "application/octet-stream", content: "raw" }],
        });

        const mail = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: summary.id });

        expect(mail.attachments.map((attachment) => attachment.filename)).toEqual(["attachment"]);
      }),
    );

    test(
      "should report an unknown message id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "unknown");
        const messageId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageGet, { inboxId: inbox.id, messageId });

        expect(failure).toMatchObject({ _tag: "MessageNotFound", inboxId: inbox.id, messageId });
      }),
    );

    test(
      "should not find a message through another inbox",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const owner = yield* createInbox(client, "owner");
        const other = yield* createInbox(client, "other");
        const summary = yield* receive(client, deliver, owner, {
          subject: "Private",
          text: "Mine.",
        });

        const failure = yield* callFailure(client, MessageGet, {
          inboxId: other.id,
          messageId: summary.id,
        });

        expect(failure).toMatchObject({ _tag: "MessageNotFound", inboxId: other.id });
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, MessageGet, {
          inboxId,
          messageId: crypto.randomUUID(),
        });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
