"use client";

import { useAuth } from "@/hooks/use-auth";

/** Delete controls: rendered for the account owner only (the database enforces it too). */
export function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { accountRole } = useAuth();
  return accountRole === "owner" ? <>{children}</> : null;
}
