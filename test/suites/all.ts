// It imports every suite, one per tool, so it grows with the tools.
/* oxlint-disable import/max-dependencies */
import type { Target } from "#test/support/deployment";
import { attachmentDownloadUrl } from "./attachment-download-url";
import { inboundMail } from "./inbound-mail";
import { inboxCreate } from "./inbox-create";
import { inboxList } from "./inbox-list";
import { messageGet } from "./message-get";
import { messageList } from "./message-list";
import { messageReply } from "./message-reply";
import { messageSend } from "./message-send";
import { messageSetRead } from "./message-set-read";
import { threadList } from "./thread-list";

/** Declares every suite against `target`: what each provider's test file runs. */
export const runAllSuites = (target: Target) => {
  inboxCreate(target);
  inboxList(target);
  messageList(target);
  messageGet(target);
  messageSetRead(target);
  messageSend(target);
  messageReply(target);
  threadList(target);
  attachmentDownloadUrl(target);
  inboundMail(target);
};
