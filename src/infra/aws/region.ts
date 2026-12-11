import { AWSEnvironment } from "@alchemy.run/aws";
import { Effect, Schema } from "effect";

/**
 * The regions where SES receives mail and Aurora DSQL runs, the only ones the
 * stack can deploy to: the AWS General Reference's "Email Receiving endpoints"
 * for SES and "Service endpoints" for DSQL.
 */
const isStackRegion = Schema.is(
  Schema.Literals([
    "ap-northeast-1",
    "ap-northeast-2",
    "ap-northeast-3",
    "ap-south-1",
    "ap-southeast-1",
    "ap-southeast-2",
    "ca-central-1",
    "eu-central-1",
    "eu-north-1",
    "eu-west-1",
    "eu-west-2",
    "eu-west-3",
    "sa-east-1",
    "us-east-1",
    "us-east-2",
    "us-west-2",
  ]),
);

/**
 * The region the stack deploys to, as Alchemy resolves it (`AWS_REGION`, or
 * the profile's). A region the stack cannot deploy to stops the deploy before
 * it creates anything.
 */
export const StackRegion = Effect.flatMap(AWSEnvironment.current, ({ region }) =>
  isStackRegion(region)
    ? Effect.succeed(region)
    : Effect.die(
        new Error(
          `toth cannot deploy to ${region}: it deploys only where SES receives mail and Aurora DSQL runs (see their endpoints in the AWS General Reference)`,
        ),
      ),
);
