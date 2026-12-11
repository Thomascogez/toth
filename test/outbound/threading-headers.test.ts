import { describe, expect, it } from "@effect/vitest";

import { threadingHeaders } from "#/outbound/threading-headers";

describe("threadingHeaders", () => {
  it("should name the message answered in In-Reply-To, and the conversation in References", () => {
    expect(threadingHeaders({ inReplyTo: "b@x", references: ["a@x", "b@x"] }, 100)).toEqual([
      { name: "In-Reply-To", value: "<b@x>" },
      { name: "References", value: "<a@x> <b@x>" },
    ]);
  });

  it("should give no header for a new conversation", () => {
    expect(threadingHeaders({ inReplyTo: null, references: [] }, 100)).toEqual([]);
  });

  // Some mailers write ids without brackets, which can name no Message-ID.
  it("should leave out ids that are not Message-IDs", () => {
    expect(threadingHeaders({ inReplyTo: "word", references: ["a@x", "word"] }, 100)).toEqual([
      { name: "References", value: "<a@x>" },
    ]);
    expect(threadingHeaders({ inReplyTo: null, references: ["word"] }, 100)).toEqual([]);
  });

  it("should leave out ids that are not ASCII", () => {
    expect(threadingHeaders({ inReplyTo: "é@x", references: ["a@x", "é@x"] }, 100)).toEqual([
      { name: "References", value: "<a@x>" },
    ]);
  });

  it("should keep the first id and the latest that fit within the limit", () => {
    const [references] = threadingHeaders(
      { inReplyTo: null, references: ["a@x", "b@x", "c@x", "d@x"] },
      17,
    );

    // "<a@x>" is 5 bytes; each further id adds 6, so 17 fits the first and two latest.
    expect(references?.value).toBe("<a@x> <c@x> <d@x>");
  });
});
