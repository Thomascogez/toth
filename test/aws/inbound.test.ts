import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer, Schema } from "effect";

import { handleReceipt } from "#/infra/aws/ses/inbound";
import { ReceiptEvent } from "#/infra/aws/ses/receipt-event";
import { Bounces, RawMessages } from "#/infra/aws/ses/receipt-services";
import type { RecipientRejected } from "#/ingest/ingest-mail";
import type { Mail } from "#/models/mail";
import { fakeServices, inbox } from "#test/support/fakes";
import { receiptEventFor } from "./receipt-event";
import type { Verdict } from "./receipt-event";

const raw = (headers: string) =>
  new TextEncoder().encode(`${headers}\r\nSubject: Hi\r\n\r\nHello.\r\n`).buffer;

const eventFor = (
  recipients: ReadonlyArray<string>,
  {
    source = "bounce-sender@example.org",
    ...verdicts
  }: { source?: string; spf?: Verdict; spam?: Verdict; virus?: Verdict } = {},
) =>
  Schema.decodeUnknownSync(ReceiptEvent)(
    receiptEventFor({ sesMessageId: "ses-1", from: source, recipients, verdicts }),
  );

interface Run {
  readonly appended: Array<Mail>;
  readonly bounced: Array<{ id: string; rejected: ReadonlyArray<RecipientRejected> }>;
  reads: number;
}

const setup = (
  options: {
    headers?: string;
    append?: () => Effect.Effect<string>;
  } = {},
) => {
  const run: Run = { appended: [], bounced: [], reads: 0 };
  const layer = Layer.mergeAll(
    fakeServices({
      inboxes: {
        findByAddress: (address) =>
          Effect.succeed(
            `${address.username}@${address.domain}` === `${inbox.username}@${inbox.domain}`
              ? inbox
              : null,
          ),
      },
      attachments: { put: () => Effect.void },
      messages: {
        append: (_inbox, mail) =>
          options.append?.() ??
          Effect.sync(() => {
            run.appended.push(mail);
            return mail.threadId;
          }),
      },
    }),
    Layer.succeed(
      RawMessages,
      RawMessages.of({
        read: () =>
          Effect.sync(() => {
            run.reads += 1;
            return raw(options.headers ?? "From: a@example.org\r\nTo: support@example.com");
          }),
      }),
    ),
    Layer.succeed(
      Bounces,
      Bounces.of({
        bounce: (id, rejected) => Effect.sync(() => void run.bounced.push({ id, rejected })),
      }),
    ),
  );
  return { run, layer };
};

describe("handleReceipt", () => {
  it.effect("should store for the known recipient and bounce only the unknown one", () => {
    const { run, layer } = setup();
    return Effect.gen(function* () {
      const outcome = yield* handleReceipt(eventFor(["support@example.com", "nobody@example.com"]));
      expect(outcome.accepted).toEqual(["support@example.com"]);
      expect(outcome.rejected).toEqual([
        { recipient: "nobody@example.com", reason: "No inbox for nobody@example.com" },
      ]);
      expect(run.appended).toHaveLength(1);
      expect(run.bounced).toHaveLength(1);
      expect(run.bounced[0]?.id).toBe("ses-1");
      expect(run.bounced[0]?.rejected.map((rejected) => rejected.recipient)).toEqual([
        "nobody@example.com",
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("should give a retried event's message the id it had", () => {
    const { run, layer } = setup();
    return Effect.gen(function* () {
      yield* handleReceipt(eventFor(["support@example.com"]));
      yield* handleReceipt(eventFor(["support@example.com"]));
      const [first, retried] = run.appended;
      expect(retried?.id).toBe(first?.id);
    }).pipe(Effect.provide(layer));
  });

  it.effect("should read the raw message once, whatever the number of recipients", () => {
    const { run, layer } = setup();
    return Effect.gen(function* () {
      yield* handleReceipt(eventFor(["support@example.com", "support@example.com"]));
      expect(run.reads).toBe(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("should not bounce when SPF does not pass", () => {
    const { run, layer } = setup();
    return Effect.gen(function* () {
      for (const spf of ["FAIL", "GRAY", null] as const) {
        const outcome = yield* handleReceipt(eventFor(["nobody@example.com"], { spf }));
        expect(outcome.accepted).toEqual([]);
      }
      expect(run.bounced).toEqual([]);
      expect(run.appended).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("should not bounce spam or a virus", () => {
    const { run, layer } = setup();
    return Effect.gen(function* () {
      yield* handleReceipt(eventFor(["nobody@example.com"], { spam: "FAIL" }));
      yield* handleReceipt(eventFor(["nobody@example.com"], { virus: "FAIL" }));
      expect(run.bounced).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("should not bounce a message with a null sender", () => {
    const { run, layer } = setup();
    return Effect.gen(function* () {
      yield* handleReceipt(eventFor(["nobody@example.com"], { source: "" }));
      yield* handleReceipt(eventFor(["nobody@example.com"], { source: "<>" }));
      expect(run.bounced).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("should send no bounce when every recipient is accepted", () => {
    const { run, layer } = setup();
    return Effect.gen(function* () {
      yield* handleReceipt(eventFor(["support@example.com"]));
      expect(run.bounced).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("should let failures other than a rejected recipient escape", () => {
    const { run, layer } = setup({ append: () => Effect.die(new Error("storage is down")) });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(handleReceipt(eventFor(["support@example.com"])));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(run.bounced).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});
