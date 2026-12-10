/**
 * An INSERT of `row` into `table`, each value bound under the column that
 * names it, so a value can never land in another column.
 */
export const insertInto = <Value>(table: string, row: Readonly<Record<string, Value>>) => {
  const columns = Object.keys(row);
  return {
    statement: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    values: Object.values(row),
  };
};
