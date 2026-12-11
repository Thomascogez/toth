/**
 * Delivers a message to the stack `vp run dev:aws` deployed to floci, as SES
 * would. Floci runs no mail server, so this does what the stack's receipt rule
 * does: it stores the message in the inbound bucket under a fresh SES message
 * id, then invokes the Lambda with the receipt event.
 *
 *     vp run mail:aws agent@dev.example.com
 *     vp run mail:aws agent@dev.example.com --subject Invoice --text "See below"
 *     vp run mail:aws agent@dev.example.com --eml message.eml --from alice@example.org
 */
import * as S3 from "@distilled.cloud/aws/s3";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { Command } from "effect/cli";

import { invokeWith } from "#test/aws/delivery";
import { receiptEventFor } from "#test/aws/receipt-event";
import { mailInput, rawMessage, reportDelivery } from "../mail";
import { devStack, devStackClients } from "./dev-stack";

const mail = Command.make(
  "mail:aws",
  mailInput,
  Effect.fn(
    function* (input) {
      const { functionName, setting } = yield* devStack;
      const inboundBucket = setting("Inbound_bucketName");
      if (inboundBucket === undefined) {
        return yield* Effect.die(new Error("The stack's Lambda names no inbound bucket"));
      }
      const sesMessageId = crypto.randomUUID();
      yield* S3.putObject({ Bucket: inboundBucket, Key: sesMessageId, Body: rawMessage(input) });
      const { accepted, rejected } = yield* invokeWith(
        functionName,
        receiptEventFor({ sesMessageId, from: input.from, recipients: [input.to] }),
      );
      for (const recipient of accepted) {
        yield* reportDelivery(recipient, null);
      }
      for (const { recipient, reason } of rejected) {
        yield* reportDelivery(recipient, reason);
      }
    },
    Effect.provide(devStackClients),
    Effect.orDie,
  ),
).pipe(Command.withDescription("Deliver a message to the dev stack on floci, as SES would"));

NodeRuntime.runMain(
  mail.pipe(Command.run({ version: "0.0.0" }), Effect.provide(NodeServices.layer)),
);
