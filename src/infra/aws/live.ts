import { Layer } from "effect";

import { AuthenticationCognito } from "./cognito/authentication";
import { InboxStorageDsql } from "./dsql/inbox-storage";
import { MessageStorageDsql } from "./dsql/message-storage";
import { AttachmentStorageS3 } from "./s3/attachment-storage";
import { RawMessagesS3 } from "./s3/raw-messages";
import { BouncesSes } from "./ses/bounces";
import { MailDomainSes } from "./ses/mail-domain";
import { MailSenderSes } from "./ses/mail-sender";

export const AwsLive = Layer.mergeAll(
  InboxStorageDsql,
  MessageStorageDsql,
  AttachmentStorageS3,
  AuthenticationCognito,
  MailDomainSes,
  MailSenderSes,
  RawMessagesS3,
  BouncesSes,
);
