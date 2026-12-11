import { Console } from "effect";
import { Argument, Flag } from "effect/cli";
import { getOrElse } from "effect/Option";
import type { Option } from "effect/Option";

import { rfc822 } from "#test/support/mime";

/**
 * What the mail scripts deliver: a message they write, or an RFC 822 file as
 * it is. The address is the envelope recipient, which mail services route by,
 * whatever the message's headers name.
 */
export const mailInput = {
  to: Argument.String("to").pipe(Argument.withDescription("The address to deliver to")),
  from: Flag.String("from").pipe(
    Flag.withDescription("The envelope sender, and the From of a written message"),
    Flag.withDefault("someone@example.org"),
  ),
  subject: Flag.String("subject").pipe(Flag.withDefault("Hello from a dev stack")),
  text: Flag.String("text").pipe(Flag.withDefault("Delivered by a toth mail script.")),
  eml: Flag.FileText("eml").pipe(
    Flag.withDescription("An RFC 822 message to deliver as it is, in place of a written one"),
    Flag.optional,
  ),
};

export const rawMessage = (input: {
  readonly to: string;
  readonly from: string;
  readonly subject: string;
  readonly text: string;
  readonly eml: Option<string>;
}) => getOrElse(input.eml, () => rfc822(input));

export const reportDelivery = (recipient: string, rejection: string | null) =>
  Console.log(
    rejection === null ? `Accepted for ${recipient}` : `Rejected for ${recipient}: ${rejection}`,
  );
