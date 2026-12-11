/** What SES's scan concluded, or `null` when SES left it out of the event. */
export type Verdict = "PASS" | "FAIL" | "GRAY" | "PROCESSING_FAILED" | null;

/**
 * The event SES invokes the Lambda with once a receipt rule has stored a
 * message in S3, as AWS documents it for a Lambda action: one record naming
 * the stored message, its envelope sender and recipients, and SES's verdicts,
 * which pass unless `verdicts` says otherwise. The message's headers are left
 * out: the Lambda reads the message itself.
 */
export const receiptEventFor = ({
  sesMessageId,
  from,
  recipients,
  verdicts = {},
}: {
  readonly sesMessageId: string;
  readonly from: string;
  readonly recipients: ReadonlyArray<string>;
  readonly verdicts?: {
    readonly spf?: Verdict;
    readonly spam?: Verdict;
    readonly virus?: Verdict;
  };
}) => {
  const timestamp = new Date().toISOString();
  const verdict = (concluded: Verdict = "PASS") =>
    concluded === null ? undefined : { status: concluded };
  return {
    Records: [
      {
        eventSource: "aws:ses",
        eventVersion: "1.0",
        ses: {
          mail: {
            timestamp,
            source: from,
            messageId: sesMessageId,
            destination: recipients,
            headersTruncated: false,
            headers: [],
            commonHeaders: {},
          },
          receipt: {
            timestamp,
            processingTimeMillis: 0,
            recipients,
            spamVerdict: verdict(verdicts.spam),
            virusVerdict: verdict(verdicts.virus),
            spfVerdict: verdict(verdicts.spf),
            dkimVerdict: verdict(),
            dmarcVerdict: verdict(),
            action: { type: "Lambda", invocationType: "Event" },
          },
        },
      },
    ],
  };
};
