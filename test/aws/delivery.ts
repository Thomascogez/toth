import * as Lambda from "@distilled.cloud/aws/lambda";
import * as S3 from "@distilled.cloud/aws/s3";
import { Effect, Schema, Stream } from "effect";
import { HttpClient } from "effect/http";

import { ReceiptOutcome } from "#/infra/aws/ses/inbound";
import type { Deliver } from "#test/support/deployment";
import { envelopeOf, rfc822 } from "#test/support/mime";
import type { Message } from "#test/support/mime";
import { flociClients } from "./floci";
import { receiptEventFor } from "./receipt-event";

/** Does what SES's receipt rule does first: stores `message` in `inboundBucket` under a fresh SES message id. */
export const storeInbound = Effect.fn("storeInbound")(function* (
  inboundBucket: string,
  message: Message,
) {
  const sesMessageId = crypto.randomUUID();
  const { from, to } = envelopeOf(message);
  yield* S3.putObject({ Bucket: inboundBucket, Key: sesMessageId, Body: rfc822(message) });
  return receiptEventFor({ sesMessageId, from, recipients: [to] });
});

/**
 * Does what SES's receipt rule does next, synchronously: invokes the Lambda
 * `functionName` with `receiptEvent`, and answers the outcome it returns.
 */
export const invokeWith = Effect.fn("invokeWith")(function* (
  functionName: string,
  receiptEvent: unknown,
) {
  const response = yield* Lambda.invoke({
    FunctionName: functionName,
    InvocationType: "RequestResponse",
    Payload: JSON.stringify(receiptEvent),
  });
  const payload =
    response.Payload === undefined
      ? ""
      : yield* Stream.mkString(Stream.decodeText(response.Payload));
  if (response.FunctionError !== undefined) {
    return yield* Effect.die(
      new Error(`The Lambda failed (${response.FunctionError}): ${payload}`),
    );
  }
  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ReceiptOutcome))(payload);
});

/**
 * Hands messages to the Lambda in floci as SES's receipt rule would. A
 * message is refused with the reason given for its first rejected recipient.
 */
export const localDelivery = (functionName: string, inboundBucket: string) =>
  Effect.map(HttpClient.HttpClient, (http): Deliver =>
    Effect.fn("deliver")(
      function* (message) {
        const receiptEvent = yield* storeInbound(inboundBucket, message);
        const [rejected] = (yield* invokeWith(functionName, receiptEvent)).rejected;
        return rejected === undefined
          ? ({ accepted: true } as const)
          : ({ accepted: false, reason: rejected.reason } as const);
      },
      Effect.provide(flociClients),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.orDie,
    ),
  );
