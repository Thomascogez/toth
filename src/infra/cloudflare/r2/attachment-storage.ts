import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer } from "effect";

import { AttachmentStorage, contentDisposition } from "#/services/attachment-storage";
import { AttachmentsBucket } from "./bucket";

/**
 * `AttachmentStorage` on R2. Binds the bucket and a presigning token to the
 * Worker that builds it.
 */
export const AttachmentStorageR2 = Layer.effect(
  AttachmentStorage,
  Effect.gen(function* () {
    const attachments = yield* AttachmentsBucket;
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(attachments);
    const presignGet = yield* Cloudflare.R2.PresignGetObject(attachments);

    return AttachmentStorage.of({
      put: (attachment, content) =>
        bucket
          .put(attachment.key, content, { httpMetadata: { contentType: attachment.mimeType } })
          .pipe(Effect.provide(RuntimeContext.phantom), Effect.orDie, Effect.asVoid),
      downloadUrl: (attachment, expiresIn) =>
        presignGet({
          key: attachment.key,
          contentType: attachment.mimeType,
          contentDisposition: contentDisposition(attachment.filename),
          expiresIn,
        }).pipe(Effect.provide(RuntimeContext.phantom), Effect.orDie),
    });
  }),
).pipe(
  Layer.provide(Cloudflare.R2.ReadWriteBucketBinding),
  Layer.provide(Cloudflare.R2.PresignGetObjectToken),
);
