import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { createRenderer } from "../src/render.js";
import { generateSite } from "../src/generate.js";
import type { OrgIssue } from "../src/types.js";

// Inline fixtures shaped like OrgIssue (issue #31) so this suite does not
// depend on the fetch implementation.
const ORG = "test-org";

// api-service's repoUrl deliberately differs in casing from the rebuilt
// https://github.com/<org>/<repo> form so tests can tell which one the page uses.
const issues: OrgIssue[] = [
  {
    repoName: "api-service",
    repoUrl: "https://github.com/Test-Org/api-service",
    isPrivate: false,
    number: 12,
    title: "Crash on startup",
    htmlUrl: "https://github.com/test-org/api-service/issues/12",
    state: "open",
    stateReason: null,
    author: "octocat",
    assignees: ["hubot", "monalisa"],
    labels: ["bug", "p1"],
    createdAt: "2026-11-01T10:00:00Z",
    closedAt: null,
    updatedAt: "2026-11-02T10:00:00Z",
    commentCount: 3,
  },
  {
    repoName: "web-app",
    repoUrl: "https://github.com/test-org/web-app",
    isPrivate: false,
    number: 7,
    title: "Dark mode toggle",
    htmlUrl: "https://github.com/test-org/web-app/issues/7",
    state: "closed",
    stateReason: "completed",
    author: "monalisa",
    assignees: [],
    labels: ["enhancement"],
    createdAt: "2026-10-01T10:00:00Z",
    closedAt: "2026-10-15T10:00:00Z",
    updatedAt: "2026-10-15T10:00:00Z",
    commentCount: 0,
  },
  {
    repoName: "web-app",
    repoUrl: "https://github.com/test-org/web-app",
    isPrivate: false,
    number: 8,
    title: '</script><script>alert("xss")</script>',
    htmlUrl: "https://github.com/test-org/web-app/issues/8",
    state: "open",
    stateReason: null,
    author: "mallory",
    assignees: [],
    labels: ["<img src=x onerror=alert(1)>"],
    createdAt: "2026-12-01T10:00:00Z",
    closedAt: null,
    updatedAt: "2026-12-01T10:00:00Z",
    commentCount: 1,
  },
];

