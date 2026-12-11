import { AWSEnvironment } from "@alchemy.run/aws";
import * as Lambda from "@alchemy.run/aws/Lambda";
import * as SES from "@alchemy.run/aws/SES";
import * as Output from "alchemy/Output";
import { Effect } from "effect";

import { InboundBucket } from "#/infra/aws/s3/inbound-bucket";
import { MailZone } from "./domains";

/**
 * What SES does with the mail it receives for `MailZone`: the rule stores
 * each raw message in `Inbound` under its SES message id, then invokes the
 * Lambda `fn` with the receipt event, asynchronously. The rule set is the
 * account's active one in this region, so deploying switches off any other
 * SES receiving there.
 *
 * SES checks both permissions as it creates the rule, and fails it with
 * `InvalidLambdaFunctionException` or `InvalidS3ConfigurationException`
 * otherwise, so the rule must come after them. Alchemy orders resources by
 * the outputs they use, so the rule uses one of each: the permission's
 * statement id (here, not in the Lambda's own namespace, where the stack
 * could not name it), and the bucket's name. Alchemy applies the policy
 * bound to a bucket (below) as part of the bucket's own create or update,
 * and the policy names the account from the environment rather than the
 * Lambda, which reads the bucket, so no cycle makes the bucket wait.
 */
export const ReceiptRule = Effect.fn("ReceiptRule")(function* (fn: {
  readonly functionArn: Output.Output<string>;
  readonly functionName: Output.Output<string>;
}) {
  const inbound = yield* InboundBucket;
  const { accountId } = yield* AWSEnvironment.current;

  yield* inbound.bind`AWS.S3.Policy(SES, ${inbound})`(
    inbound.bucketArn.pipe(
      Output.map((bucketArn) => ({
        policyStatements: [
          {
            Effect: "Allow" as const,
            Principal: { Service: "ses.amazonaws.com" },
            Action: ["s3:PutObject"],
            Resource: [`${bucketArn}/*`],
            Condition: { StringEquals: { "aws:SourceAccount": accountId } },
          },
        ],
      })),
    ),
  );

  const permission = yield* Lambda.Permission("InvokeFunction(SES)", {
    action: "lambda:InvokeFunction",
    functionName: fn.functionName,
    principal: "ses.amazonaws.com",
    sourceAccount: accountId,
  });

  const ruleSet = yield* SES.ReceiptRuleSet("ReceiptRules", {});
  const rule = yield* SES.ReceiptRule("MailZoneRule", {
    ruleSetName: ruleSet.ruleSetName,
    recipients: [yield* MailZone],
    actions: [
      { S3Action: { BucketName: inbound.bucketName } },
      {
        LambdaAction: {
          // The ARN, once the permission exists: only for the order it gives.
          FunctionArn: Output.all(fn.functionArn, permission.statementId).pipe(
            Output.map(([arn]) => arn),
          ),
          InvocationType: "Event",
        },
      },
    ],
  });
  yield* SES.ActiveReceiptRuleSet("ActiveReceiptRules", {
    ruleSetName: rule.ruleSetName,
  });
});
