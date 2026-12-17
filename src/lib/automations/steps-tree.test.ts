import { beforeEach, expect, test, vi } from "vitest";

const rpc = vi.fn();
const calls: string[] = [];
const from = vi.fn(() => ({
  delete: () => ({
    eq: async () => {
      calls.push("delete");
      return { error: null };
    },
  }),
  insert: async (rows: unknown[]) => {
    calls.push(`insert ${rows.length}`);
    return { error: null };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => ({ rpc, from }) }));

import { replaceSteps } from "./steps-tree";

const steps = [{ step_type: "wait", step_config: { amount: 1 } }];

beforeEach(() => {
  calls.length = 0;
});

test("sin la función de la 082, guarda como antes", async () => {
  rpc.mockResolvedValue({ error: { code: "PGRST202", message: "not found" } });
  expect(await replaceSteps("a1", steps)).toBeNull();
  expect(calls).toEqual(["delete", "insert 1"]);
});

test("un fallo de la función no borra nada por otro camino", async () => {
  rpc.mockResolvedValue({ error: { code: "23502", message: "null value" } });
  expect(await replaceSteps("a1", steps)).toBe("null value");
  expect(calls).toEqual([]);
});
