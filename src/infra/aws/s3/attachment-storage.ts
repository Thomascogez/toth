import * as S3 from "@alchemy.run/aws/S3";
import { DateTime, Effect, Layer, Redacted, Stream } from "effect";

import { DownloadLinkSettings } from "#/infra/aws/cloudfront/distribution";
import { signedUrl } from "#/infra/aws/cloudfront/signed-url";
import { readFromStack } from "#/infra/aws/stack-settings";
import { AttachmentStorage, contentDisposition } from "#/services/attachment-storage";
import { AttachmentsBucket } from "./attachments-bucket";

/**
 * Each attachment is stored with its type and a Content-Disposition naming
 * its file, so a download serves it under that name and type with no
 * response overrides.
 */
export const AttachmentStorageS3 = Layer.effect(
  AttachmentStorage,
  Effect.gen(function* () {
    const bucket = yield* AttachmentsBucket;
    const putObject = yield* S3.PutObject(bucket);
    const headObject = yield* S3.HeadObject(bucket);
    const getObject = yield* S3.GetObject(bucket);
    const deleteObject = yield* S3.DeleteObject(bucket);
    const presignPutObject = yield* S3.PresignPutObject(bucket);
    const downloads = yield* readFromStack(DownloadLinkSettings);

    return AttachmentStorage.of({
      put: (attachment, content) =>
        putObject({
          Key: attachment.key,
          Body: content,
          ContentType: attachment.mimeType,
          ContentDisposition: contentDisposition(attachment.filename),
        }).pipe(Effect.orDie, Effect.asVoid),
      downloadUrl: (attachment, expiresIn) =>
        Effect.gen(function* () {
          const { domain, keyPairId, privateKey } = yield* downloads;
          const now = yield* DateTime.now;
          return yield* signedUrl({
            domain,
            key: attachment.key,
            keyPairId,
            privateKeyPem: Redacted.value(privateKey),
            expiresAt: Math.floor(DateTime.toEpochMillis(now) / 1000) + expiresIn,
          });
        }),
      uploadUrl: (key, mimeType, expiresIn) =>
        presignPutObject({ key, contentType: mimeType, expiresIn }).pipe(Effect.orDie),
      stat: (key) =>
        headObject({ Key: key }).pipe(
          Effect.map(({ ContentLength, ContentType }) => ({
            size: ContentLength ?? 0,
            mimeType: ContentType ?? null,
          })),
          Effect.catchTag("NotFound", () => Effect.succeed(null)),
          Effect.orDie,
        ),
      read: (key) =>
        getObject({ Key: key }).pipe(
          Effect.flatMap(({ Body }) =>
            Body === undefined ? Effect.succeed(new Uint8Array()) : Stream.mkUint8Array(Body),
          ),
          Effect.catchTag("NoSuchKey", () => Effect.succeed(null)),
          Effect.orDie,
        ),
      remove: (key) => deleteObject({ Key: key }).pipe(Effect.orDie, Effect.asVoid),
    });
  }),
).pipe(
  Layer.provide(S3.PutObjectHttp),
  Layer.provide(S3.HeadObjectHttp),
  Layer.provide(S3.GetObjectHttp),
  Layer.provide(S3.DeleteObjectHttp),
  Layer.provide(S3.PresignPutObjectHttp),
);