describe("issues.eta template", () => {
  const templatesDir = join(process.cwd(), "templates");
  let html: string;

  beforeAll(() => {
    const renderer = createRenderer(templatesDir);
    html = renderer.renderPage("issues", {
      siteTitle: "Test Changelog",
      pageTitle: "Issues",
      basePath: "./",
      org: ORG,
      repos: [{ name: "api-service" }, { name: "web-app" }],
      generatedAt: "2026-12-30T12:00:00Z",
      issues,
    });
  });

  function getTable(): string {
    const m = html.match(/<table[\s\S]*?<\/table>/);
    expect(m, "expected a <table> in issues.html").not.toBeNull();
    return m![0];
  }

  function getHeaders(): string[] {
    const thead = getTable().match(/<thead[\s\S]*?<\/thead>/);
    expect(thead).not.toBeNull();
    return [...thead![0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
      m[1].replace(/<[^>]*>/g, "").trim().toLowerCase()
    );
  }

  function getEmbeddedIssues(): Array<Record<string, unknown>> {
    const m = html.match(
      /<script[^>]*type="application\/json"[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/
    );
    expect(m, "expected <script type=application/json id=issues-data>").not.toBeNull();
    const parsed = JSON.parse(m![1]);
    return Array.isArray(parsed) ? parsed : parsed.issues;
  }

  function getRowTemplate(): string {
    const m = html.match(/<template[^>]*id="issue-row-template"[^>]*>([\s\S]*?)<\/template>/);
    expect(m, "expected <template id=issue-row-template>").not.toBeNull();
    return m![1];
  }

  it("renders inside the site layout", () => {
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Test Changelog");
  });

  it("renders a table with headers for every column", () => {
    const headers = getHeaders();
    for (const col of [
      "repo",
      "#",
      "title",
      "author",
      "assignees",
      "labels",
      "state",
      "created",
      "closed",
    ]) {
      expect(headers).toContain(col);
    }
    expect(headers).toHaveLength(9);
  });

  it("has no Actions column", () => {
    expect(getHeaders()).not.toContain("actions");
    expect(getTable().toLowerCase()).not.toContain(">actions<");
  });

  it("marks sortable headers with data-sort keys", () => {
    const thead = getTable().match(/<thead[\s\S]*?<\/thead>/)![0];
    const keys = [...thead.matchAll(/data-sort="([^"]+)"/g)].map((m) => m[1]);
    for (const key of [
      "repoName",
      "number",
      "title",
      "author",
      "assignees",
      "labels",
      "state",
      "createdAt",
      "closedAt",
    ]) {
      expect(keys).toContain(key);
    }
  });

  it("renders a row template where the title links to the issue in a new tab", () => {
    const tpl = getRowTemplate();
    const a = tpl.match(/<a\b[^>]*class="[^"]*issue-title-link[^"]*"[^>]*>/);
    expect(a, "expected an <a class=issue-title-link>").not.toBeNull();
    expect(a![0]).toContain('target="_blank"');
    expect(a![0]).toContain('rel="noopener noreferrer"');
  });

  it("renders a row template where the repo name links to the repo in a new tab", () => {
    const tpl = getRowTemplate();
    const a = tpl.match(/<a\b[^>]*class="[^"]*issue-repo-link[^"]*"[^>]*>/);
    expect(a, "expected an <a class=issue-repo-link>").not.toBeNull();
    expect(a![0]).toContain('target="_blank"');
    expect(a![0]).toContain('rel="noopener noreferrer"');
  });

  it("embeds each issue's GitHub URL and repo URL in the JSON data", () => {
    const data = getEmbeddedIssues();
    expect(data).toHaveLength(issues.length);
    for (const fixture of issues) {
      const entry = data.find(
        (d) => d.repoName === fixture.repoName && d.number === fixture.number
      );
      expect(entry).toBeDefined();
      expect(entry!.htmlUrl).toBe(fixture.htmlUrl);
      expect(entry!.repoUrl).toBe(fixture.repoUrl);
    }
  });

  it("falls back to a URL rebuilt from org and repo name when repoUrl is missing", () => {
    const renderer = createRenderer(templatesDir);
    const page = renderer.renderPage("issues", {
      siteTitle: "Test Changelog",
      pageTitle: "Issues",
      basePath: "./",
      org: ORG,
      repos: [],
      generatedAt: "2026-12-30T12:00:00Z",
      issues: [{ ...issues[0], repoUrl: "" }],
    });
    const m = page.match(/<script[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/)!;
    expect(JSON.parse(m[1])[0].repoUrl).toBe(`https://github.com/${ORG}/api-service`);
  });

  it("client script wires title links to htmlUrl and repo links to repoUrl", () => {
    const scripts = [...html.matchAll(/<script(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/g)]
      .map((m) => m[1])
      .join("\n");
    expect(scripts).toContain("issue-title-link");
    expect(scripts).toContain("issue-repo-link");
    expect(scripts).toContain("htmlUrl");
    expect(scripts).toContain("repoUrl");
  });

  it("embeds issue data as JSON instead of server-rendering N rows", () => {
    const tbody = getTable().match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
    expect(tbody).not.toBeNull();
    expect(tbody![1]).not.toMatch(/<tr\b/);
    expect(html).not.toContain("Crash on startup</a>");
    const data = getEmbeddedIssues();
    expect(data.map((d) => d.title)).toContain("Crash on startup");
  });

  it("escapes untrusted issue text in embedded JSON so it cannot break out of the script tag", () => {
    const m = html.match(
      /<script[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/
    )!;
    expect(m[1]).not.toContain("</script");
    expect(m[1]).not.toContain("<img");
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    // Round-trips to the original text.
    const titles = getEmbeddedIssues().map((d) => d.title);
    expect(titles).toContain('</script><script>alert("xss")</script>');
  });

  it("escapes &, U+2028 and U+2029 in embedded JSON and round-trips them", () => {
    const tricky = "Fish &amp; chips \u2028line\u2029para";
    const renderer = createRenderer(templatesDir);
    const page = renderer.renderPage("issues", {
      siteTitle: "Test Changelog",
      pageTitle: "Issues",
      basePath: "./",
      org: ORG,
      repos: [],
      generatedAt: "2026-12-30T12:00:00Z",
      issues: [{ ...issues[0], title: tricky }],
    });
    const body = page.match(/<script[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/)![1];
    expect(body).not.toContain("&");
    expect(body).not.toContain("\u2028");
    expect(body).not.toContain("\u2029");
    expect(JSON.parse(body)[0].title).toBe(tricky);
  });

  it("renders filter controls for author, assignee, state, repo, label, dates, and text", () => {
    for (const id of [
      "filter-author",
      "filter-assignee",
      "filter-state",
      "filter-repo",
      "filter-label",
      "filter-created-from",
      "filter-created-to",
      "filter-closed-from",
      "filter-closed-to",
      "filter-search",
    ]) {
      expect(html).toMatch(new RegExp(`<(input|select)\\b[^>]*id="${id}"`));
    }
    expect(html).toMatch(/<input\b[^>]*id="filter-created-from"[^>]*type="date"|<input\b[^>]*type="date"[^>]*id="filter-created-from"/);
    expect(html).toMatch(/<input\b[^>]*id="filter-search"[^>]*type="search"|<input\b[^>]*type="search"[^>]*id="filter-search"/);
  });

  it("renders pagination controls with a page-size selector", () => {
    expect(html).toMatch(/<button\b[^>]*id="page-prev"/);
    expect(html).toMatch(/<button\b[^>]*id="page-next"/);
    expect(html).toMatch(/id="page-info"/);
    const sel = html.match(/<select\b[^>]*id="page-size"[^>]*>([\s\S]*?)<\/select>/);
    expect(sel, "expected <select id=page-size>").not.toBeNull();
    const sizes = [...sel![1].matchAll(/<option\b[^>]*value="(\d+)"/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThanOrEqual(2);
  });
});

describe("layout Issues nav link", () => {
  it("renders a plain issues.html link when basePath is omitted", () => {
    const page = createRenderer(join(process.cwd(), "templates")).renderPage("issues", {
      siteTitle: "Test Changelog",
      pageTitle: "Issues",
      org: ORG,
      repos: [],
      issues: [],
    });
    expect(page).not.toContain("undefinedissues.html");
    expect(page).toMatch(/<a\b[^>]*href="issues\.html"[^>]*class="nav-issues/);
  });
});

// ── Issue #31: issues.html generation + nav link ────────────────────────────

describe("generateSite issues page", () => {
  const templatesDir = join(process.cwd(), "templates");
  const tmpDirs: string[] = [];
  let outputDir: string;
  let dataPath: string;

  const siteFixture = {
    org: ORG,
    generatedAt: "2026-12-30T12:00:00Z",
    repos: [
      {
        name: "api-service",
        url: "https://github.com/test-org/api-service",
        description: "The main API",
        releases: [
          {
            id: 1,
            repoName: "api-service",
            repoUrl: "https://github.com/test-org/api-service",
            tagName: "v1.0.0",
            name: "Release 1.0.0",
            body: "Changes",
            htmlUrl: "https://github.com/test-org/api-service/releases/tag/v1.0.0",
            publishedAt: "2026-12-29T10:00:00Z",
            isDraft: false,
            isPrerelease: false,
            author: {
              login: "dev1",
              avatarUrl: "https://avatars.githubusercontent.com/u/1?v=4",
              htmlUrl: "https://github.com/dev1",
            },
          },
        ],
      },
    ],
  };

  function freshDir(prefix: string): void {
    const tmpDir = mkdtempSync(join(tmpdir(), prefix));
    tmpDirs.push(tmpDir);
    const dataDir = join(tmpDir, "data");
    mkdirSync(dataDir);
    outputDir = join(tmpDir, "site");
    dataPath = join(dataDir, "releases.json");
    writeFileSync(dataPath, JSON.stringify(siteFixture));
    writeFileSync(join(dataDir, "users.json"), "{}");
  }

  afterAll(() => {
    for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
  });

  it("writes issues.html from data/issues.json with each issue embedded", async () => {
    freshDir("issues-gen-test-");
    writeFileSync(
      join(dirname(dataPath), "issues.json"),
      JSON.stringify({ org: ORG, generatedAt: "2026-12-30T12:00:00Z", issues })
    );
    await generateSite({
      dataPath,
      outputDir,
      templatesDir,
      siteTitle: "Test Changelog",
      siteUrl: "https://example.com",
    });
    const out = join(outputDir, "issues.html");
    expect(existsSync(out)).toBe(true);
    const page = readFileSync(out, "utf-8");
    const m = page.match(/<script[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/);
    expect(m).not.toBeNull();
    const data = JSON.parse(m![1]) as Array<Record<string, unknown>>;
    expect(data).toHaveLength(issues.length);
    const byName = new Map(issues.map((i) => [i.repoName, i.repoUrl]));
    for (const d of data) expect(d.repoUrl).toBe(byName.get(d.repoName as string));
    expect(page).toMatch(/<a\b[^>]*href="issues\.html"[^>]*class="[^"]*active/);
  });

  it("still writes an empty issues.html when issues.json is missing", async () => {
    freshDir("issues-gen-empty-test-");
    await generateSite({
      dataPath,
      outputDir,
      templatesDir,
      siteTitle: "Test Changelog",
      siteUrl: "https://example.com",
    });
    const page = readFileSync(join(outputDir, "issues.html"), "utf-8");
    const m = page.match(/<script[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/);
    expect(JSON.parse(m![1])).toEqual([]);
  });

  async function generateAndReadIssues(issuesPath?: string): Promise<unknown> {
    await generateSite({
      dataPath,
      outputDir,
      templatesDir,
      siteTitle: "Test Changelog",
      siteUrl: "https://example.com",
      ...(issuesPath ? { issuesPath } : {}),
    });
    const page = readFileSync(join(outputDir, "issues.html"), "utf-8");
    const m = page.match(/<script[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/);
    return JSON.parse(m![1]);
  }

  it("renders an empty table when issues.json has a non-array issues field", async () => {
    freshDir("issues-gen-null-test-");
    writeFileSync(join(dirname(dataPath), "issues.json"), JSON.stringify({ issues: null }));
    expect(await generateAndReadIssues()).toEqual([]);
  });

  it("reads issues from a custom issuesPath", async () => {
    freshDir("issues-gen-custom-test-");
    const custom = join(dirname(dataPath), "elsewhere.json");
    writeFileSync(custom, JSON.stringify({ org: ORG, generatedAt: "x", issues: [issues[0]] }));
    const data = (await generateAndReadIssues(custom)) as Array<Record<string, unknown>>;
    expect(data.map((d) => d.number)).toEqual([issues[0].number]);
  });

  it("warns and still builds the site when issues.json is malformed", async () => {
    freshDir("issues-gen-corrupt-test-");
    writeFileSync(join(dirname(dataPath), "issues.json"), '{"issues": [');
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await generateAndReadIssues()).toEqual([]);
      expect(existsSync(join(outputDir, "index.html"))).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("issues.json"));
    } finally {
      warn.mockRestore();
    }
  });

  it("drops private-repo issues unless includePrivateIssues is set, even from a stale issues.json", async () => {
    freshDir("issues-gen-private-test-");
    const { isPrivate: _drop, ...legacy } = { ...issues[1], number: 99 };
    writeFileSync(
      join(dirname(dataPath), "issues.json"),
      JSON.stringify({
        org: ORG,
        generatedAt: "x",
        issues: [issues[0], { ...issues[1], isPrivate: true }, legacy],
      })
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const data = (await generateAndReadIssues()) as Array<Record<string, unknown>>;
      expect(data.map((d) => d.number)).toEqual([issues[0].number]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("includePrivateIssues"));
    } finally {
      warn.mockRestore();
    }

    await generateSite({
      dataPath,
      outputDir,
      templatesDir,
      siteTitle: "Test Changelog",
      siteUrl: "https://example.com",
      includePrivateIssues: true,
    });
    const page = readFileSync(join(outputDir, "issues.html"), "utf-8");
    const m = page.match(/<script[^>]*id="issues-data"[^>]*>([\s\S]*?)<\/script>/);
    const all = JSON.parse(m![1]) as Array<Record<string, unknown>>;
    expect(all.map((d) => d.number).sort()).toEqual([issues[0].number, issues[1].number, 99].sort());
  });

  it("adds an Issues nav link to the index and nested pages", async () => {
    freshDir("issues-nav-test-");
    await generateSite({
      dataPath,
      outputDir,
      templatesDir,
      siteTitle: "Test Changelog",
      siteUrl: "https://example.com",
    });
    const index = readFileSync(join(outputDir, "index.html"), "utf-8");
    expect(index).toMatch(/<a\b[^>]*href="issues\.html"[^>]*>\s*Issues\s*<\/a>/);
    const repo = readFileSync(join(outputDir, "api-service", "index.html"), "utf-8");
    expect(repo).toMatch(/<a\b[^>]*href="\.\.\/issues\.html"[^>]*>\s*Issues\s*<\/a>/);
    const dev = readFileSync(join(outputDir, "developer", "dev1", "index.html"), "utf-8");
    expect(dev).toMatch(/<a\b[^>]*href="\.\.\/\.\.\/issues\.html"[^>]*>\s*Issues\s*<\/a>/);
  });
});
