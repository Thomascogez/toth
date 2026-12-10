import type { Effect } from "effect";
import { Context } from "effect";

import type { StoredAttachment } from "#/models/attachment";

const quoted = (value: string) => `"${value.replaceAll(/["\\]/gu, String.raw`\$&`)}"`;

/**
 * The Content-Disposition a download of `filename` is served with; every
 * backend presigns with it. Header values are read as Latin-1, so the name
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

/** Attachment bytes: written once when mail arrives, read through download URLs. */
export class AttachmentStorage extends Context.Service<
  AttachmentStorage,
  {
    put(attachment: StoredAttachment, content: Uint8Array): Effect.Effect<void>;
    /** A URL serving the attachment under its name and type for `expiresIn` seconds. */
    downloadUrl(attachment: StoredAttachment, expiresIn: number): Effect.Effect<string>;
  }
>()("toth/services/AttachmentStorage") {}
