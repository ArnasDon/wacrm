export const ONBOARDING_PATH = "/bem-vindo";
export const TOM_AI_PATH = "/assistente/conectar";

/** Finishing the guided tour does not finish a connection that was skipped. */
export function getOnboardingStatus({
  completed, companyDone, whatsappConnected, aiConnected,
}: {
  completed: boolean;
  companyDone: boolean;
  whatsappConnected: boolean;
  aiConnected: boolean;
}) {
  const missing: ("empresa" | "whatsapp" | "ia")[] = [];
  if (!completed && !companyDone) missing.push("empresa");
  if (!whatsappConnected) missing.push("whatsapp");
  if (!aiConnected) missing.push("ia");
  return {
    missing,
    autoStart: !completed && missing.length > 0,
    // If only IA is missing, go directly to Tom's connection. The regular
    // wizard remains available when there are also other steps to complete.
    href: missing.length === 1 && missing[0] === "ia" ? TOM_AI_PATH : ONBOARDING_PATH,
  };
}
