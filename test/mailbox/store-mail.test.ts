import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import { MailStore } from "#/mailbox/store-mail";
import type { MessageFile } from "#/mailbox/store-mail";
import type { Mail } from "#/models/mail";
import { MailAddress } from "#/models/mail";
import { MessageNotFound } from "#/services/message-storage";
import { fakeServices, holding, inbox } from "#test/support/fakes";
import type { FakeWorld, Objects } from "#test/support/fakes";

const message: Omit<Mail, "attachments"> = {
  id: "message",
  inboxId: inbox.id,
  threadId: "thread",
  direction: "received",
  from: new MailAddress({ address: "alice@example.org", name: null }),
  to: [new MailAddress({ address: `${inbox.username}@${inbox.domain}`, name: null })],
  cc: [],
  replyTo: [],
  subject: "Plan",
  snippet: "Attached.",
  receivedAt: new Date(0),
  read: false,
  internetMessageId: "plan@example.org",
  text: "Attached.",
  html: null,
};

const files: ReadonlyArray<MessageFile> = [
  { id: "report", filename: "report.pdf", mimeType: "application/pdf", content: new Uint8Array(6) },
  { id: "figures", filename: "figures.csv", mimeType: "text/csv", content: new Uint8Array(9) },
];

const unavailable = Effect.die(new Error("The inbox is unavailable"));

/** Message storage that holds `stored`, and fails every append after doing what `onAppend` does. */
const failing = (stored: Array<Mail>, onAppend: (mail: Mail) => void): FakeWorld["messages"] => ({
  append: (_inbox, mail) =>
    Effect.sync(() => {
      onAppend(mail);
    }).pipe(Effect.andThen(unavailable)),
  get: (_inbox, messageId) => {
    const mail = stored.find(({ id }) => id === messageId);
    return mail === undefined
      ? Effect.fail(new MessageNotFound({ inboxId: inbox.id, messageId }))
      : Effect.succeed(mail);
  },
});

const storeIn = (world: FakeWorld) =>
  Effect.gen(function* () {
    const storeMail = yield* MailStore;
    return yield* storeMail(inbox, message, files, []).pipe(Effect.exit);
  }).pipe(Effect.provide(fakeServices(world)));

describe("storing mail", () => {
  it.effect("should leave none of its files behind when the inbox could not store it", () => {
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const exit = yield* storeIn({
        messages: failing([], () => {}),
        attachments: holding(objects),
      });

      expect(Exit.isFailure(exit)).toBe(true);
      expect([...objects.keys()]).toEqual([]);
    });
  });

  // A failure can come after storage committed the message, as when its answer is lost.
  it.effect("should keep the files of a message stored before its storage failed", () => {
    const objects: Objects = new Map();
    const stored: Array<Mail> = [];
    return Effect.gen(function* () {
      const exit = yield* storeIn({
        messages: failing(stored, (mail) => {
          stored.push(mail);
        }),
        attachments: holding(objects),
      });

      expect(Exit.isFailure(exit)).toBe(true);
      expect(stored).toHaveLength(1);
      expect(objects.size).toBe(files.length);
    });
  });

  it.effect("should leave none of its files behind when storing one of them fails", () => {
    const objects: Objects = new Map();
    return Effect.gen(function* () {
      const exit = yield* storeIn({
        messages: failing([], () => {}),
        attachments: {
          ...holding(objects),
          put: (attachment, content) =>
            objects.size === 0
              ? Effect.sync(() => {
                  objects.set(attachment.key, { mimeType: attachment.mimeType, content });
                })
              : unavailable,
        },
      });

      expect(Exit.isFailure(exit)).toBe(true);
      expect([...objects.keys()]).toEqual([]);
    });
  });
});
