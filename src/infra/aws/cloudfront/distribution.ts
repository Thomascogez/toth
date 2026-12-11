import * as CloudFront from "@alchemy.run/aws/CloudFront";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Config, Effect } from "effect";

import { AttachmentsBucket } from "#/infra/aws/s3/attachments-bucket";

/**
 * The key download links are signed with. Alchemy generates it once and
 * keeps it in the stack's state, the private half included: CloudFront only
 * ever sees the public half, and the Lambda the private one. The id
 * "DownloadSigningKey" names the key: changing it would generate another,
 * and every link signed before would stop working.
 */
const DownloadSigningKey = Alchemy.KeyPair("DownloadSigningKey", {
  algorithm: "rsa",
  modulusLength: 2048,
});

/** `DownloadSigningKey`'s public half, registered with CloudFront: its id is each link's `Key-Pair-Id`. */
const DownloadPublicKey = Effect.flatMap(DownloadSigningKey, (signingKey) =>
  CloudFront.PublicKey("DownloadPublicKey", { encodedKey: signingKey.publicKey }),
);

/**
 * Serves the `Attachments` bucket's objects, only to URLs signed by
 * `DownloadSigningKey`, for as long as each says, up to the tool's 7 days. An
 * S3 presigned URL would stop working when the Lambda's temporary credentials
 * expire, hours sooner. The bucket stays private: CloudFront reads it through
 * an origin access control, and the bucket's policy lets this distribution
 * alone read it.
 */
const DownloadsDistribution = Effect.gen(function* () {
  const attachments = yield* AttachmentsBucket;
  const publicKey = yield* DownloadPublicKey;
  const signers = yield* CloudFront.KeyGroup("DownloadSigners", {
    items: [publicKey.publicKeyId],
  });
  const access = yield* CloudFront.OriginAccessControl("DownloadsOriginAccess", {
    originType: "s3",
  });
  const distribution = yield* CloudFront.Distribution("Downloads", {
    origins: [
      {
        id: "attachments",
        domainName: attachments.bucketRegionalDomainName,
        s3Origin: true,
        originAccessControlId: access.originAccessControlId,
      },
    ],
    defaultCacheBehavior: {
      targetOriginId: "attachments",
      viewerProtocolPolicy: "https-only",
      // An attachment's bytes never change under its key.
      cachePolicyId: CloudFront.MANAGED_CACHING_OPTIMIZED_POLICY_ID,
      trustedKeyGroups: [signers.keyGroupId],
    },
  });
  yield* attachments.bind`AWS.S3.Policy(Downloads, ${attachments})`(
    Output.all(attachments.bucketArn, distribution.distributionArn).pipe(
      Output.map(([bucketArn, distributionArn]) => ({
        policyStatements: [
          {
            Effect: "Allow" as const,
            Principal: { Service: "cloudfront.amazonaws.com" },
            Action: ["s3:GetObject"],
            Resource: [`${bucketArn}/*`],
            Condition: { StringEquals: { "AWS:SourceArn": distributionArn } },
          },
        ],
      })),
    ),
  );
  return distribution;
});

/**
 * What the Lambda signs download links with, in its environment: the
 * distribution's domain, the id CloudFront gave the public key, and the
 * private key, which as a `Redacted` value Alchemy keeps out of the Lambda's
 * configuration, in an SSM SecureString parameter of the Lambda's own.
 */
export const DownloadLinksEnv = Effect.gen(function* () {
  const distribution = yield* DownloadsDistribution;
  const publicKey = yield* DownloadPublicKey;
  const signingKey = yield* DownloadSigningKey;
  return {
    AWS_CLOUDFRONT_DOMAIN: distribution.domainName,
    AWS_CLOUDFRONT_KEY_PAIR_ID: publicKey.publicKeyId,
    AWS_CLOUDFRONT_PRIVATE_KEY: signingKey.privateKey,
  };
});

/** `DownloadLinksEnv`, as the Lambda reads it. */
export const DownloadLinkSettings = Config.all({
  domain: Config.String("AWS_CLOUDFRONT_DOMAIN"),
  keyPairId: Config.String("AWS_CLOUDFRONT_KEY_PAIR_ID"),
  privateKey: Config.Redacted("AWS_CLOUDFRONT_PRIVATE_KEY"),
});
