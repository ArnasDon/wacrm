import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { addContactTagAndDispatch } from "@/lib/contacts/tag-events";
import { processWebhook } from "@/lib/whatsapp/webhook-processing";
import {
  admin, createChat, createCompany, dropCompany, inboundPayload, must, textMessage, type Company,
} from "@/test/db/harness";

import { runAutomationsForTrigger } from "./engine";
import { SUPPORTED_TRIGGERS } from "./trigger-meta";

let a: Company;
beforeAll(async () => {
  a = await createCompany("a");
});
afterAll(() => dropCompany(a));

async function automation(fields: Record<string, unknown>, step?: Record<string, unknown>) {
  const row = await must(
    admin.from("automations").insert({
      account_id: a.accountId, user_id: a.ownerId, name: "Prueba", trigger_config: {},
      is_active: true, ...fields,
    }).select("id").single(),
  );
  if (step) {
    await must(
      admin.from("automation_steps").insert({ automation_id: row.id, position: 0, ...step }).select("id"),
    );
  }
  return row.id as string;
}

test("todo disparador que se ofrece se ejecuta alguna vez", async () => {
  const tag = await must(
    admin.from("tags").insert({ account_id: a.accountId, user_id: a.ownerId, name: "VIP" }).select("id").single(),
  );
  const config: Record<string, unknown> = {
    keyword_match: { keywords: ["precio"], match_type: "contains" },
    interactive_reply: { reply_ids: ["opcion-1"] },
    tag_added: { tag_id: tag.id },
  };
  for (const type of SUPPORTED_TRIGGERS) {
    await automation({ trigger_type: type, trigger_config: config[type] ?? {} });
  }

  const from = "51999000222";
  await processWebhook(inboundPayload(a, textMessage(from, "precio")) as never);
  await processWebhook(
    inboundPayload(a, {
      ...textMessage(from, ""), type: "interactive", text: undefined,
      interactive: { type: "button_reply", button_reply: { id: "opcion-1", title: "Uno" } },
    }) as never,
  );
  const contact = await must(
    admin.from("contacts").select("id").eq("account_id", a.accountId).eq("phone", from).single(),
  );
  await addContactTagAndDispatch({
    db: admin, accountId: a.accountId, contactId: contact.id, tagId: tag.id,
  });

  // El webhook no espera a las automatizaciones.
  await expect
    .poll(async () => {
      const rows = await must(
        admin.from("automations").select("trigger_type").eq("account_id", a.accountId).gt("execution_count", 0),
      );
      return rows.map((row) => row.trigger_type).sort();
    }, { timeout: 10_000 })
    .toEqual([...SUPPORTED_TRIGGERS].sort());
  await admin.from("automations").delete().eq("account_id", a.accountId);
});

describe("assign_conversation solo elige a quien puede responder", () => {
  async function run(config: Record<string, unknown>) {
    const chat = await createChat(a);
    const id = await automation(
      { trigger_type: "new_message_received" },
      { step_type: "assign_conversation", step_config: config },
    );
    await runAutomationsForTrigger({
      accountId: a.accountId, triggerType: "new_message_received", contactId: chat.contactId,
    });
    await admin.from("automations").delete().eq("id", id);
    const row = await must(
      admin.from("conversations").select("assigned_agent_id").eq("id", chat.conversationId).single(),
    );
    return row.assigned_agent_id;
  }

  test("una persona concreta", async () => {
    expect(await run({ mode: "specific", agent_id: a.members.agent.userId })).toBe(a.members.agent.userId);
    expect(await run({ mode: "specific", agent_id: a.members.viewer.userId })).toBeNull();
  });

  test("reparto automático, aunque quien puede responder sea el más reciente", async () => {
    await must(
      admin.from("workspace_role_permissions").insert(
        ["admin", "supervisor", "agent"].map((role) => ({
          account_id: a.accountId, role, permission: "conversations.write", allowed: false,
        })),
      ).select(),
    );
    await must(
      admin.from("profiles").update({ created_at: new Date().toISOString() })
        .eq("user_id", a.ownerId).select("id"),
    );
    expect(await run({ mode: "round_robin" })).toBe(a.ownerId);
  });
});
