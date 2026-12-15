import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import {
  AttachmentDownloadUrl,
  InboxCreate,
  MessageGet,
  MessageList,
  MessageSend,
  ThreadList,
} from "#/mcp/tools";
import { maxAttachmentBytes } from "#/services/mail-sender";
import type { Target } from "#test/support/deployment";
import {
  addressOf,
  createInbox,
  downloaded,
  freshUsername,
  receive,
  threadsOf,
  upload,
} from "#test/support/fixtures";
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
      "should send uploaded files as the message's attachments, served back unchanged",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "files");
        const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x0d, 0x0a]);
        const report = yield* upload(client, inbox, { mimeType: "application/pdf", content: pdf });
        const figures = yield* upload(client, inbox, { mimeType: "text/csv", content: "a,b\n" });

        const sent = yield* call(client, MessageSend, {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          subject: "Files",
          text: "Attached.",
          attachments: [
            { uploadId: report, filename: "report (été).pdf" },
            { uploadId: figures, filename: "figures.csv" },
          ],
        });
        const read = yield* call(client, MessageGet, { inboxId: inbox.id, messageId: sent.id });
        const served = yield* Effect.forEach(read.attachments, (attachment) =>
          call(client, AttachmentDownloadUrl, {
            inboxId: inbox.id,
            messageId: sent.id,
            attachmentId: attachment.id,
          }).pipe(Effect.flatMap(({ url }) => downloaded(url))),
        );

        const listed = [
          { filename: "figures.csv", mimeType: "text/csv", size: 4 },
          { filename: "report (été).pdf", mimeType: "application/pdf", size: pdf.byteLength },
        ];
        expect(sent.attachments).toMatchObject(listed);
        expect(read.attachments).toEqual(sent.attachments);
        expect(served).toEqual([new TextEncoder().encode("a,b\n"), pdf]);
      }),
    );

    test(
      "should send an upload once: the message that sends it deletes it",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "once");
        const uploadId = yield* upload(client, inbox, { mimeType: "text/plain", content: "once" });
        const message = {
          inboxId: inbox.id,
          to: ["alice@example.org"] as const,
          subject: "Once",
          text: "Attached.",
          attachments: [{ uploadId, filename: "once.txt" }],
        };

        yield* call(client, MessageSend, message);
        const failure = yield* callFailure(client, MessageSend, message);

        expect(failure).toMatchObject({ _tag: "UploadNotFound", inboxId: inbox.id, uploadId });
      }),
    );

    test(
      "should not send another inbox's upload",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const owner = yield* createInbox(client, "uploader");
        const other = yield* createInbox(client, "borrower");
        const uploadId = yield* upload(client, owner, { mimeType: "text/plain", content: "mine" });

        const failure = yield* callFailure(client, MessageSend, {
          inboxId: other.id,
          to: ["alice@example.org"],
          subject: "Borrowed",
          text: "Attached.",
          attachments: [{ uploadId, filename: "mine.txt" }],
        });

        expect(failure).toMatchObject({ _tag: "UploadNotFound", inboxId: other.id, uploadId });
      }),
    );

    test(
      "should refuse a file whose extension mail services refuse, keeping its upload",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "refused");
        const uploadId = yield* upload(client, inbox, { mimeType: "text/plain", content: "run" });
        const message = {
          inboxId: inbox.id,
          to: ["alice@example.org"] as const,
          subject: "Setup",
          text: "Attached.",
        };

        const failure = yield* callFailure(client, MessageSend, {
          ...message,
          attachments: [{ uploadId, filename: "setup.exe" }],
        });
        const sent = yield* call(client, MessageSend, {
          ...message,
          attachments: [{ uploadId, filename: "setup.txt" }],
        });

        expect(failure).toMatchObject({
          _tag: "AttachmentTypeRefused",
          filename: "setup.exe",
          extension: "exe",
        });
        expect(sent.attachments.map((attachment) => attachment.filename)).toEqual(["setup.txt"]);
      }),
    );

    test(
      "should refuse files that hold more than 18 MiB together, with their size",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "large");
        const figures = yield* upload(client, inbox, { mimeType: "text/csv", content: "a,b\n" });
        const video = yield* upload(client, inbox, {
          mimeType: "video/mp4",
          content: new Uint8Array(maxAttachmentBytes),
        });

        const failure = yield* callFailure(client, MessageSend, {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          subject: "Footage",
          text: "Attached.",
          attachments: [
            { uploadId: figures, filename: "figures.csv" },
            { uploadId: video, filename: "footage.mp4" },
          ],
        });

        expect(failure).toMatchObject({
          _tag: "AttachmentsTooLarge",
          size: maxAttachmentBytes + 4,
          limit: maxAttachmentBytes,
        });
      }),
    );

    test(
      "should refuse more than 32 files, or an upload id that is not one, naming the field",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "many");
        const message = {
          inboxId: inbox.id,
          to: ["alice@example.org"],
          subject: "Many",
          text: "Attached.",
        };

        const tooMany = yield* callInvalid(client, MessageSend.name, {
          ...message,
          attachments: Array.from({ length: 33 }, (_, index) => ({
            uploadId: crypto.randomUUID(),
            filename: `${index}.txt`,
          })),
        });
        const notAnId = yield* callInvalid(client, MessageSend.name, {
          ...message,
          attachments: [{ uploadId: "../attachments/other", filename: "other.txt" }],
        });

        expect(tooMany).toMatch(/\["attachments"\]/u);
        expect(notAnId).toMatch(/\["attachments"\]\[0\]\["uploadId"\]/u);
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
