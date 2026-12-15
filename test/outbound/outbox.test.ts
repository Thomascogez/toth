import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import type { StoredAttachment } from "#/models/attachment";
import { Inbox } from "#/models/inbox";
import { Mail, MailAddress } from "#/models/mail";
import { Outbox } from "#/outbound/outbox";
import type { NewMessage } from "#/outbound/outbox";
import { uploadsPrefix } from "#/services/attachment-storage";
import { MailSendFailed } from "#/services/mail-sender";
import type { OutgoingMail } from "#/services/mail-sender";
import { MessageNotFound } from "#/services/message-storage";
import { fakeServices, holding, inbox } from "#test/support/fakes";
import type { FakeObject, FakeWorld, Objects } from "#test/support/fakes";

const newMessage: NewMessage = {
  to: ["alice@example.org"],
  cc: ["carol@example.org"],
  bcc: ["dave@example.org"],
  subject: "Plan",
  text: "Hello.",
  html: null,
  attachments: [],
};

const replyBody = { cc: [], bcc: [], text: "Agreed.", html: null, attachments: [] };

const received = (from: string, internetMessageId: string | null = "c@example.org") =>
  new Mail({
    id: "received",
    inboxId: inbox.id,
    threadId: "thread",
    direction: "received",
    from: new MailAddress({ address: from, name: null }),
    to: [new MailAddress({ address: `${inbox.username}@${inbox.domain}`, name: null })],
    cc: [],
    replyTo: [],
    subject: "Plan",
    snippet: "Shall we?",
    receivedAt: new Date(0),
    read: false,
    internetMessageId,
    text: "Shall we?",
    html: null,
    attachments: [],
  });

const accepting = (sent: Array<OutgoingMail>): FakeWorld["sender"] => ({
  send: (mail) =>
    Effect.sync(() => {
      sent.push(mail);
      return { messageId: "sent@mail.example.com" };
    }),
});

interface Appended {
  readonly mail: Mail;
  readonly attachments: ReadonlyArray<StoredAttachment>;
  readonly references: ReadonlyArray<string>;
}

const storing = (
  appended: Array<Appended>,
  options: { original?: Mail; references?: ReadonlyArray<string>; joins?: string } = {},
): FakeWorld["messages"] => ({
  append: (_inbox, mail, attachments, references) =>
    Effect.sync(() => {
      appended.push({ mail, attachments, references });
      return options.joins ?? mail.threadId;
    }),
  get: (stored, messageId) =>
    options.original?.id === messageId
      ? Effect.succeed(options.original)
      : Effect.fail(new MessageNotFound({ inboxId: stored.id, messageId })),
  references: () => Effect.succeed(options.references ?? []),
});

const outboxIn = (world: FakeWorld) => Outbox.layer.pipe(Layer.provide(fakeServices(world)));

/**
 * Uploads `file` as an agent does, to the key of a URL the outbox signs:
 * its upload id, and that key.
 */
const upload = (objects: Objects, file: FakeObject) =>
  Effect.gen(function* () {
    const outbox = yield* Outbox;
    const { uploadId, url } = yield* outbox.uploadUrl(inbox.id, file.mimeType, 60);
    const key = decodeURIComponent(new URL(url).pathname.slice(1));
    objects.set(key, file);
    return { uploadId, key };
  });

const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
const csv = new TextEncoder().encode("total,42\n");

