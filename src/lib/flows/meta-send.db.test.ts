import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { createChat, createCompany, dropCompany, provider, type Company } from "@/test/db/harness";

import {
  engineSendInteractiveButtons, engineSendInteractiveList, engineSendMedia, engineSendText,
} from "./meta-send";

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany("a");
  b = await createCompany("b");
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => provider.reset());

type Target = { accountId: string; userId: string; contactId: string; conversationId: string };
const button = { id: "si", title: "Sí" };

test.each([
  ["texto", (to: Target) => engineSendText({ ...to, text: "Hola" })],
  ["multimedia", (to: Target) => engineSendMedia({ ...to, kind: "image", link: "https://example.com/a.png" })],
  ["botones", (to: Target) => engineSendInteractiveButtons({ ...to, bodyText: "¿Sigues?", buttons: [button] })],
  ["lista", (to: Target) =>
    engineSendInteractiveList({ ...to, bodyText: "Elige", buttonLabel: "Ver", sections: [{ title: "Opciones", rows: [button] }] })],
])("un flujo envía %s solo por el chat del contacto (UPS-010)", async (_kind, send) => {
  const own = await createChat(a);
  const others = [await createChat(a), await createChat(b)];
  const to = { accountId: a.accountId, userId: a.ownerId, contactId: own.contactId };
  for (const other of others) {
    await expect(send({ ...to, conversationId: other.conversationId })).rejects.toThrow(/conversation not found/);
  }
  expect(provider.calls).toEqual([]);
  await send({ ...to, conversationId: own.conversationId });
  expect(provider.sentTo(own.phone)).toHaveLength(1);
});
