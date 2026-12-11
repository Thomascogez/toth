import * as S3 from "@alchemy.run/aws/S3";
import { Effect, Layer, Stream } from "effect";

import { RawMessages } from "#/infra/aws/ses/receipt-services";
import { InboundBucket } from "./inbound-bucket";

export const RawMessagesS3 = Layer.effect(
  RawMessages,
  Effect.gen(function* () {
    const getObject = yield* S3.GetObject(yield* InboundBucket);

    return RawMessages.of({
      read: (sesMessageId) =>
        getObject({ Key: sesMessageId }).pipe(
          Effect.flatMap(({ Body }) =>
            Body === undefined
              ? Effect.die(new Error(`SES stored no bytes for message ${sesMessageId}`))
              : Stream.mkUint8Array(Body),
          ),
          Effect.map((bytes) =>
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          ),
          Effect.orDie,
        ),
    });
  }),
).pipe(Layer.provide(S3.GetObjectHttp));
