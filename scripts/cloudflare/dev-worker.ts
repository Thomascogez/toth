import { Config } from "effect";

/**
 * Where `vp run dev:cloudflare` serves the Worker: Alchemy's first free port
 * from 1337, as its output says. `CLOUDFLARE_DEV_URL` names another.
 */
export const devWorkerUrl = Config.String("CLOUDFLARE_DEV_URL").pipe(
  Config.withDefault("http://localhost:1337"),
);
