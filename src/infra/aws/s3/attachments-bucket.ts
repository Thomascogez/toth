import * as S3 from "@alchemy.run/aws/S3";

/**
 * The id "Attachments" names the bucket and its objects: changing it would
 * replace the bucket, leaving every stored attachment unreachable.
 */
export const AttachmentsBucket = S3.Bucket("Attachments", {});
