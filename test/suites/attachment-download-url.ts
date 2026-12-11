import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";
import { HttpClient } from "effect/http";

import { AttachmentDownloadUrl } from "#/mcp/tools";
import type { AttachmentMeta } from "#/models/attachment";
import type { Target } from "#test/support/deployment";
import { createInbox, receive } from "#test/support/fixtures";
import { call, callFailure, callInvalid } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

/**
 * The seconds the signed link `url` stays valid from `now`. R2 presigns
 * with SigV4, whose `X-Amz-Expires` states that lifetime. CloudFront's signed
 * URLs carry the time they expire instead, `Expires`, in seconds since the
 * epoch: their lifetime is that time less `now` in whole seconds.
 */
const lifetimeOf = (url: string, now: Date): number => {
  const params = new URL(url).searchParams;
  const amzExpires = params.get("X-Amz-Expires");
  return amzExpires === null
    ? Number(params.get("Expires") ?? Number.NaN) - Math.floor(now.getTime() / 1000)
    : Number(amzExpires);
};

/**
 * The names a Content-Disposition gives its file: `filename`, unquoted, which
 * older clients read, and `filename*`, decoded (RFC 6266).
 */
const fileNamesIn = (disposition: string | undefined) => {
  const quoted = /filename="(?<name>(?:[^"\\]|\\.)*)"/u.exec(disposition ?? "")?.groups?.["name"];
  const encoded = /filename\*=UTF-8''(?<name>\S+)/u.exec(disposition ?? "")?.groups?.["name"];
  return {
    filename: quoted?.replaceAll(/\\(?<escaped>.)/gu, "$<escaped>"),
    extended: encoded === undefined ? undefined : decodeURIComponent(encoded),
  };
};

const onlyAttachment = Effect.fn("onlyAttachment")(function* (message: {
  readonly attachments: ReadonlyArray<AttachmentMeta>;
}) {
  const [only, ...others] = message.attachments;
  if (only === undefined || others.length > 0) {
    return yield* Effect.die(
      new Error(`Expected one attachment, found ${message.attachments.length}`),
    );
  }
  return only;
});

