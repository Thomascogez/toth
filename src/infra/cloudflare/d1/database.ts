import * as Cloudflare from "@alchemy.run/cloudflare";

/** The inbox directory: one row per inbox, looked up by address for every inbound message. */
export const Database = Cloudflare.D1.Database("Database", {
  // Relative to the directory Alchemy runs from.
  migrations: "./src/infra/cloudflare/d1/migrations",
});
