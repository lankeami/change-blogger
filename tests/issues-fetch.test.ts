import { describe, it, expect, vi } from "vitest";
import type { Octokit } from "@octokit/rest";
import { buildIssuesData, fetchOrgIssues } from "../src/github.js";
import type { Config, OrgIssue } from "../src/types.js";

type Page = { data: unknown[] };

interface FakeRepo {
  name: string;
  html_url: string;
  archived: boolean;
  private?: boolean;
  has_issues?: boolean;
}

function rawIssue(overrides: Record<string, unknown> = {}) {
  return {
    number: 1,
    title: "Something is broken",
    html_url: "https://github.com/acme/alpha/issues/1",
    state: "open",
    state_reason: null,
    user: { login: "alice" },
    assignees: [{ login: "bob" }],
    labels: [{ name: "bug" }, "triage"],
    created_at: "2026-01-01T00:00:00Z",
    closed_at: null,
    updated_at: "2026-01-02T00:00:00Z",
    comments: 3,
    ...overrides,
  };
}

/**
 * Builds a fake Octokit whose paginate.iterator yields the configured pages
 * for repos.listForOrg and issues.listForRepo (keyed by repo name).
 */
function fakeOctokit(
  repoPages: FakeRepo[][],
  issuePagesByRepo: Record<string, unknown[][]>,
  issueErrorsByRepo: Record<string, Error> = {}
) {
  const listForOrg = vi.fn();
  const listForRepo = vi.fn();
  const calls: Array<{ fn: unknown; params: Record<string, unknown> }> = [];

  async function* iterate(
    pages: unknown[][],
    error?: Error
  ): AsyncGenerator<Page> {
    for (const data of pages) yield { data };
    if (error) throw error;
  }

  const iterator = vi.fn((fn: unknown, params: Record<string, unknown>) => {
    calls.push({ fn, params });
    if (fn === listForOrg) return iterate(repoPages);
    if (fn === listForRepo) {
      const name = params.repo as string;
      return iterate(issuePagesByRepo[name] ?? [], issueErrorsByRepo[name]);
    }
    throw new Error("unexpected endpoint");
  });

  const rateLimitGet = vi.fn(async () => ({
    data: { rate: { remaining: 4321 } },
  }));

  const octokit = {
    paginate: { iterator },
    rest: {
      repos: { listForOrg },
      issues: { listForRepo },
      rateLimit: { get: rateLimitGet },
    },
  } as unknown as Octokit;

  return { octokit, calls, listForOrg, listForRepo, rateLimitGet };
}

const repo = (
  name: string,
  archived = false,
  isPrivate = false
): FakeRepo => ({
  name,
  html_url: `https://github.com/acme/${name}`,
  archived,
  private: isPrivate,
});

