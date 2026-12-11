import * as Cloudflare from "@alchemy.run/cloudflare";

export const AttachmentsBucket = Cloudflare.R2.Bucket("attachments");
