import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import { EmailZone } from "#/infra/cloudflare/email/zone";
import ApiWorker from "#/infra/cloudflare/worker";

export default Alchemy.Stack(
  "Toth",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const worker = yield* ApiWorker;

    yield* EmailZone(worker.workerName);

    return { url: worker.url };
  }),
);
