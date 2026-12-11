import * as AWS from "@alchemy.run/aws";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import { UserPoolIssuer } from "#/infra/aws/cognito/user-pool";
import ApiFunction from "#/infra/aws/function";
import { InboundBucket } from "#/infra/aws/s3/inbound-bucket";
import { TothAws } from "#/infra/aws/stack";
import { trustFloci } from "./floci";

/**
 * The AWS stack, in local state, deployed to floci. Local state is kept per
 * stack and stage, beside the Cloudflare harness's: under that stack's name,
 * each deploy would delete the other's resources. It also names what the
 * harness reaches past the MCP endpoint for: the Lambda and the bucket SES
 * stores messages in, to deliver mail, and the pool's issuer, to sign tokens.
 */
export const Stack = Alchemy.Stack(
  "TothAws",
  { providers: AWS.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    yield* trustFloci;
    const outputs = yield* TothAws;
    return {
      ...outputs,
      functionName: (yield* ApiFunction).functionName,
      inboundBucket: (yield* InboundBucket).bucketName,
      issuer: yield* UserPoolIssuer,
    };
  }),
);