export const attachmentDownloadUrl = ({ test, connect }: Target) =>
  describe("attachment_download_url", () => {
    testRefusals({ test, connect }, AttachmentDownloadUrl, {
      inboxId: "inbox",
      messageId: "message",
      attachmentId: "attachment",
    });

    test(
      "should return a URL that serves the attachment with its type and name",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "download");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Invoice",
          text: "Attached.",
          attachments: [{ filename: "invoice.csv", mimeType: "text/csv", content: "total,42\n" }],
        });
        const attachment = yield* onlyAttachment(summary);

        const { url: downloadUrl } = yield* call(client, AttachmentDownloadUrl, {
          inboxId: inbox.id,
          messageId: summary.id,
          attachmentId: attachment.id,
        });
        const download = yield* HttpClient.get(downloadUrl);

        expect(download.status).toBe(200);
        expect(download.headers["content-type"]).toBe("text/csv");
        expect(download.headers["content-disposition"]).toMatch(/^attachment;/u);
        expect(fileNamesIn(download.headers["content-disposition"])).toEqual({
          filename: "invoice.csv",
          extended: "invoice.csv",
        });
        expect(yield* download.text).toBe("total,42\n");
      }),
    );

    test(
      "should serve a file whose name holds a quote under that name",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "quoted");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Quoted",
          text: "Attached.",
          attachments: [{ filename: 'say "hi".txt', mimeType: "text/plain", content: "hi" }],
        });
        const attachment = yield* onlyAttachment(summary);

        const { url: downloadUrl } = yield* call(client, AttachmentDownloadUrl, {
          inboxId: inbox.id,
          messageId: summary.id,
          attachmentId: attachment.id,
        });
        const download = yield* HttpClient.get(downloadUrl);

        expect(attachment.filename).toBe('say "hi".txt');
        expect(fileNamesIn(download.headers["content-disposition"])).toEqual({
          filename: 'say "hi".txt',
          extended: 'say "hi".txt',
        });
      }),
    );

    test(
      "should serve a file whose name is beyond ASCII under that name",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "accents");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Facture",
          text: "Ci-joint.",
          attachments: [
            { filename: "facture (été) €.pdf", mimeType: "application/pdf", content: "%PDF" },
          ],
        });
        const attachment = yield* onlyAttachment(summary);

        const { url: downloadUrl } = yield* call(client, AttachmentDownloadUrl, {
          inboxId: inbox.id,
          messageId: summary.id,
          attachmentId: attachment.id,
        });
        const download = yield* HttpClient.get(downloadUrl);

        const { filename, extended } = fileNamesIn(download.headers["content-disposition"]);
        expect(attachment.filename).toBe("facture (été) €.pdf");
        expect(extended).toBe("facture (été) €.pdf");
        expect(filename).toMatch(/^[ -~]+$/u);
      }),
    );

    test(
      "should serve binary content unchanged",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "binary");
        const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Logo",
          text: "Attached.",
          attachments: [{ filename: "logo.png", mimeType: "image/png", content: bytes }],
        });
        const attachment = yield* onlyAttachment(summary);

        const { url: downloadUrl } = yield* call(client, AttachmentDownloadUrl, {
          inboxId: inbox.id,
          messageId: summary.id,
          attachmentId: attachment.id,
        });
        const download = yield* HttpClient.get(downloadUrl);

        expect(new Uint8Array(yield* download.arrayBuffer)).toEqual(bytes);
      }),
    );

    test(
      "should serve each attachment of a message its own content",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "pair");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Pair",
          text: "Attached.",
          attachments: [
            { filename: "first.txt", mimeType: "text/plain", content: "first" },
            { filename: "second.txt", mimeType: "text/plain", content: "second" },
          ],
        });
        const served = yield* Effect.forEach(summary.attachments, (attachment) =>
          Effect.gen(function* () {
            const { url: downloadUrl } = yield* call(client, AttachmentDownloadUrl, {
              inboxId: inbox.id,
              messageId: summary.id,
              attachmentId: attachment.id,
            });
            const download = yield* HttpClient.get(downloadUrl);
            return [attachment.filename, yield* download.text] as const;
          }),
        );

        expect(Object.fromEntries(served)).toEqual({
          "first.txt": "first",
          "second.txt": "second",
        });
      }),
    );

    test(
      "should sign the URL for 900 seconds unless asked for another lifetime",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "lifetime");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "File",
          text: "Attached.",
          attachments: [{ filename: "a.txt", mimeType: "text/plain", content: "a" }],
        });
        const attachment = yield* onlyAttachment(summary);
        const ids = { inboxId: inbox.id, messageId: summary.id, attachmentId: attachment.id };

        const byDefault = yield* call(client, AttachmentDownloadUrl, ids);
        const asked = yield* call(client, AttachmentDownloadUrl, { ...ids, expiresIn: 60 });

        expect(lifetimeOf(byDefault.url, new Date())).toBeGreaterThanOrEqual(895);
        expect(lifetimeOf(byDefault.url, new Date())).toBeLessThanOrEqual(900);
        expect(lifetimeOf(asked.url, new Date())).toBeGreaterThanOrEqual(55);
        expect(lifetimeOf(asked.url, new Date())).toBeLessThanOrEqual(60);
      }),
    );

    test(
      "should refuse a URL that would outlive 7 days, naming the field",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "expiry");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "File",
          text: "Attached.",
          attachments: [{ filename: "a.txt", mimeType: "text/plain", content: "a" }],
        });
        const attachment = yield* onlyAttachment(summary);

        const message = yield* callInvalid(client, AttachmentDownloadUrl.name, {
          inboxId: inbox.id,
          messageId: summary.id,
          attachmentId: attachment.id,
          expiresIn: 604_801,
        });

        expect(message).toMatch(/\["expiresIn"\]/u);
      }),
    );

    test(
      "should report an unknown attachment id as not found",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "unknown");
        const summary = yield* receive(client, deliver, inbox, {
          subject: "Plain",
          text: "Plain.",
        });
        const attachmentId = crypto.randomUUID();

        const failure = yield* callFailure(client, AttachmentDownloadUrl, {
          inboxId: inbox.id,
          messageId: summary.id,
          attachmentId,
        });

        expect(failure).toMatchObject({
          _tag: "AttachmentNotFound",
          messageId: summary.id,
          attachmentId,
        });
      }),
    );

    test(
      "should not find an attachment under another message",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const inbox = yield* createInbox(client, "elsewhere");
        const withFile = yield* receive(client, deliver, inbox, {
          subject: "With file",
          text: "Attached.",
          attachments: [{ filename: "a.txt", mimeType: "text/plain", content: "a" }],
        });
        const withoutFile = yield* receive(client, deliver, inbox, {
          subject: "Plain",
          text: "Plain.",
        });
        const { id: attachmentId } = yield* onlyAttachment(withFile);

        const failure = yield* callFailure(client, AttachmentDownloadUrl, {
          inboxId: inbox.id,
          messageId: withoutFile.id,
          attachmentId,
        });

        expect(failure).toMatchObject({
          _tag: "AttachmentNotFound",
          messageId: withoutFile.id,
          attachmentId,
        });
      }),
    );

    test(
      "should not find an attachment through another inbox",
      Effect.gen(function* () {
        const { client, deliver } = yield* connect;
        const owner = yield* createInbox(client, "owner");
        const other = yield* createInbox(client, "other");
        const summary = yield* receive(client, deliver, owner, {
          subject: "Private",
          text: "Attached.",
          attachments: [{ filename: "a.txt", mimeType: "text/plain", content: "a" }],
        });
        const { id: attachmentId } = yield* onlyAttachment(summary);

        const failure = yield* callFailure(client, AttachmentDownloadUrl, {
          inboxId: other.id,
          messageId: summary.id,
          attachmentId,
        });

        expect(failure).toMatchObject({ _tag: "AttachmentNotFound", attachmentId });
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, AttachmentDownloadUrl, {
          inboxId,
          messageId: crypto.randomUUID(),
          attachmentId: crypto.randomUUID(),
        });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
