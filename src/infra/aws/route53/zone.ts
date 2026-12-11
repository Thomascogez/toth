import * as Route53 from "@alchemy.run/aws/Route53";
import type * as SES from "@alchemy.run/aws/SES";
import * as Route53Api from "@distilled.cloud/aws/route-53";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Effect } from "effect";

import { StackRegion } from "#/infra/aws/region";
import { MailZone, SendingDomain } from "#/infra/aws/ses/domains";
import { MailFromDomain, SendingIdentity } from "#/infra/aws/ses/identity";

/**
 * The hosted zone for `MailZone`, whose name servers the user adds at the
 * domain's parent: once delegated, they must never change. So destroying a
 * stage keeps the zone, and a stage takes over a zone already deployed. The
 * id "Zone" names the zone: changing it would create another, with other
 * name servers.
 */
export const HostedZone = Effect.gen(function* () {
  return yield* Route53.HostedZone("Zone", { name: yield* MailZone }).pipe(
    Alchemy.RemovalPolicy.retain(),
    Alchemy.AdoptPolicy.adopt(),
  );
});

/** A TXT record's value, which Route 53 takes quoted. */
const quoted = (value: string) => `"${value}"`;

/** The DMARC policy written when the zone has none: it only asks for reports to nobody. */
const dmarcPolicy = "v=DMARC1; p=none;";

/**
 * The values of the TXT record at `_dmarc.<domain>`, in the public hosted
 * zone named `domain` this account has: none while there is no such zone or
 * record, as on a first deploy.
 */
const dmarcRecordOf = Effect.fn("dmarcRecordOf")(function* (domain: string) {
  const zoneName = `${domain}.`;
  // Zones of one name are listed together, private ones among them: read a page, the most
  // Route 53 gives, rather than the first zone, which may not be the public one.
  const zones = yield* Route53Api.listHostedZonesByName({ DNSName: zoneName, MaxItems: 100 });
  const zone = zones.HostedZones?.find(
    (candidate) => candidate.Name === zoneName && candidate.Config?.PrivateZone !== true,
  );
  if (zone === undefined) {
    return [];
  }
  const recordName = `_dmarc.${zoneName}`;
  const records = yield* Route53Api.listResourceRecordSets({
    HostedZoneId: zone.Id,
    StartRecordName: recordName,
    StartRecordType: "TXT",
    MaxItems: 1,
  });
  const record = records.ResourceRecordSets?.find(
    (candidate) => candidate.Name === recordName && candidate.Type === "TXT",
  );
  return (record?.ResourceRecords ?? []).map((entry) => entry.Value);
});

/**
 * The regions of `StackRegion` whose Easy DKIM records point at
 * `dkim.<region>.amazonses.com`, not `dkim.amazonses.com`: AWS General
 * Reference, "Amazon SES endpoints", DKIM domains.
 */
const regionalDkim = new Set(["ap-northeast-3"]);

/**
 * The DNS records mail needs in `zone`, the hosted zone of `MailZone`. The
 * MAIL FROM domain's MX and SPF records make SPF align with the sending
 * domain, so DMARC passes on SES's signature or SPF. `_dmarc.<zone>` gets a
 * monitoring-only policy unless the zone has a DMARC record of another value;
 * one with this policy is taken for the stack's, so a redeploy keeps it.
 * Receivers read DMARC at the From domain, then at its organizational domain
 * (RFC 7489), so the record applies to the sending domain's mail only when the
 * zone is the sending domain or its organizational domain. The sending domain's records go in the
 * zone, so it must be the zone or lie under it.
 */
export const MailZoneRecords = Effect.fn("MailZoneRecords")(function* (
  zone: Effect.Success<typeof HostedZone>,
) {
  const region = yield* StackRegion;
  const mailZone = yield* MailZone;
  const sendingDomain = yield* SendingDomain;
  const identity: SES.EmailIdentity = yield* SendingIdentity;
  if (sendingDomain !== mailZone && !sendingDomain.endsWith(`.${mailZone}`)) {
    return yield* Effect.die(
      new Error(
        `The sending domain ${sendingDomain} is outside the zone ${mailZone}, where its DNS records go`,
      ),
    );
  }
  const existingDmarc = yield* dmarcRecordOf(mailZone).pipe(Effect.orDie);
  const ttl = "1 hour";

  yield* Route53.Record("InboundMx", {
    hostedZoneId: zone.id,
    name: mailZone,
    type: "MX",
    ttl,
    records: [`10 inbound-smtp.${region}.amazonaws.com`],
  });

  const dkimDomain = regionalDkim.has(region)
    ? `dkim.${region}.amazonses.com`
    : "dkim.amazonses.com";
  // SES generates three tokens, always.
  for (const index of [0, 1, 2]) {
    const token = identity.dkimTokens.pipe(Output.map((tokens) => tokens[index] ?? ""));
    yield* Route53.Record(`Dkim${index}`, {
      hostedZoneId: zone.id,
      name: token.pipe(Output.map((value) => `${value}._domainkey.${sendingDomain}`)),
      type: "CNAME",
      ttl,
      records: [token.pipe(Output.map((value) => `${value}.${dkimDomain}`))],
    });
  }

  const mailFrom = yield* MailFromDomain;
  yield* Route53.Record("MailFromMx", {
    hostedZoneId: zone.id,
    name: mailFrom,
    type: "MX",
    ttl,
    records: [`10 feedback-smtp.${region}.amazonses.com`],
  });
  yield* Route53.Record("MailFromSpf", {
    hostedZoneId: zone.id,
    name: mailFrom,
    type: "TXT",
    ttl,
    records: [quoted("v=spf1 include:amazonses.com ~all")],
  });

  if (existingDmarc.every((value) => value === quoted(dmarcPolicy))) {
    yield* Route53.Record("Dmarc", {
      hostedZoneId: zone.id,
      name: `_dmarc.${mailZone}`,
      type: "TXT",
      ttl,
      records: [quoted(dmarcPolicy)],
    });
  }
});
