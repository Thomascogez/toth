import type { Effect } from "effect";
import { Context } from "effect";

import type { StoredAttachment } from "#/models/attachment";

const quoted = (value: string) => `"${value.replaceAll(/["\\]/gu, String.raw`\$&`)}"`;

/**
 * The Content-Disposition every backend serves a download of `filename`
 * with. Header values are read as Latin-1, so the name
 * goes in `filename*` as UTF-8 (RFC 6266), after an ASCII `filename` for
 * clients that predate it.
 */
export const contentDisposition = (filename: string) => {
  const ascii = filename
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/[^ -~]/gu, "_");
  const encoded = encodeURIComponent(filename).replaceAll(
    /['()*]/gu,
    (char) => `%${(char.codePointAt(0) ?? 0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename=${quoted(ascii)}; filename*=UTF-8''${encoded}`;
};

/** Where the bytes of attachment `id` of a message are stored. */
export const attachmentKey = (inboxId: string, messageId: string, id: string) =>
  `attachments/${inboxId}/${messageId}/${id}`;

/**
 * Where the files agents upload to send wait, apart from attachments, so a
 * bucket's lifecycle rule can delete the uploads no message sent.
 */
export const uploadsPrefix = "uploads/";

/** Days every backend keeps an upload: S3 expires objects in whole days. */
export const uploadLifetimeDays = 1;

/** Where upload `uploadId` of an inbox waits to be sent. */
export const uploadKey = (inboxId: string, uploadId: string) =>
  `${uploadsPrefix}${inboxId}/${uploadId}`;

/** An object's size, in bytes, and the Content-Type it was written with, if any. */
export interface ObjectInfo {
  readonly size: number;
  readonly mimeType: string | null;
}

/**
 * Attachment bytes: written once when mail arrives or is sent, read through
 * download URLs. Files agents upload to send wait here too, under
 * `uploadsPrefix`.
 */
export class AttachmentStorage extends Context.Service<
  AttachmentStorage,
  {
    put(attachment: StoredAttachment, content: Uint8Array): Effect.Effect<void>;
    /** A URL serving the attachment under its name and type for `expiresIn` seconds. */
    downloadUrl(attachment: StoredAttachment, expiresIn: number): Effect.Effect<string>;
    /**
     * A URL that takes a PUT of an object at `key` for `expiresIn` seconds,
     * whose Content-Type header must be `mimeType`.
     */
    uploadUrl(key: string, mimeType: string, expiresIn: number): Effect.Effect<string>;
    /** The object at `key`; null when there is none. */
    stat(key: string): Effect.Effect<ObjectInfo | null>;
    /** The bytes of the object at `key`; null when there is none. */
    read(key: string): Effect.Effect<Uint8Array | null>;
    /** Deletes the object at `key`, if there is one. */
    remove(key: string): Effect.Effect<void>;
  }
>()("toth/services/AttachmentStorage") {}
