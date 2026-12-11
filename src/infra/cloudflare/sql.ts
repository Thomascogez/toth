export const insertInto = <Value>(table: string, row: Readonly<Record<string, Value>>) => {
  const columns = Object.keys(row);
  return {
    statement: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    values: Object.values(row),
  };
};
