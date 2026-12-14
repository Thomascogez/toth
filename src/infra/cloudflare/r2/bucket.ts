import * as Cloudflare from "@alchemy.run/cloudflare";

import { uploadLifetimeDays, uploadsPrefix } from "#/services/attachment-storage";

export const AttachmentsBucket = Cloudflare.R2.Bucket("attachments", {
  lifecycleRules: [
    {
      id: "expire-uploads",
      prefix: uploadsPrefix,
      deleteObjectsTransition: {
        condition: { type: "Age", maxAge: uploadLifetimeDays * 24 * 60 * 60 },
      },
    },
  ],
});
