import { Order, Schema } from "effect";

export class AttachmentMeta extends Schema.Class<AttachmentMeta>("AttachmentMeta")({
  id: Schema.String,
  messageId: Schema.String,
  filename: Schema.String,
  mimeType: Schema.String,
  size: Schema.Int,
}) {}

/**
 * Strings by code point, as SQLite and DSQL compare text. JavaScript's `<`
 * compares UTF-16 code units, which puts U+E000 to U+FFFF after the code
 * points above them.
 */
const byCodePoint = Order.make<string>((first, second) => {
  for (let index = 0; index < first.length && index < second.length;) {
    const ours = first.codePointAt(index) ?? 0;
    const theirs = second.codePointAt(index) ?? 0;
    if (ours !== theirs) {
      return ours < theirs ? -1 : 1;
    }
    index += ours > 0xff_ff ? 2 : 1;
  }
  return first.length < second.length ? -1 : 1;
});

/**
 * The order a message lists its attachments in: by file name, then id.
 * Storage lists them so too (`ORDER BY filename, id`).
 */
export const attachmentOrder: Order.Order<AttachmentMeta> = Order.combine(
  Order.mapInput(byCodePoint, (attachment: AttachmentMeta) => attachment.filename),
  Order.mapInput(byCodePoint, (attachment: AttachmentMeta) => attachment.id),
);

/** An attachment as stored: with the key of its bytes in `AttachmentStorage`. */
export class StoredAttachment extends AttachmentMeta.extend<StoredAttachment>("StoredAttachment")({
  key: Schema.String,
}) {}
