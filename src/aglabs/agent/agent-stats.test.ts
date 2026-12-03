import { describe, expect, it } from "vitest";
import { agentStatsLine, parseAgentStats } from "./agent-stats";

describe("agent stats", () => {
  it("reads the RPC result, tolerating strings and missing fields", () => {
    expect(parseAgentStats({ conversations: 12, withoutTeam: "9", handedOff: 3 })).toEqual({
      conversations: 12,
      withoutTeam: 9,
      handedOff: 3,
    });
    expect(parseAgentStats({})).toEqual({ conversations: 0, withoutTeam: 0, handedOff: 0 });
    expect(parseAgentStats(null)).toBeNull();
  });

  it("writes one short line, singular or plural", () => {
    expect(agentStatsLine({ conversations: 12, withoutTeam: 9, handedOff: 3 })).toBe(
      "12 conversas · 9 sem a equipe · 3 passadas para a equipe",
    );
    expect(agentStatsLine({ conversations: 1, withoutTeam: 0, handedOff: 1 })).toBe(
      "1 conversa · 0 sem a equipe · 1 passada para a equipe",
    );
    expect(agentStatsLine({ conversations: 2, withoutTeam: 2, handedOff: 0 })).toBe("2 conversas · 2 sem a equipe");
  });

  it("shows nothing before the first conversation", () => {
    expect(agentStatsLine({ conversations: 0, withoutTeam: 0, handedOff: 0 })).toBeNull();
    expect(agentStatsLine(null)).toBeNull();
  });
});
