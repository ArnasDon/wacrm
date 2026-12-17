import { beforeAll, expect, test } from "vitest";

import { admin, createCompany, must } from "@/test/db/harness";

import { loadStepsTree, replaceSteps, type BuilderStepInput } from "./steps-tree";

let automationId: string;

beforeAll(async () => {
  const company = await createCompany("steps");
  const row = await must(
    admin
      .from("automations")
      .insert({ account_id: company.accountId, user_id: company.ownerId, name: "Pasos", trigger_type: "tag_added" })
      .select("id")
      .single(),
  );
  automationId = row.id;
});

const wait = (amount: number): BuilderStepInput => ({ step_type: "wait", step_config: { amount, unit: "hours" } });
const saved = async () =>
  (await loadStepsTree(automationId)).map(({ step_type, step_config, branches }) => ({
    step_type,
    step_config,
    yes: branches.yes.map((step) => step.step_config),
    no: branches.no.map((step) => step.step_config),
  }));

test("guardar sustituye los pasos y conserva ramas, orden e identificadores", async () => {
  expect(await replaceSteps(automationId, [wait(1)])).toBeNull();
  expect(
    await replaceSteps(automationId, [
      { step_type: "condition", step_config: { subject: "tag" }, branches: { yes: [wait(2), wait(3)], no: [wait(4)] } },
      wait(5),
    ]),
  ).toBeNull();
  const expected = [
    {
      step_type: "condition",
      step_config: { subject: "tag" },
      yes: [{ amount: 2, unit: "hours" }, { amount: 3, unit: "hours" }],
      no: [{ amount: 4, unit: "hours" }],
    },
    { step_type: "wait", step_config: { amount: 5, unit: "hours" }, yes: [], no: [] },
  ];
  expect(await saved()).toEqual(expected);

  const before = await loadStepsTree(automationId);
  expect(await replaceSteps(automationId, before)).toBeNull();
  expect(await loadStepsTree(automationId)).toEqual(before);
});

test("si un paso no se puede guardar, quedan los anteriores", async () => {
  expect(await replaceSteps(automationId, [wait(7), wait(8)])).toBeNull();
  const before = await loadStepsTree(automationId);

  const broken = { ...wait(9), step_type: null } as unknown as BuilderStepInput;
  expect(await replaceSteps(automationId, [wait(9), broken])).not.toBeNull();
  expect(await loadStepsTree(automationId)).toEqual(before);
});

test("sin pasos, la automatización queda vacía", async () => {
  expect(await replaceSteps(automationId, [wait(1)])).toBeNull();
  expect(await replaceSteps(automationId, [])).toBeNull();
  expect(await loadStepsTree(automationId)).toEqual([]);
});
