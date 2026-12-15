import { describe, expect, it } from "@effect/vitest";

import { AttachmentMeta, attachmentOrder } from "#/models/attachment";

const file = (filename: string, id: string) =>
  new AttachmentMeta({ id, messageId: "message", filename, mimeType: "text/plain", size: 1 });

describe("attachmentOrder", () => {
  it("should order files by name as storage compares text, by code point, then by id", () => {
    // U+FB01 comes before U+1F600 by code point, but after it in UTF-16 code units.
    const files = [file("😀.txt", "1"), file("ﬁ.txt", "1"), file("a.txt", "2"), file("a.txt", "1")];

    expect(files.toSorted(attachmentOrder).map(({ filename, id }) => `${filename}#${id}`)).toEqual([
      "a.txt#1",
      "a.txt#2",
      "ﬁ.txt#1",
      "😀.txt#1",
    ]);
  });
});
