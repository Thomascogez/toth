import { Schema } from "effect";

/** A time as `Date.prototype.toISOString` writes it. */
const IsoTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u, {
    message: "Expected an ISO 8601 time",
  }),
);

const Address = Schema.Struct({ address: Schema.String, name: Schema.NullOr(Schema.String) });

export const WireInbox = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  username: Schema.String,
  name: Schema.String,
  createdAt: IsoTime,
});

export const WireSummary = Schema.Struct({
  id: Schema.String,
  inboxId: Schema.String,
  threadId: Schema.String,
  direction: Schema.Literals(["received", "sent"]),
  from: Address,
  to: Schema.Array(Address),
  cc: Schema.Array(Address),
  replyTo: Schema.Array(Address),
  subject: Schema.String,
  snippet: Schema.String,
  receivedAt: IsoTime,
  read: Schema.Boolean,
  internetMessageId: Schema.NullOr(Schema.String),
  attachments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      messageId: Schema.String,
      filename: Schema.String,
      mimeType: Schema.String,
      size: Schema.Number,
    }),
  ),
});

export const WireMessage = Schema.Struct({
  ...WireSummary.fields,
  text: Schema.NullOr(Schema.String),
  html: Schema.NullOr(Schema.String),
});

export const WireThread = Schema.Struct({
  id: Schema.String,
  inboxId: Schema.String,
  subject: Schema.String,
  snippet: Schema.String,
  messageCount: Schema.Number,
  unreadCount: Schema.Number,
  lastMessageAt: IsoTime,
});

/**
 * `content` as a tool sent it, decoded with `schema`, which must name every
 * field: anything else reaching agents, such as an attachment's storage key,
 * fails the decode.
 */
export const fromWire = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  content: unknown,
) => Schema.decodeUnknownSync(schema)(content, { onExcessProperty: "error" });
