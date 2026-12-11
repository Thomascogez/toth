import * as S3 from "@alchemy.run/aws/S3";

/**
 * How many days a raw message is kept: the window in which a delivery that
 * failed can be replayed by hand, so `FailedReceipts` keeps its events as long.
 */
export const replayDays = 7;

/**
 * Raw inbound messages, which SES's receipt rule stores under their SES
 * message ids before it invokes the Lambda. The id "Inbound" names the
 * bucket and its objects: changing it would replace the bucket.
 */
export const InboundBucket = S3.Bucket("Inbound", {
  lifecycleRules: [
    {
      ID: "expire-raw-messages",
      Status: "Enabled",
      Filter: { Prefix: "" },
      Expiration: { Days: replayDays },
    },
  ],
});
