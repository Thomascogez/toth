import * as Lambda from "@alchemy.run/aws/Lambda";
import { Duration, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";

import { TothMcpServer } from "#/mcp/server";
import { DownloadLinksEnv } from "./cloudfront/distribution";
import { CognitoEnv } from "./cognito/authentication";
import { AwsLive } from "./live";
import { BouncesEnv } from "./ses/bounces";
import { subscribeReceipts } from "./ses/inbound";
import { FailedReceipts } from "./sqs/failed-receipts";

/**
 * The services are built in the scope Alchemy keeps open for the Lambda
 * instance, not through `Effect.provide`, whose scope closes once this effect
 * returns: what they hold must outlive it to serve requests.
 */
export default Lambda.Function(
  "Api",
  Effect.gen(function* () {
    const failedReceipts = yield* FailedReceipts;
    return {
      main: import.meta.url,
      functionUrl: true,
      // At the default 3 seconds, the runtime interrupts ingesting a message with its attachments
      // (an S3 read, a parse, the uploads, a transaction with retries, perhaps a bounce). More
      // memory also gives more CPU, for the parse.
      timeout: Duration.seconds(60),
      memorySize: 1024,
      // SES does not retry mail it has accepted: an event that fails every attempt is kept in a
      // queue, for replaying. The function's role is granted `sqs:SendMessage` to it.
      eventInvokeConfig: {
        destinationConfig: { OnFailure: { Destination: failedReceipts.queueArn } },
      },
      env: {
        ...(yield* CognitoEnv),
        ...(yield* DownloadLinksEnv),
        ...(yield* BouncesEnv),
      },
    };
  }),
  Effect.gen(function* () {
    const services = yield* Layer.build(AwsLive);

    yield* subscribeReceipts.pipe(Effect.provideContext(services));

    const handler = yield* HttpRouter.toHttpEffect(
      TothMcpServer.pipe(Layer.provide(HttpRouter.layer)),
    ).pipe(Effect.provideContext(services), Effect.orDie);

    return { fetch: handler };
  }),
);
