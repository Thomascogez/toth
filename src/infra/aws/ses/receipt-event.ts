import { Schema } from "effect";

/** What SES's scan concluded: `PASS`, `FAIL`, `GRAY` or `PROCESSING_FAILED`. */
const Verdict = Schema.Struct({ status: Schema.String });

/**
 * The part of SES's receipt event the Lambda reads. SES invokes the Lambda
 * with one record per message it received; everything else in it is ignored.
 */
export const ReceiptEvent = Schema.Struct({
  Records: Schema.NonEmptyArray(
    Schema.Struct({
      ses: Schema.Struct({
        mail: Schema.Struct({
          /** Names the raw message in S3. */
          messageId: Schema.String,
          /** The SMTP envelope sender. */
          source: Schema.String,
        }),
        receipt: Schema.Struct({
          /** The SMTP envelope recipients this rule matched. */
          recipients: Schema.Array(Schema.String),
          /** Whether the sending server may send for the envelope sender's domain. */
          spfVerdict: Schema.optional(Verdict),
          spamVerdict: Schema.optional(Verdict),
          virusVerdict: Schema.optional(Verdict),
        }),
      }),
    }),
  ),
});
export type ReceiptEvent = typeof ReceiptEvent.Type;
