import type { Effect } from "effect";
import { Schema, SchemaTransformation } from "effect";

/**
 * One side of an inbox's address. Without whitespace, `@` or angle brackets,
 * `username@domain` reads back as the same two parts in `recipientAddress`.
 */
const AddressPart = Schema.String.check(
  Schema.isPattern(/^[^\s@<>]+$/u, {
    message: "Expected a non-empty value without whitespace, @, < or >",
  }),
);

export const Username = AddressPart.pipe(Schema.brand("Username"));

/** Mail domains are case-insensitive: inboxes keep theirs lower-cased. */
export const Domain = AddressPart.pipe(
  Schema.decode(SchemaTransformation.toLowerCase()),
  Schema.brand("Domain"),
);
export type Domain = typeof Domain.Type;

/** The address an inbox receives mail at, as inboxes are looked up by. */
export const Address = Schema.Struct({ username: Username, domain: Domain });
export type Address = typeof Address.Type;

/**
 * The inbox address an SMTP envelope recipient (`user@domain`) names. Fails
 * when it names none an inbox could have.
 */
export const recipientAddress = (recipient: string): Effect.Effect<Address, Schema.SchemaError> => {
  const at = recipient.lastIndexOf("@");
  return Schema.decodeUnknownEffect(Address)({
    username: at === -1 ? "" : recipient.slice(0, at),
    domain: recipient.slice(at + 1),
  });
};

/**
 * An inbox as stored. Its address is read back as it was written, even if it
 * predates today's address rules: those apply where inboxes are created
 * (`inbox_create`'s parameters) and looked up (`Address`).
 */
export class Inbox extends Schema.Class<Inbox>("Inbox")({
  id: Schema.String,
  domain: Schema.String,
  username: Schema.String,
  name: Schema.String,
  createdAt: Schema.Date,
}) {}
