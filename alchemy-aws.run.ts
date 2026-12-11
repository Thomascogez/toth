import * as AWS from "@alchemy.run/aws";
import * as Alchemy from "alchemy";

import { TothAws } from "#/infra/aws/stack";

export default Alchemy.Stack("Toth", { providers: AWS.providers(), state: AWS.state() }, TothAws);
