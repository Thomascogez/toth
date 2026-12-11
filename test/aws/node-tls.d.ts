// The part of Node's `tls` the AWS harness uses to trust floci's CA. The
// project has no Node types: what it deploys runs on Workers and Lambda alike.
declare module "node:tls" {
  /** The CA certificates TLS clients trust when they name none, as PEM. */
  export function getCACertificates(type: "default"): ReadonlyArray<string>;
  /** Replaces the CA certificates TLS connections opened later trust when they name none. */
  export function setDefaultCACertificates(certs: ReadonlyArray<string>): void;
}
