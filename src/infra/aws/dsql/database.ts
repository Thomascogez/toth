import * as DSQL from "@alchemy.run/aws/DSQL";

export const Database = DSQL.Cluster("Database", {
  // Relative to the directory Alchemy runs from.
  migrations: "./src/infra/aws/dsql/migrations",
});
