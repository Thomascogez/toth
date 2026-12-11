import * as Lambda from "@alchemy.run/aws/Lambda";
import { Effect, Schema } from "effect";

import { ingestMail } from "#/ingest/ingest-mail";
import type { RecipientRejected } from "#/ingest/ingest-mail";
import type { AttachmentStorage } from "#/services/attachment-storage";
import type { InboxStorage } from "#/services/inbox-storage";
import type { MessageStorage } from "#/services/message-storage";
import { ReceiptEvent } from "./receipt-event";
import { Bounces, RawMessages } from "./receipt-services";

type ReceiptServices = InboxStorage | MessageStorage | AttachmentStorage | RawMessages | Bounces;

export const ReceiptOutcome = Schema.Struct({
  accepted: Schema.Array(Schema.String),
  rejected: Schema.Array(Schema.Struct({ recipient: Schema.String, reason: Schema.String })),
});
export type ReceiptOutcome = typeof ReceiptOutcome.Type;

/**
 * Why a bounce for an unknown recipient would do harm, or `null` when it is
 * safe: SES has accepted the mail, so the envelope sender is whatever the
 * sending server claimed, and a bounce to a forged sender is backscatter that
 * costs the account its SES reputation. A null reverse-path (RFC 5321)
 * takes no bounce.
 */
const bounceRefusal = ({ mail, receipt }: ReceiptEvent["Records"][0]["ses"]) => {
  if (mail.source === "" || mail.source === "<>") {
    return "the envelope sender is null";
  }
  if (receipt.spfVerdict?.status !== "PASS") {
    return "the sender's SPF check did not pass";
  }
  if (receipt.spamVerdict?.status === "FAIL") {
    return "the message is spam";
  }
  if (receipt.virusVerdict?.status === "FAIL") {
    return "the message has a virus";
  }
  return null;
};

/**
 * Any failure other than an unknown recipient escapes, so Lambda retries the
 * event; a recipient's message stored before it is not stored again.
 */
export const handleReceipt = Effect.fn("handleReceipt")(function* (
  receiptEvent: ReceiptEvent,
): Effect.fn.Return<ReceiptOutcome, never, ReceiptServices> {
  const rawMessages = yield* RawMessages;
  const bounces = yield* Bounces;

  const { ses } = receiptEvent.Records[0];
  const { mail, receipt } = ses;
  const raw = yield* Effect.cached(rawMessages.read(mail.messageId));

  const accepted: Array<string> = [];
  const rejected: Array<RecipientRejected> = [];

  for (const recipient of receipt.recipients) {
    const outcome = yield* ingestMail({
      deliveryId: `${mail.messageId}/${recipient}`,
      from: mail.source,
      to: recipient,
      raw,
    }).pipe(Effect.as(null), Effect.catchTag("RecipientRejected", Effect.succeed));
    if (outcome === null) {
      accepted.push(recipient);
    } else {
      rejected.push(outcome);
    }
  }

  if (rejected.length > 0) {
    const refusal = bounceRefusal(ses);
    if (refusal === null) {
      yield* bounces.bounce(mail.messageId, rejected);
    } else {
      yield* Effect.logInfo(`No bounce for ${rejected.length} unknown recipient(s): ${refusal}`);
    }
  }
  return {
    accepted,
    rejected: rejected.map(({ recipient, reason }) => ({ recipient, reason })),
  };
});

const isReceiptEvent = Schema.is(
  Schema.Struct({
    Records: Schema.TupleWithRest(
      Schema.Tuple([Schema.Struct({ eventSource: Schema.Literal("aws:ses") })]),
      [Schema.Unknown],
    ),
  }),
);

/**
 * Answers each receipt event with its outcome, which Lambda returns to a
 * synchronous caller such as the test harness.
 */
export const subscribeReceipts = Effect.gen(function* () {
  const host = yield* Lambda.eventSourceHost("toth.subscribeReceipts");
  const services = yield* Effect.context<ReceiptServices>();

  yield* host.listen((invocation) =>
    isReceiptEvent(invocation)
      ? Schema.decodeUnknownEffect(ReceiptEvent)(invocation).pipe(
          Effect.orDie,
          Effect.flatMap(handleReceipt),
          Effect.provideContext(services),
        )
      : undefined,
  );
});
