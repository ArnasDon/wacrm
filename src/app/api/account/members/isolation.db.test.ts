import { readFile } from "node:fs/promises";

import { Client } from "pg";
import { expect, test } from "vitest";

// Una sola puerta para la matriz: aquí, con psql y en CI corre el mismo SQL.
// Cómo añadir tablas, referencias y reglas: en la cabecera del archivo.
test("matriz de aislamiento por tabla, rol y operación (TEST-005)", async () => {
  const matrix = await readFile("supabase/tests/isolation_matrix.sql", "utf8");
  const db = new Client({ connectionString: process.env.TEST_DB_URL });
  const notices: string[] = [];
  db.on("notice", (notice) => notices.push(notice.message ?? ""));
  await db.connect();
  try {
    await db.query(matrix);
  } finally {
    await db.end();
  }
  expect(notices.join("\n")).toMatch(/Matriz de aislamiento: \d+ comprobaciones/);
});
