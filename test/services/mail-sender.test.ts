import { describe, expect, it } from "@effect/vitest";

import { refusedExtension } from "#/services/mail-sender";

describe("refusedExtension", () => {
  it("should name an extension SES refuses, whatever its case", () => {
    expect(
      ["virus.exe", "Macro.VBS", "script.Ps1", "old.msh1xml"].map((filename) =>
        refusedExtension(filename),
      ),
    ).toEqual(["exe", "vbs", "ps1", "msh1xml"]);
  });

  it("should see an extension through trailing dots and spaces, which Windows drops", () => {
    expect(refusedExtension("setup.exe. ")).toBe("exe");
  });

  it("should take a name SES sends: any other extension, an earlier one, or none", () => {
    expect(
      ["report.pdf", "archive.zip", "setup.exe.txt", "README", ".js.md"].map((filename) =>
        refusedExtension(filename),
      ),
    ).toEqual([null, null, null, null, null]);
  });
});
