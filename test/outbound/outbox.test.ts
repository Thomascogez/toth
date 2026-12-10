import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { Inbox } from "#/models/inbox";
import { Mail, MailAddress } from "#/models/mail";
import { Outbox } from "#/outbound/outbox";
import type { NewMessage } from "#/outbound/outbox";
import { MailSendFailed } from "#/services/mail-sender";
import type { OutgoingMail } from "#/services/mail-sender";
import { MessageNotFound } from "#/services/message-storage";
import { fakeServices, inbox } from "#test/support/fakes";
import type { FakeWorld } from "#test/support/fakes";

const newMessage: NewMessage = {
  to: ["alice@example.org"],
  cc: ["carol@example.org"],
  bcc: ["dave@example.org"],
  subject: "Plan",
  text: "Hello.",
  html: null,
};

const replyBody = { cc: [], bcc: [], text: "Agreed.", html: null };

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
  readonly references: ReadonlyArray<string>;
}

/**
 * Storage holding `original`, stored with `references`, that records what is
 * appended in `appended` and puts it in the thread `joins`, else its own.
 */
const storing = (
  appended: Array<Appended>,
  options: { original?: Mail; references?: ReadonlyArray<string>; joins?: string } = {},
): FakeWorld["messages"] => ({
  append: (_inbox, mail, _attachments, references) =>
    Effect.sync(() => {
      appended.push({ mail, references });
      return options.joins ?? mail.threadId;
    }),
  get: (stored, messageId) =>
    options.original?.id === messageId
      ? Effect.succeed(options.original)
      : Effect.fail(new MessageNotFound({ inboxId: stored.id, messageId })),
  references: () => Effect.succeed(options.references ?? []),
});

const outboxIn = (world: FakeWorld) => Outbox.layer.pipe(Layer.provide(fakeServices(world)));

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

      expect(failure).toBe(refusal);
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
