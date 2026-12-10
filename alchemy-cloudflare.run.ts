import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import { EmailRouting } from "#/infra/cloudflare/email/routing";
import ApiWorker from "#/infra/cloudflare/worker";

export default Alchemy.Stack(
  "Toth",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const worker = yield* ApiWorker;

    yield* EmailRouting(worker.workerName);

    return { url: worker.url };
  }),
);
