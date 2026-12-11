import * as S3 from "@alchemy.run/aws/S3";
import { DateTime, Effect, Layer, Redacted } from "effect";

import { DownloadLinkSettings } from "#/infra/aws/cloudfront/distribution";
import { signedUrl } from "#/infra/aws/cloudfront/signed-url";
import { readFromStack } from "#/infra/aws/stack-settings";
import { AttachmentStorage, contentDisposition } from "#/services/attachment-storage";
import { AttachmentsBucket } from "./attachments-bucket";

/**
 * Each object is stored with the attachment's type and a Content-Disposition
 * naming its file, so a download serves it under that name and type with no
 * response overrides.
 */
export const AttachmentStorageS3 = Layer.effect(
  AttachmentStorage,
  Effect.gen(function* () {
    const putObject = yield* S3.PutObject(yield* AttachmentsBucket);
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
    });
  }),
).pipe(Layer.provide(S3.PutObjectHttp));
