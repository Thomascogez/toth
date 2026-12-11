import * as Lambda from "@distilled.cloud/aws/lambda";
import * as Sqs from "@distilled.cloud/aws/sqs";
import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { MessageList } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { addressOf, createInbox } from "#test/support/fixtures";
import { call } from "#test/support/mcp";
import { invokeWith, storeInbound } from "./delivery";
import { flociClients } from "./floci";

/** How SES's receipt events reach the Lambda, beyond what every platform's mail does. */
export const receiptEvents = ({
  test,
  connect,
  lambda,
}: Target & {
  readonly lambda: Effect.Effect<{ readonly functionName: string; readonly inboundBucket: string }>;
}) =>
  describe("receipt events", () => {
    // Lambda invokes a function at least once per asynchronous event, and retries a failed one.
    test(
      "should store a message once when the Lambda gets its receipt event twice",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const { functionName, inboundBucket } = yield* lambda;
        const inbox = yield* createInbox(client, "retried");
        const receiptEvent = yield* storeInbound(inboundBucket, {
          from: "sender@example.org",
          to: addressOf(inbox),
          subject: "Once",
          text: "Hello.",
        });

        yield* invokeWith(functionName, receiptEvent);
        yield* invokeWith(functionName, receiptEvent);
        const page = yield* call(client, MessageList, { inboxId: inbox.id });

        expect(page.messages.map((message) => message.subject)).toEqual(["Once"]);
      }).pipe(Effect.provide(flociClients)),
    );

    // SES never retries an event itself: one that fails every attempt is lost unless kept.
    test(
      "should send receipt events that fail every attempt to a queue that exists",
      Effect.gen(function* () {
        const { functionName } = yield* lambda;
        const config = yield* Lambda.getFunctionEventInvokeConfig({ FunctionName: functionName });
        const arn = config.DestinationConfig?.OnFailure?.Destination ?? "";
        const { QueueUrl } = yield* Sqs.getQueueUrl({ QueueName: arn.split(":").at(-1) ?? "" });

        expect(QueueUrl).toBeDefined();
      }).pipe(Effect.provide(flociClients), Effect.orDie),
    );
  });
