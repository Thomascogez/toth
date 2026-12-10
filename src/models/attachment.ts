import { Schema } from "effect";

/** An attachment as agents see it. */
export class AttachmentMeta extends Schema.Class<AttachmentMeta>("AttachmentMeta")({
  id: Schema.String,
  messageId: Schema.String,
  filename: Schema.String,
  mimeType: Schema.String,
  size: Schema.Int,
}) {}

/** An attachment as stored: with the key of its bytes in `AttachmentStorage`. */
export class StoredAttachment extends AttachmentMeta.extend<StoredAttachment>("StoredAttachment")({
  key: Schema.String,
}) {}
