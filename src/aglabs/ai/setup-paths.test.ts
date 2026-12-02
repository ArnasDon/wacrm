import { describe, expect, it } from "vitest";
import { getOnboardingStatus, ONBOARDING_PATH, TOM_AI_PATH } from "./setup-paths";

const complete = { completed: true, companyDone: true, whatsappConnected: true, aiConnected: true };

describe("onboarding status", () => {
  it("offers Tom's connection without restarting the finished wizard if only AI is missing", () => {
    expect(getOnboardingStatus({ ...complete, aiConnected: false })).toEqual({
      missing: ["ia"], autoStart: false, href: TOM_AI_PATH,
    });
  });

  it("does not ask legacy accounts to fill in company details again", () => {
    expect(getOnboardingStatus({ ...complete, companyDone: false }).missing).toEqual([]);
  });

  it("offers to finish skipped connections without forcing onboarding", () => {
    expect(getOnboardingStatus({ ...complete, whatsappConnected: false, aiConnected: false })).toEqual({
      missing: ["whatsapp", "ia"], autoStart: false, href: ONBOARDING_PATH,
    });
  });

  it("keeps the full tour for new companies and hides the reminder when all steps are done", () => {
    expect(getOnboardingStatus({ completed: false, companyDone: false, whatsappConnected: false, aiConnected: false })).toMatchObject({
      missing: ["empresa", "whatsapp", "ia"], autoStart: true,
    });
    expect(getOnboardingStatus(complete)).toMatchObject({ missing: [], autoStart: false });
  });
});
