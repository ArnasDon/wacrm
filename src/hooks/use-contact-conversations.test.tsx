import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const groups: string[][] = [];
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        in: (_column: string, ids: string[]) => {
          groups.push(ids);
          return { abortSignal: async () => ({ data: ids.map((id) => ({ id: `chat-${id}`, contact_id: id })), error: null }) };
        },
      }),
    }),
  }),
}));

import { useContactConversations } from "./use-contact-conversations";

it("resuelve el chat de cada contacto en consultas de 50 como máximo (BE-001)", async () => {
  const ids = Array.from({ length: 120 }, (_, i) => `c${i}`);
  const { result } = renderHook(() => useContactConversations(ids, true));
  await waitFor(() => expect(result.current.size).toBe(120));
  expect(groups.map((group) => group.length)).toEqual([50, 50, 20]);
  expect(result.current.get("c7")).toBe("chat-c7");
});
