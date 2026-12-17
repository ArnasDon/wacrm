import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, test, vi } from "vitest";

import messages from "../../../../messages/es.json";
import ResetPasswordPage from "./page";

const updateUser = vi.hoisted(() => vi.fn(async () => ({ error: null })));
const client = vi.hoisted(() => ({
  auth: { getSession: async () => ({ data: { session: {} } }), updateUser },
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => client }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

async function submit(password: string) {
  const { container } = render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <ResetPasswordPage />
    </NextIntlClientProvider>,
  );
  const [first, second] = await vi.waitFor(() => {
    const fields = container.querySelectorAll<HTMLInputElement>("input[minlength]");
    expect(fields).toHaveLength(2);
    return fields;
  });
  fireEvent.change(first, { target: { value: password } });
  fireEvent.change(second, { target: { value: password } });
  fireEvent.submit(container.querySelector("form")!);
}

test("una contraseña de 7 caracteres se rechaza (AUTHZ-010)", async () => {
  await submit("1234567");
  expect(await screen.findByText(/al menos 8 caracteres/)).toBeTruthy();
  expect(updateUser).not.toHaveBeenCalled();
});

test("una de 8 se guarda", async () => {
  await submit("12345678");
  await vi.waitFor(() => expect(updateUser).toHaveBeenCalledWith({ password: "12345678" }));
});
