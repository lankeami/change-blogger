import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { join } from "node:path";
import { createRenderer } from "../src/render.js";

// Inline fixtures shaped like OrgIssue (issue #31) so this suite does not
// depend on the fetch implementation.
const ORG = "test-org";

const issues = [
  {
    repoName: "api-service",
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

const FAKE_TOKEN = "ghp_issuesTemplateTestToken0123456789abcdef";

describe("issues.eta template", () => {
  const templatesDir = join(process.cwd(), "templates");
  let html: string;
  let prevToken: string | undefined;

  beforeAll(() => {
    prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = FAKE_TOKEN;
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

  afterAll(() => {
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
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
      expect(entry!.repoUrl).toBe(`https://github.com/${ORG}/${fixture.repoName}`);
    }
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

  it("does not leak the GitHub token into the generated HTML", () => {
    expect(html).not.toContain(FAKE_TOKEN);
  });
});
