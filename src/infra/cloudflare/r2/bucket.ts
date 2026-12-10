import * as Cloudflare from "@alchemy.run/cloudflare";

/** Attachment bytes, under the keys ingest gives them. */
export const AttachmentsBucket = Cloudflare.R2.Bucket("attachments");
