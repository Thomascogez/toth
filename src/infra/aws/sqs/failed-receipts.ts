import * as SQS from "@alchemy.run/aws/SQS";

import { replayDays } from "#/infra/aws/s3/inbound-bucket";

/**
 * Where the Lambda's receipt events go once every attempt at them has
 * failed. SES has accepted the mail by then and will not retry, and the
 * event alone names the envelope recipients (Bcc included), so it is kept
 * for replaying: each message is Lambda's destination record, whose
 * `requestPayload` is the original SES event. Kept as long as the raw
 * message it names (`replayDays`): a replay needs both. The id "FailedReceipts" names the queue:
 * changing it would delete the events waiting in it.
 */
export const FailedReceipts = SQS.Queue("FailedReceipts", {
  messageRetentionPeriod: `${replayDays} days`,
});
