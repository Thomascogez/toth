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
      read: (key, maxBytes) =>
        run(
          Effect.gen(function* () {
            const object = yield* bucket.get(key);
            if (object === null) {
              return null;
            }
            const { size } = object;
            const mimeType = object.httpMetadata?.contentType ?? null;
            if (size > maxBytes) {
              // An unread body holds its stream open until the request ends.
              yield* Effect.tryPromise(() => object.readable?.cancel() ?? Promise.resolve()).pipe(
                Effect.ignore,
              );
              return { size, mimeType, content: null };
            }
            const buffer = yield* object.arrayBuffer();
            return { size, mimeType, content: new Uint8Array(buffer) };
          }),
        ),
      remove: (key) => run(bucket.delete(key)),
    });
  }),
).pipe(
  Layer.provide(Cloudflare.R2.ReadWriteBucketBinding),
  Layer.provide(Cloudflare.R2.PresignGetObjectToken),
  Layer.provide(Cloudflare.R2.PresignPutObjectToken),
);
