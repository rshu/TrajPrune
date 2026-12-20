import { describe, expect, it } from "vitest";
import { filterSessions } from "../src/shared/filter.js";
import {
  groupSessionsByProject,
  normalizeProjectPath,
  sortProjects,
  UNASSIGNED_PROJECT_KEY,
} from "../src/shared/projects.js";
import type { SessionSummary } from "../src/shared/types.js";

function makeSession(overrides: Partial<SessionSummary>): SessionSummary {
  return {
    key: "codex-sqlite:s1",
    id: "s1",
    agent: "codex",
    source: "codex-sqlite",
    title: "Session",
    slug: null,
    projectId: "/Users/dev/acme",
    directory: "/Users/dev/acme",
    parentId: null,
    parentKey: null,
    childKeys: [],
    isSubagent: false,
    version: "1.0.0",
    model: null,
    timeCreated: 1_700_000_000_000,
    timeUpdated: 1_700_000_000_000,
    timeArchived: null,
    messageCount: 1,
    partCount: 1,
    eventCount: 0,
    hasDiff: false,
    bytes: {
      session: 100,
      messages: 1000,
      parts: 0,
      events: 0,
      diffs: 0,
      total: 1100,
    },
    cost: null,
    tokensInput: null,
    tokensOutput: null,
    tokensReasoning: null,
    duplicateInSources: [],
    isMigratedLegacy: false,
    ...overrides,
  };
}

describe("Project grouping, normalization, and sorting", () => {
  it("normalizes trailing slashes while preserving root paths", () => {
    expect(normalizeProjectPath("/Users/dev/repo/")).toBe("/Users/dev/repo");
    expect(normalizeProjectPath("/Users/dev/repo///")).toBe("/Users/dev/repo");
    expect(normalizeProjectPath("/")).toBe("/");
    expect(normalizeProjectPath("C:\\")).toBe("C:\\");
    expect(normalizeProjectPath("  ")).toBe("");
    expect(normalizeProjectPath(null)).toBe("");
  });

  it("groups multi-agent sessions by normalized path, disambiguates basenames, and aggregates sizes & flags", () => {
    const sessions: SessionSummary[] = [
      makeSession({
        key: "codex-sqlite:c1",
        id: "c1",
        agent: "codex",
        directory: "/Users/dev/alpha/app/",
        bytes: {
          session: 0,
          messages: 5000,
          parts: 0,
          events: 0,
          diffs: 0,
          visualizations: 20_000,
          total: 25_000,
        },
        timeUpdated: 2000,
      }),
      makeSession({
        key: "claude-jsonl:cc1",
        id: "cc1",
        agent: "claude-code",
        source: "claude-jsonl",
        directory: "/Users/dev/alpha/app",
        isActive: true,
        bloatBytes: 8000,
        bytes: {
          session: 0,
          messages: 2000,
          parts: 0,
          events: 0,
          diffs: 0,
          total: 10_000,
        },
        timeUpdated: 3000,
      }),
      makeSession({
        key: "codex-sqlite:g1",
        id: "g1",
        agent: "codex",
        directory: "/Users/dev/alpha/app",
        isSubagent: true,
        threadKind: "guardian_review",
        bytes: {
          session: 0,
          messages: 500,
          parts: 0,
          events: 0,
          diffs: 0,
          total: 500,
        },
        timeUpdated: 1000,
      }),
      makeSession({
        key: "opencode:oc1",
        id: "oc1",
        agent: "opencode",
        source: "sqlite-v2",
        directory: "/private/tmp/beta/app",
        bytes: {
          session: 100,
          messages: 900,
          parts: 0,
          events: 0,
          diffs: 0,
          total: 1000,
        },
        timeUpdated: 4000,
      }),
      makeSession({
        key: "sqlite-v1:orphan",
        id: "orphan",
        agent: "opencode",
        source: "sqlite-v1",
        directory: null,
        projectId: null,
        bytes: {
          session: 50,
          messages: 50,
          parts: 0,
          events: 0,
          diffs: 0,
          total: 100,
        },
        timeUpdated: 500,
      }),
    ];

    const projects = groupSessionsByProject(sessions, {
      "/Users/dev/alpha/app": true,
      "/private/tmp/beta/app": false,
    });

    expect(projects.length).toBe(3);

    const alpha = projects.find((p) => p.key === "/Users/dev/alpha/app")!;
    const beta = projects.find((p) => p.key === "/private/tmp/beta/app")!;
    const unassigned = projects.find((p) => p.key === UNASSIGNED_PROJECT_KEY)!;

    // Colliding basenames ("app") are disambiguated with parent folder
    expect(alpha.label).toBe("alpha/app");
    expect(beta.label).toBe("beta/app");

    expect(alpha.agents).toEqual(["claude-code", "codex"]);
    expect(alpha.sessionCount).toBe(3);
    expect(alpha.rootSessionCount).toBe(2);
    expect(alpha.guardianCount).toBe(1);
    expect(alpha.activeSessionCount).toBe(1);
    expect(alpha.totalBytes).toBe(35_500);
    expect(alpha.bloatBytes).toBe(8000);
    expect(alpha.visualizationsBytes).toBe(20_000);
    expect(alpha.claudeBloatSessionKeys).toEqual(["claude-jsonl:cc1"]);
    expect(alpha.directoryExists).toBe(true);
    expect(alpha.isTempPath).toBe(false);
    expect(alpha.timeUpdated).toBe(3000);

    expect(beta.directoryExists).toBe(false);
    expect(beta.isTempPath).toBe(true);

    expect(unassigned.path).toBeNull();
    expect(unassigned.sessionCount).toBe(1);

    // Sorting checks
    expect(sortProjects(projects, "totalBytes", "desc")[0].key).toBe(
      "/Users/dev/alpha/app"
    );
    expect(sortProjects(projects, "timeUpdated", "desc")[0].key).toBe(
      "/private/tmp/beta/app"
    );

    // Filter matching with trailing slash and unassigned key
    expect(
      filterSessions(sessions, { project: "/Users/dev/alpha/app/" }).length
    ).toBe(3);
    expect(
      filterSessions(sessions, { project: UNASSIGNED_PROJECT_KEY }).map(
        (s) => s.id
      )
    ).toEqual(["orphan"]);
  });
});