describe("fetchOrgIssues", () => {
  it("maps raw issues to OrgIssue objects", async () => {
    const { octokit } = fakeOctokit([[repo("alpha")]], {
      alpha: [[rawIssue()]],
    });

    const issues = await fetchOrgIssues(octokit, "acme", []);

    const expected: OrgIssue = {
      repoName: "alpha",
      repoUrl: "https://github.com/acme/alpha",
      isPrivate: false,
      number: 1,
      title: "Something is broken",
      htmlUrl: "https://github.com/acme/alpha/issues/1",
      state: "open",
      stateReason: null,
      author: "alice",
      assignees: ["bob"],
      labels: ["bug", "triage"],
      createdAt: "2026-01-01T00:00:00Z",
      closedAt: null,
      updatedAt: "2026-01-02T00:00:00Z",
      commentCount: 3,
    };
    expect(issues).toEqual([expected]);
  });

  it("maps closed issues with closedAt and stateReason", async () => {
    const { octokit } = fakeOctokit([[repo("alpha")]], {
      alpha: [
        [
          rawIssue({
            state: "closed",
            state_reason: "completed",
            closed_at: "2026-02-01T00:00:00Z",
          }),
        ],
      ],
    });

    const [issue] = await fetchOrgIssues(octokit, "acme", []);

    expect(issue.state).toBe("closed");
    expect(issue.stateReason).toBe("completed");
    expect(issue.closedAt).toBe("2026-02-01T00:00:00Z");
  });

  it("requests all issue states with per_page 100 for each repo", async () => {
    const { octokit, calls, listForRepo, listForOrg } = fakeOctokit(
      [[repo("alpha")]],
      { alpha: [[rawIssue()]] }
    );

    await fetchOrgIssues(octokit, "acme", []);

    const orgCall = calls.find((c) => c.fn === listForOrg);
    expect(orgCall?.params).toMatchObject({
      org: "acme",
      type: "sources",
      per_page: 100,
    });

    const issueCall = calls.find((c) => c.fn === listForRepo);
    expect(issueCall?.params).toMatchObject({
      owner: "acme",
      repo: "alpha",
      state: "all",
      per_page: 100,
    });
  });

  it("collects issues across multiple pages and repos", async () => {
    const { octokit } = fakeOctokit([[repo("alpha")], [repo("beta")]], {
      alpha: [
        [rawIssue({ number: 1 })],
        [rawIssue({ number: 2 })],
      ],
      beta: [[rawIssue({ number: 7 })]],
    });

    const issues = await fetchOrgIssues(octokit, "acme", []);

    expect(
      issues.map((i) => `${i.repoName}#${i.number}`).sort()
    ).toEqual(["alpha#1", "alpha#2", "beta#7"]);
  });

  it("excludes pull requests", async () => {
    const { octokit } = fakeOctokit([[repo("alpha")]], {
      alpha: [
        [
          rawIssue({ number: 1 }),
          rawIssue({
            number: 2,
            pull_request: { url: "https://api.github.com/repos/acme/alpha/pulls/2" },
          }),
        ],
      ],
    });

    const issues = await fetchOrgIssues(octokit, "acme", []);

    expect(issues.map((i) => i.number)).toEqual([1]);
  });

  it("skips excluded and archived repos without fetching their issues", async () => {
    const { octokit, calls, listForRepo } = fakeOctokit(
      [[repo("alpha"), repo("secret"), repo("old", true)]],
      {
        alpha: [[rawIssue({ number: 1 })]],
        secret: [[rawIssue({ number: 2 })]],
        old: [[rawIssue({ number: 3 })]],
      }
    );

    const issues = await fetchOrgIssues(octokit, "acme", ["secret"]);

    expect(issues.map((i) => i.repoName)).toEqual(["alpha"]);
    const fetchedRepos = calls
      .filter((c) => c.fn === listForRepo)
      .map((c) => c.params.repo);
    expect(fetchedRepos).toEqual(["alpha"]);
  });

  it("handles missing user, assignees, and labels gracefully", async () => {
    const { octokit } = fakeOctokit([[repo("alpha")]], {
      alpha: [
        [
          rawIssue({
            user: null,
            assignees: null,
            labels: [],
          }),
        ],
      ],
    });

    const [issue] = await fetchOrgIssues(octokit, "acme", []);

    expect(issue.author).toBe("unknown");
    expect(issue.assignees).toEqual([]);
    expect(issue.labels).toEqual([]);
  });

  it("drops labels whose name is null or empty", async () => {
    const { octokit } = fakeOctokit([[repo("alpha")]], {
      alpha: [[rawIssue({ labels: [{ name: null }, "", { name: "" }, { name: "bug" }] })]],
    });

    const [issue] = await fetchOrgIssues(octokit, "acme", []);

    expect(issue.labels).toEqual(["bug"]);
  });

  it("excludes private repos by default without fetching their issues", async () => {
    const { octokit, calls, listForRepo } = fakeOctokit(
      [[repo("alpha"), repo("hidden", false, true)]],
      {
        alpha: [[rawIssue({ number: 1 })]],
        hidden: [[rawIssue({ number: 2 })]],
      }
    );

    const issues = await fetchOrgIssues(octokit, "acme", []);

    expect(issues.map((i) => i.repoName)).toEqual(["alpha"]);
    const fetchedRepos = calls
      .filter((c) => c.fn === listForRepo)
      .map((c) => c.params.repo);
    expect(fetchedRepos).toEqual(["alpha"]);
  });

  it("includes private repos when includePrivate is true", async () => {
    const { octokit } = fakeOctokit(
      [[repo("alpha"), repo("hidden", false, true)]],
      {
        alpha: [[rawIssue({ number: 1 })]],
        hidden: [[rawIssue({ number: 2 })]],
      }
    );

    const issues = await fetchOrgIssues(octokit, "acme", [], {
      includePrivate: true,
    });

    expect(issues.map((i) => i.repoName).sort()).toEqual(["alpha", "hidden"]);
    const privacy = Object.fromEntries(issues.map((i) => [i.repoName, i.isPrivate]));
    expect(privacy).toEqual({ alpha: false, hidden: true });
  });

  it("only includes private repos for a literal true includePrivate", async () => {
    const { octokit } = fakeOctokit(
      [[repo("alpha"), repo("hidden", false, true)]],
      {
        alpha: [[rawIssue({ number: 1 })]],
        hidden: [[rawIssue({ number: 2 })]],
      }
    );

    const issues = await fetchOrgIssues(octokit, "acme", [], {
      includePrivate: "false" as unknown as boolean,
    });

    expect(issues.map((i) => i.repoName)).toEqual(["alpha"]);
  });

  it("skips repos with issues disabled without fetching their issues", async () => {
    const { octokit, calls, listForRepo } = fakeOctokit(
      [[repo("alpha"), { ...repo("noissues"), has_issues: false }]],
      {
        alpha: [[rawIssue({ number: 1 })]],
        noissues: [[rawIssue({ number: 2 })]],
      }
    );

    const issues = await fetchOrgIssues(octokit, "acme", []);

    expect(issues.map((i) => i.repoName)).toEqual(["alpha"]);
    const fetchedRepos = calls
      .filter((c) => c.fn === listForRepo)
      .map((c) => c.params.repo);
    expect(fetchedRepos).toEqual(["alpha"]);
  });

  it.each([404, 410])(
    "warns and continues when one repo's issue listing fails with %i",
    async (status) => {
      const gone = Object.assign(new Error("Issues are disabled for this repo"), {
        status,
      });
      const { octokit } = fakeOctokit(
        [[repo("alpha"), repo("broken"), repo("gamma")]],
        {
          alpha: [[rawIssue({ number: 1 })]],
          broken: [[rawIssue({ number: 2 })]],
          gamma: [[rawIssue({ number: 3 })]],
        },
        { broken: gone }
      );
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      try {
        const issues = await fetchOrgIssues(octokit, "acme", []);
        expect(issues.map((i) => `${i.repoName}#${i.number}`)).toEqual([
          "alpha#1",
          "gamma#3",
        ]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("broken"));
      } finally {
        warn.mockRestore();
      }
    }
  );

  it("rejects on other per-repo failures instead of returning partial data", async () => {
    const boom = Object.assign(new Error("Server Error"), { status: 502 });
    const { octokit } = fakeOctokit(
      [[repo("alpha"), repo("broken")]],
      { alpha: [[rawIssue({ number: 1 })]], broken: [] },
      { broken: boom }
    );

    await expect(fetchOrgIssues(octokit, "acme", [])).rejects.toThrow("Server Error");
  });

  it("logs the remaining rate limit after fetching", async () => {
    const { octokit, rateLimitGet } = fakeOctokit([[repo("alpha")]], {
      alpha: [[rawIssue()]],
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    try {
      await fetchOrgIssues(octokit, "acme", []);
      expect(rateLimitGet).toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("Rate limit remaining: 4321")
      );
    } finally {
      log.mockRestore();
    }
  });
});

describe("buildIssuesData (fetch.ts issues step)", () => {
  const config = (overrides: Partial<Config> = {}): Config => ({
    org: "acme",
    githubToken: "t",
    outputDir: "site",
    siteTitle: "Changelog",
    siteUrl: "",
    excludeRepos: [],
    includeDraftReleases: false,
    includePrivateIssues: false,
    ...overrides,
  });

  const pages = () =>
    fakeOctokit(
      [[repo("alpha"), repo("secret"), repo("hidden", false, true)]],
      {
        alpha: [[rawIssue({ number: 1 })]],
        secret: [[rawIssue({ number: 2 })]],
        hidden: [[rawIssue({ number: 3 })]],
      }
    );

  it("excludes private repos and honors excludeRepos by default, in the IssuesData shape", async () => {
    const { octokit } = pages();

    const data = await buildIssuesData(
      octokit,
      config({ excludeRepos: ["secret"] }),
      "2026-12-30T00:00:00Z"
    );

    expect(Object.keys(data).sort()).toEqual(["generatedAt", "issues", "org"]);
    expect(data.org).toBe("acme");
    expect(data.generatedAt).toBe("2026-12-30T00:00:00Z");
    expect(data.issues.map((i) => i.repoName)).toEqual(["alpha"]);
  });

  it("passes includePrivateIssues through to the fetch", async () => {
    const { octokit } = pages();

    const data = await buildIssuesData(
      octokit,
      config({ excludeRepos: ["secret"], includePrivateIssues: true }),
      "x"
    );

    expect(data.issues.map((i) => i.repoName).sort()).toEqual(["alpha", "hidden"]);
  });
});
