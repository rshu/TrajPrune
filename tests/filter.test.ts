import { describe, expect, it } from "vitest";
import { filterSessions } from "../src/shared/filter.js";
import {
  agentForSource,
  type SessionSummary,
  type StorageSource,
} from "../src/shared/types.js";

function makeSession(
  id: string,
  source: StorageSource,
  updatedIso: string,
  overrides: Partial<SessionSummary> = {}
): SessionSummary {
  const updatedMs = Date.parse(updatedIso);
  return {
    key: `${source}:${id}`,
    id,
    agent: agentForSource(source),
    source,
    title: `Session ${id}`,
    slug: id,
    projectId: "proj_1",
    directory: "/Users/dev/app",
    parentId: null,
    parentKey: null,
    childKeys: [],
    isSubagent: false,
    version: "2.3.0",
    model: "anthropic/claude-sonnet-4.5",
    timeCreated: updatedMs - 3600_000,
    timeUpdated: updatedMs,
    timeArchived: null,
    messageCount: 4,
    partCount: 8,
    eventCount: source === "sqlite-v2" ? 40 : 0,
    hasDiff: false,
    bytes: {
      session: 512,
      messages: 2048,
      parts: 4096,
      events: source === "sqlite-v2" ? 20_000 : 0,
      diffs: 0,
      total: source === "sqlite-v2" ? 26_656 : 6656,
    },
    cost: 0.1,
    tokensInput: 1000,
    tokensOutput: 500,
    tokensReasoning: 0,
    duplicateInSources: [],
    isMigratedLegacy: false,
    ...overrides,
  };
}

describe("filterSessions date ranges and facets", () => {
  // Reference "now": Dec 18, 2026 12:00 local-ish
  const nowMs = new Date(2026, 11, 18, 12, 0, 0).getTime();

  const sample: SessionSummary[] = [
    makeSession("nov_old", "json-v1", "2026-11-10T10:00:00"),
    makeSession("dec_01", "sqlite-v1", "2026-12-01T08:30:00", {
      isMigratedLegacy: true,
    }),
    makeSession("dec_09", "sqlite-v2", "2026-12-09T14:00:00", {
      directory: "/Users/dev/api",
    }),
    makeSession("dec_15_late", "sqlite-v2", "2026-12-15T22:45:00", {
      isSubagent: true,
      parentId: "dec_09",
    }),
    makeSession("dec_16", "sqlite-v2", "2026-12-16T09:00:00"),
    makeSession("dec_18", "sqlite-v2", "2026-12-18T10:00:00"),
  ];

  it("filters sessions less than 7 days old (within_days)", () => {
    const res = filterSessions(sample, {
      dateMode: "within_days",
      days: 7,
      nowMs,
    });
    expect(res.map((s) => s.id)).toEqual(["dec_18", "dec_16", "dec_15_late"]);
  });

  it("filters sessions older than 30 days (older_than_days)", () => {
    const res = filterSessions(sample, {
      dateMode: "older_than_days",
      days: 30,
      nowMs,
    });
    expect(res.map((s) => s.id)).toEqual(["nov_old"]);
  });

  it("filters inclusive custom range Dec 1 – Dec 15", () => {
    const res = filterSessions(sample, {
      dateMode: "between",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-15",
      nowMs,
    });
    expect(res.map((s) => s.id)).toEqual(["dec_15_late", "dec_09", "dec_01"]);
  });

  it("supports inverted range (everything OUTSIDE Dec 1 – Dec 15)", () => {
    const res = filterSessions(sample, {
      dateMode: "between",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-15",
      invertDateRange: true,
      nowMs,
    });
    expect(res.map((s) => s.id)).toEqual(["dec_18", "dec_16", "nov_old"]);
  });

  it("combines storage source, project, role, duplicate, and size filters", () => {
    expect(
      filterSessions(sample, { sources: ["json-v1", "sqlite-v1"] }).map(
        (s) => s.id
      )
    ).toEqual(["dec_01", "nov_old"]);

    expect(
      filterSessions(sample, { onlyLegacyDuplicates: true }).map((s) => s.id)
    ).toEqual(["dec_01"]);

    expect(
      filterSessions(sample, { roleFilter: "subagents" }).map((s) => s.id)
    ).toEqual(["dec_15_late"]);

    expect(
      filterSessions(sample, { project: "/Users/dev/api" }).map((s) => s.id)
    ).toEqual(["dec_09"]);

    expect(
      filterSessions(sample, { minBytes: 20_000 }).every(
        (s) => s.source === "sqlite-v2"
      )
    ).toBe(true);
  });

  it("filters by agent and searches git branches", () => {
    const withClaude: SessionSummary[] = [
      ...sample,
      makeSession("cc_001", "claude-jsonl", "2026-12-17T12:00:00", {
        gitBranch: "feat/passkeys",
      }),
    ];

    expect(
      filterSessions(withClaude, { agents: ["claude-code"] }).map((s) => s.id)
    ).toEqual(["cc_001"]);

    expect(
      filterSessions(withClaude, { agents: ["opencode"] }).every(
        (s) => s.agent === "opencode"
      )
    ).toBe(true);

    expect(
      filterSessions(withClaude, { search: "passkeys" }).map((s) => s.id)
    ).toEqual(["cc_001"]);

    const withCodex: SessionSummary[] = [
      ...withClaude,
      makeSession("cx_user", "codex-sqlite", "2026-12-17T15:00:00", {
        threadKind: "user",
      }),
      makeSession("cx_sub", "codex-sqlite", "2026-12-17T14:00:00", {
        isSubagent: true,
        threadKind: "subagent",
        agentNickname: "Maxwell",
      }),
      makeSession("cx_guard", "codex-sqlite", "2026-12-17T13:00:00", {
        isSubagent: true,
        threadKind: "guardian_review",
      }),
    ];

    expect(
      filterSessions(withCodex, {
        agents: ["codex"],
        roleFilter: "root",
      }).map((s) => s.id)
    ).toEqual(["cx_user"]);

    expect(
      filterSessions(withCodex, {
        agents: ["codex"],
        roleFilter: "subagents",
      }).map((s) => s.id)
    ).toEqual(["cx_sub"]);

    expect(
      filterSessions(withCodex, {
        agents: ["codex"],
        roleFilter: "guardian",
      }).map((s) => s.id)
    ).toEqual(["cx_guard"]);

    expect(
      filterSessions(withCodex, { search: "maxwell" }).map((s) => s.id)
    ).toEqual(["cx_sub"]);
  });
});
