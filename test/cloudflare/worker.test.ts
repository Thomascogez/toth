import { runAllSuites } from "#test/suites/all";
import { setupLocalWorker } from "./harness";

runAllSuites(setupLocalWorker());
