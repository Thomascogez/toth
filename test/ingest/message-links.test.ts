import { describe, expect, it } from "@effect/vitest";

import { messageLinks } from "#/ingest/message-links";

describe("message links", () => {
  // References holds the conversation oldest first; In-Reply-To repeats its last id.
  it("should list References' ids in order, then In-Reply-To's", () => {
    const links = messageLinks({
      messageId: "<d@example.org>",
      inReplyTo: "<c@example.org> <x@example.org>",
      references: "<a@example.org> <b@example.org> <c@example.org>",
    });

    expect(links.references).toEqual([
      "a@example.org",
      "b@example.org",
      "c@example.org",
      "x@example.org",
    ]);
  });

  it("should leave out the message's own id", () => {
    const links = messageLinks({
      messageId: "<d@example.org>",
      references: "<a@example.org> <d@example.org>",
    });

    expect(links.references).toEqual(["a@example.org"]);
  });

  // Some mailers write ids without angle brackets.
  it("should take the words of a header without brackets as its ids", () => {
    const links = messageLinks({ inReplyTo: "a@example.org  b@example.org" });

    expect(links.references).toEqual(["a@example.org", "b@example.org"]);
  });
});
