import { describe, expect } from "@effect/vitest";
import { Effect } from "effect";

import { AttachmentUploadUrl } from "#/mcp/tools";
import type { Target } from "#test/support/deployment";
import { createInbox, lifetimeOf, upload } from "#test/support/fixtures";
import { call, callFailure, callInvalid } from "#test/support/mcp";
import { testRefusals } from "#test/support/refusals";

export const attachmentUploadUrl = ({ test, connect }: Target) =>
  describe("attachment_upload_url", () => {
    testRefusals({ test, connect }, AttachmentUploadUrl, {
      inboxId: "inbox",
      mimeType: "text/plain",
    });

    test(
      "should return a URL the file's bytes can be PUT to, under a fresh upload id",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "upload");

        const first = yield* upload(client, inbox, { mimeType: "text/plain", content: "a" });
        const second = yield* upload(client, inbox, { mimeType: "text/plain", content: "b" });

        expect(second).not.toBe(first);
      }),
    );

    test(
      "should sign the URL for 900 seconds unless asked for another lifetime",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "upload-lifetime");

        const byDefault = yield* call(client, AttachmentUploadUrl, {
          inboxId: inbox.id,
          mimeType: "application/pdf",
        });
        const asked = yield* call(client, AttachmentUploadUrl, {
          inboxId: inbox.id,
          mimeType: "application/pdf",
          expiresIn: 60,
        });

        expect(lifetimeOf(byDefault.url, new Date())).toBe(900);
        expect(lifetimeOf(asked.url, new Date())).toBe(60);
      }),
    );

    test(
      "should refuse a URL that would outlive an hour, naming the field",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "upload-expiry");

        const message = yield* callInvalid(client, AttachmentUploadUrl.name, {
          inboxId: inbox.id,
          mimeType: "application/pdf",
          expiresIn: 3601,
        });

        expect(message).toMatch(/\["expiresIn"\]/u);
      }),
    );

    test(
      "should refuse a type that is not a media type, naming the field",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inbox = yield* createInbox(client, "upload-type");

        const message = yield* callInvalid(client, AttachmentUploadUrl.name, {
          inboxId: inbox.id,
          mimeType: "text/plain\r\nX-Injected: yes",
        });

        expect(message).toMatch(/\["mimeType"\]/u);
      }),
    );

    test(
      "should report an unknown inbox id as not found",
      Effect.gen(function* () {
        const { client } = yield* connect;
        const inboxId = crypto.randomUUID();

        const failure = yield* callFailure(client, AttachmentUploadUrl, {
          inboxId,
          mimeType: "application/pdf",
        });

        expect(failure).toMatchObject({ _tag: "InboxNotFound", inboxId });
      }),
    );
  });
