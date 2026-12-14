import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer } from "effect";

import { AttachmentStorage, contentDisposition } from "#/services/attachment-storage";
import { AttachmentsBucket } from "./bucket";

const run = <A, E>(effect: Effect.Effect<A, E, RuntimeContext>) =>
  effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.orDie);

export const AttachmentStorageR2 = Layer.effect(
  AttachmentStorage,
  Effect.gen(function* () {
    const attachments = yield* AttachmentsBucket;
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(attachments);
    const presignGet = yield* Cloudflare.R2.PresignGetObject(attachments);
    const presignPut = yield* Cloudflare.R2.PresignPutObject(attachments);

    return AttachmentStorage.of({
      put: (attachment, content) =>
        run(
          bucket.put(attachment.key, content, {
            httpMetadata: { contentType: attachment.mimeType },
          }),
        ).pipe(Effect.asVoid),
      downloadUrl: (attachment, expiresIn) =>
        run(
          presignGet({
            key: attachment.key,
            contentType: attachment.mimeType,
            contentDisposition: contentDisposition(attachment.filename),
            expiresIn,
          }),
        ),
      uploadUrl: (key, mimeType, expiresIn) =>
        run(presignPut({ key, contentType: mimeType, expiresIn })),
      stat: (key) =>
        run(bucket.head(key)).pipe(
          Effect.map((object) =>
            object === null
              ? null
              : { size: object.size, mimeType: object.httpMetadata?.contentType ?? null },
          ),
        ),
      read: (key) =>
        run(
          bucket
            .get(key)
            .pipe(
              Effect.flatMap((object) =>
                object === null
                  ? Effect.succeed(null)
                  : object.arrayBuffer().pipe(Effect.map((buffer) => new Uint8Array(buffer))),
              ),
            ),
        ),
      remove: (key) => run(bucket.delete(key)),
    });
  }),
).pipe(
  Layer.provide(Cloudflare.R2.ReadWriteBucketBinding),
  Layer.provide(Cloudflare.R2.PresignGetObjectToken),
  Layer.provide(Cloudflare.R2.PresignPutObjectToken),
);
