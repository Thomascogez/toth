import { runAllSuites } from "#test/suites/all";
import { setupLocalFunction } from "./harness";
import { receiptEvents } from "./receipt-events";

const target = setupLocalFunction();
runAllSuites(target);
receiptEvents(target);