describe("outbox", () => {
  it.effect(
    "should send from the inbox's username on the sending domain, answered at its address",
    () => {
      const sent: Array<OutgoingMail> = [];
      return Effect.gen(function* () {
        const outbox = yield* Outbox;

        yield* outbox.send(inbox.id, newMessage);

        expect(sent).toEqual([
          {
            from: new MailAddress({ address: "support@mail.example.com", name: "Support" }),
            replyTo: new MailAddress({ address: "support@example.com", name: "Support" }),
            to: ["alice@example.org"],
            cc: ["carol@example.org"],
            bcc: ["dave@example.org"],
            subject: "Plan",
            text: "Hello.",
            html: null,
            inReplyTo: null,
            references: [],
            attachments: [],
          },
        ]);
      }).pipe(Effect.provide(outboxIn({ sender: accepting(sent), messages: storing([]) })));
    },
  );

  // A line break in a header would start another header, such as a Bcc.
  it.effect("should send the subject and the inbox's name on one line", () => {
    const sent: Array<OutgoingMail> = [];
    return Effect.gen(function* () {
      const outbox = yield* Outbox;

      const mail = yield* outbox.send(inbox.id, {
        ...newMessage,
        subject: "Plan\r\nBcc: eve@example.org",
      });

      expect(sent).toMatchObject([
        {
          from: { name: "Support Team" },
          replyTo: { name: "Support Team" },
          subject: "Plan Bcc: eve@example.org",
        },
      ]);
      expect(mail.subject).toBe("Plan Bcc: eve@example.org");
    }).pipe(
      Effect.provide(
        outboxIn({
          inbox: new Inbox({
            id: inbox.id,
            domain: inbox.domain,
            username: inbox.username,
            name: "Support\r\nTeam",
            createdAt: inbox.createdAt,
          }),
          sender: accepting(sent),
          messages: storing([]),
        }),
      ),
    );
  });

  it.effect("should return a sent message in the thread storage put it in", () =>
    Effect.gen(function* () {
      const outbox = yield* Outbox;

      const mail = yield* outbox.send(inbox.id, newMessage);

      expect(mail.threadId).toBe("joined");
    }).pipe(
      Effect.provide(
        outboxIn({ sender: accepting([]), messages: storing([], { joins: "joined" }) }),
      ),
    ),
  );

  it.effect("should send a reply to the sender, as Re:, with the conversation's ids", () => {
    const sent: Array<OutgoingMail> = [];
    const appended: Array<Appended> = [];
    const original = received("alice@example.org");
    return Effect.gen(function* () {
      const outbox = yield* Outbox;

      yield* outbox.reply(inbox.id, original.id, replyBody);

      const conversation = ["a@example.org", "b@example.org", "c@example.org"];
      expect(sent).toMatchObject([
        {
          to: ["alice@example.org"],
          subject: "Re: Plan",
          inReplyTo: "c@example.org",
          references: conversation,
        },
      ]);
      expect(appended.map((stored) => stored.references)).toEqual([conversation]);
    }).pipe(
      Effect.provide(
        outboxIn({
          sender: accepting(sent),
          messages: storing(appended, { original, references: ["a@example.org", "b@example.org"] }),
        }),
      ),
    );
  });

  it.effect("should carry only the conversation's ids when the message has no Message-ID", () => {
    const sent: Array<OutgoingMail> = [];
    const original = received("alice@example.org", null);
    return Effect.gen(function* () {
      const outbox = yield* Outbox;

      yield* outbox.reply(inbox.id, original.id, replyBody);

      expect(sent).toMatchObject([{ inReplyTo: null, references: ["a@example.org"] }]);
    }).pipe(
      Effect.provide(
        outboxIn({
          sender: accepting(sent),
          messages: storing([], { original, references: ["a@example.org"] }),
        }),
      ),
    );
  });

  it.effect("should store nothing when the mail service refuses the message", () => {
    const refusal = new MailSendFailed({ code: "E_RECIPIENT_SUPPRESSED", reason: "No." });
    const appended: Array<Appended> = [];
    return Effect.gen(function* () {
      const outbox = yield* Outbox;

      const failure = yield* outbox.send(inbox.id, newMessage).pipe(Effect.flip);

      expect(failure).toEqual(refusal);
      expect(appended).toEqual([]);
    }).pipe(
      Effect.provide(
        outboxIn({ sender: { send: () => Effect.fail(refusal) }, messages: storing(appended) }),
      ),
    );
  });

  it.effect("should report a sent message it could not store, with its Message-ID", () =>
    Effect.gen(function* () {
      const outbox = yield* Outbox;

      const failure = yield* outbox.send(inbox.id, newMessage).pipe(Effect.flip);

      expect(failure).toMatchObject({
        _tag: "MailNotStored",
        inboxId: inbox.id,
        internetMessageId: "sent@mail.example.com",
      });
    }).pipe(
      Effect.provide(
        outboxIn({
          sender: accepting([]),
          messages: { append: () => Effect.die(new Error("The inbox is unavailable")) },
        }),
      ),
    ),
  );

  it.effect("should sign upload URLs for keys the uploads' lifecycle rule deletes", () =>
    Effect.gen(function* () {
      const { key } = yield* upload(new Map(), { mimeType: "application/pdf", content: pdf });

      expect(key.startsWith(uploadsPrefix)).toBe(true);
    }).pipe(Effect.provide(outboxIn({ attachments: holding(new Map()) }))),
  );

  it.effect(
    "should send uploaded files, keep them as the message's attachments, and delete the uploads",
    () => {
      const sent: Array<OutgoingMail> = [];
      const appended: Array<Appended> = [];
      const objects: Objects = new Map();
      return Effect.gen(function* () {
        const outbox = yield* Outbox;
        const report = yield* upload(objects, { mimeType: "application/pdf", content: pdf });
        const figures = yield* upload(objects, { mimeType: "text/csv", content: csv });

        const mail = yield* outbox.send(inbox.id, {
          ...newMessage,
          attachments: [
            { uploadId: report.uploadId, filename: "report.pdf" },
            { uploadId: figures.uploadId, filename: "figures.csv" },
          ],
        });

        expect(sent.map((message) => message.attachments)).toEqual([
          [
            { filename: "report.pdf", mimeType: "application/pdf", content: pdf },
            { filename: "figures.csv", mimeType: "text/csv", content: csv },
          ],
        ]);
        expect(
          mail.attachments.map(({ filename, mimeType, size }) => [filename, mimeType, size]),
        ).toEqual([
          ["figures.csv", "text/csv", csv.byteLength],
          ["report.pdf", "application/pdf", pdf.byteLength],
        ]);
        const stored = appended.flatMap((message) => message.attachments);
        expect(stored.map(({ id }) => id).toSorted()).toEqual(
          mail.attachments.map(({ id }) => id).toSorted(),
        );
        expect(
          stored.map((attachment) => [attachment.filename, objects.get(attachment.key)?.content]),
        ).toEqual(
          expect.arrayContaining([
            ["report.pdf", pdf],
            ["figures.csv", csv],
          ]),
        );
        expect([...objects.keys()].toSorted()).toEqual(stored.map(({ key }) => key).toSorted());
        expect(stored.some(({ key }) => key.startsWith(uploadsPrefix))).toBe(false);
      }).pipe(
        Effect.provide(
          outboxIn({
            sender: accepting(sent),
            messages: storing(appended),
            attachments: holding(objects),
          }),
        ),
      );
    },
  );

  it.effect("should send a reply's uploaded files", () => {
    const sent: Array<OutgoingMail> = [];
    const original = received("alice@example.org");
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const outbox = yield* Outbox;
      const report = yield* upload(objects, { mimeType: "application/pdf", content: pdf });

      const mail = yield* outbox.reply(inbox.id, original.id, {
        ...replyBody,
        attachments: [{ uploadId: report.uploadId, filename: "report.pdf" }],
      });

      expect(sent.map((message) => message.attachments.map((file) => file.filename))).toEqual([
        ["report.pdf"],
      ]);
      expect(mail.attachments.map((file) => file.filename)).toEqual(["report.pdf"]);
    }).pipe(
      Effect.provide(
        outboxIn({
          sender: accepting(sent),
          messages: storing([], { original }),
          attachments: holding(objects),
        }),
      ),
    );
  });

  it.effect("should send nothing for an upload the inbox does not hold, keeping the others", () => {
    const sent: Array<OutgoingMail> = [];
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const outbox = yield* Outbox;
      const report = yield* upload(objects, { mimeType: "application/pdf", content: pdf });
      const missing = crypto.randomUUID();

      const failure = yield* outbox
        .send(inbox.id, {
          ...newMessage,
          attachments: [
            { uploadId: report.uploadId, filename: "report.pdf" },
            { uploadId: missing, filename: "missing.pdf" },
          ],
        })
        .pipe(Effect.flip);

      expect(failure).toMatchObject({
        _tag: "UploadNotFound",
        inboxId: inbox.id,
        uploadId: missing,
      });
      expect(sent).toEqual([]);
      expect(objects.has(report.key)).toBe(true);
    }).pipe(Effect.provide(outboxIn({ sender: accepting(sent), attachments: holding(objects) })));
  });

  it.effect(
    "should send nothing when the files hold more than 18 MiB together, reading no more",
    () => {
      const sent: Array<OutgoingMail> = [];
      const objects: Objects = new Map();
      const loaded: Array<number> = [];
      return Effect.gen(function* () {
        const outbox = yield* Outbox;
        const first = yield* upload(objects, {
          mimeType: "video/mp4",
          content: pdf,
          size: 10 * 1024 * 1024,
        });
        const second = yield* upload(objects, {
          mimeType: "video/mp4",
          content: pdf,
          size: 8 * 1024 * 1024 + 1,
        });

        const failure = yield* outbox
          .send(inbox.id, {
            ...newMessage,
            attachments: [
              { uploadId: first.uploadId, filename: "first.mp4" },
              { uploadId: second.uploadId, filename: "second.mp4" },
            ],
          })
          .pipe(Effect.flip);

        expect(failure).toMatchObject({
          _tag: "AttachmentsTooLarge",
          size: 18 * 1024 * 1024 + 1,
          limit: 18 * 1024 * 1024,
        });
        expect(sent).toEqual([]);
        expect(loaded.reduce((total, size) => total + size, 0)).toBeLessThanOrEqual(
          18 * 1024 * 1024,
        );
      }).pipe(
        Effect.provide(
          outboxIn({ sender: accepting(sent), attachments: holding(objects, loaded) }),
        ),
      );
    },
  );

  // An upload URL takes PUTs until it expires, so a file can change as it is sent.
  it.effect("should send a file uploaded again as it is sent as the outbox checked it", () => {
    const sent: Array<OutgoingMail> = [];
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const outbox = yield* Outbox;
      const report = yield* upload(objects, {
        mimeType: "application/pdf",
        content: pdf,
        next: { mimeType: "application/pdf", content: new Uint8Array(18 * 1024 * 1024 + 1) },
      });

      yield* outbox.send(inbox.id, {
        ...newMessage,
        attachments: [{ uploadId: report.uploadId, filename: "report.pdf" }],
      });

      expect(
        sent.flatMap(({ attachments }) => attachments.map(({ content }) => content.byteLength)),
      ).toEqual([pdf.byteLength]);
    }).pipe(
      Effect.provide(
        outboxIn({ sender: accepting(sent), messages: storing([]), attachments: holding(objects) }),
      ),
    );
  });

  it.effect("should send nothing under a file name whose extension mail services refuse", () => {
    const sent: Array<OutgoingMail> = [];
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const outbox = yield* Outbox;
      const setup = yield* upload(objects, {
        mimeType: "application/octet-stream",
        content: pdf,
      });

      const failure = yield* outbox
        .send(inbox.id, {
          ...newMessage,
          attachments: [{ uploadId: setup.uploadId, filename: "setup.exe" }],
        })
        .pipe(Effect.flip);

      expect(failure).toMatchObject({
        _tag: "AttachmentTypeRefused",
        filename: "setup.exe",
        extension: "exe",
      });
      expect(sent).toEqual([]);
    }).pipe(Effect.provide(outboxIn({ sender: accepting(sent), attachments: holding(objects) })));
  });

  it.effect("should keep the uploads when the mail service refuses the message", () => {
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const outbox = yield* Outbox;
      const report = yield* upload(objects, { mimeType: "application/pdf", content: pdf });

      const failure = yield* outbox
        .send(inbox.id, {
          ...newMessage,
          attachments: [{ uploadId: report.uploadId, filename: "report.pdf" }],
        })
        .pipe(Effect.flip);

      expect(failure).toMatchObject({ _tag: "MailSendFailed" });
      expect([...objects.keys()]).toEqual([report.key]);
    }).pipe(
      Effect.provide(
        outboxIn({
          sender: {
            send: () => Effect.fail(new MailSendFailed({ code: "E_RATE_LIMIT", reason: "Later." })),
          },
          attachments: holding(objects),
        }),
      ),
    );
  });

  it.effect("should delete the uploads of a sent message it could not store", () => {
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const outbox = yield* Outbox;
      const report = yield* upload(objects, { mimeType: "application/pdf", content: pdf });

      const failure = yield* outbox
        .send(inbox.id, {
          ...newMessage,
          attachments: [{ uploadId: report.uploadId, filename: "report.pdf" }],
        })
        .pipe(Effect.flip);

      expect(failure).toMatchObject({ _tag: "MailNotStored" });
      expect(objects.has(report.key)).toBe(false);
    }).pipe(
      Effect.provide(
        outboxIn({
          sender: accepting([]),
          messages: { append: () => Effect.die(new Error("The inbox is unavailable")) },
          attachments: holding(objects),
        }),
      ),
    );
  });

  it.effect("should send nothing in reply to a message that names no address", () => {
    const sent: Array<OutgoingMail> = [];
    const original = received("");
    return Effect.gen(function* () {
      const outbox = yield* Outbox;

      const failure = yield* outbox.reply(inbox.id, original.id, replyBody).pipe(Effect.flip);

      expect(failure).toMatchObject({
        _tag: "NoReplyAddress",
        inboxId: inbox.id,
        messageId: original.id,
      });
      expect(sent).toEqual([]);
    }).pipe(
      Effect.provide(outboxIn({ sender: accepting(sent), messages: storing([], { original }) })),
    );
  });
});
