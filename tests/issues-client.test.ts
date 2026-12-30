import { describe, it, expect, beforeAll } from "vitest";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { createRenderer } from "../src/render.js";
import type { OrgIssue } from "../src/types.js";

// Behavioral tests for the client-side table script in templates/issues.eta
// (issue #31). The page is rendered, loaded into a jsdom document with
// script execution left disabled, and only the issues table script is run,
// against that document.

const ORG = "test-org";

function issue(overrides: Partial<OrgIssue>): OrgIssue {
  return {
    repoName: "api-service",
    repoUrl: "https://github.com/test-org/api-service",
    isPrivate: false,
    number: 1,
    title: "Untitled",
    htmlUrl: "https://github.com/test-org/api-service/issues/1",
    state: "open",
    stateReason: null,
    author: "octocat",
    assignees: [],
    labels: [],
    createdAt: "2026-11-01T10:00:00Z",
    closedAt: null,
    updatedAt: "2026-11-01T10:00:00Z",
    commentCount: 0,
    ...overrides,
  };
}

const base: OrgIssue[] = [
  issue({
    repoName: "api-service",
    repoUrl: "https://github.com/test-org/api-service",
    number: 12,
    title: "Crash on startup",
    htmlUrl: "https://github.com/test-org/api-service/issues/12",
    author: "octocat",
    createdAt: "2026-11-01T10:00:00Z",
  }),
  issue({
    repoName: "web-app",
    repoUrl: "https://github.com/test-org/web-app",
    number: 7,
    title: "Dark mode toggle",
    htmlUrl: "https://github.com/test-org/web-app/issues/7",
    state: "closed",
    author: "monalisa",
    createdAt: "2026-10-01T10:00:00Z",
    closedAt: "2026-10-15T10:00:00Z",
  }),
  issue({
    repoName: "web-app",
    repoUrl: "https://github.com/test-org/web-app",
    number: 8,
    title: "Bad link",
    htmlUrl: "javascript:alert(1)",
    author: "mallory",
    createdAt: "2026-12-01T10:00:00Z",
  }),
];

const many: OrgIssue[] = Array.from({ length: 60 }, (_, n) =>
  issue({
    number: n + 1,
    title: `Issue ${n + 1}`,
    htmlUrl: `https://github.com/test-org/api-service/issues/${n + 1}`,
    createdAt: `2026-01-01T${String(n % 24).padStart(2, "0")}:00:00Z`,
  })
);

let renderer: ReturnType<typeof createRenderer>;

beforeAll(() => {
  renderer = createRenderer(join(process.cwd(), "templates"));
});

function render(issues: OrgIssue[]): string {
  return renderer.renderPage("issues", {
    siteTitle: "Test Changelog",
    pageTitle: "Issues",
    basePath: "./",
    org: ORG,
    repos: [],
    generatedAt: "2026-12-30T12:00:00Z",
    issues,
  });
}

const TABLE_SCRIPT = /<script>\s*(\(function \(\) \{[\s\S]*?\}\)\(\);)\s*<\/script>/;

function boot(issues: OrgIssue[], search = "") {
  const html = render(issues);
  const script = html.match(TABLE_SCRIPT);
  expect(script, "expected the issues table script").not.toBeNull();
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/)![1].replace(script![0], "");
  const { window } = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, {
    url: "https://example.test/issues.html" + search,
  });
  const document = window.document;
  new Function("document", "location", "history", script![1])(
    document,
    window.location,
    window.history
  );
  const $ = (id: string) => document.getElementById(id)!;
  const rows = () => [...document.querySelectorAll("#issues-tbody tr")];
  const titles = () =>
    rows().map((r) => r.querySelector(".issue-title-link")!.textContent);
  const change = async (id: string, value: string) => {
    ($(id) as HTMLInputElement).value = value;
    $(id).dispatchEvent(new window.Event("change"));
    await new Promise((r) => setTimeout(r, 5));
  };
  const click = (el: Element) =>
    el.dispatchEvent(new window.Event("click"));
  const th = (key: string) =>
    document.querySelector(`#issues-table th[data-sort="${key}"]`)!;
  return { window, document, $, rows, titles, change, click, th };
}

describe("issues table client script", () => {
  it("links each title to the issue and each repo name to the repo", () => {
    const { rows } = boot(base);
    for (const r of rows()) {
      const title = r.querySelector(".issue-title-link")!;
      const fixture = base.find((i) => i.title === title.textContent)!;
      const repo = r.querySelector(".issue-repo-link")!;
      if (fixture.htmlUrl.startsWith("https://")) {
        expect(title.getAttribute("href")).toBe(fixture.htmlUrl);
      }
      expect(repo.getAttribute("href")).toBe(fixture.repoUrl);
      expect(repo.textContent).toBe(fixture.repoName);
    }
  });

  it("falls back to # for a non-https issue URL", () => {
    const { rows } = boot(base);
    const bad = rows().find(
      (r) => r.querySelector(".issue-title-link")!.textContent === "Bad link"
    )!;
    expect(bad.querySelector(".issue-title-link")!.getAttribute("href")).toBe("#");
  });

  it("sorts by created date descending by default", () => {
    const { titles, th } = boot(base);
    expect(titles()).toEqual(["Bad link", "Crash on startup", "Dark mode toggle"]);
    expect(th("createdAt").getAttribute("aria-sort")).toBe("descending");
  });

  it("clicking a header sorts ascending, clicking again reverses", () => {
    const { titles, th, click } = boot(base);
    click(th("title"));
    expect(titles()).toEqual(["Bad link", "Crash on startup", "Dark mode toggle"]);
    expect(th("title").getAttribute("aria-sort")).toBe("ascending");
    click(th("title"));
    expect(titles()).toEqual(["Dark mode toggle", "Crash on startup", "Bad link"]);
    expect(th("title").getAttribute("aria-sort")).toBe("descending");
  });

  it("sorts empty values last in both directions", () => {
    const { titles, th, click } = boot(base);
    click(th("closedAt"));
    expect(titles()[0]).toBe("Dark mode toggle");
    click(th("closedAt"));
    expect(titles()[0]).toBe("Dark mode toggle");
  });

  it("state filter narrows rows", async () => {
    const { titles, change, $ } = boot(base);
    await change("filter-state", "closed");
    expect(titles()).toEqual(["Dark mode toggle"]);
    expect($("issues-count").textContent).toBe("1");
  });

  it("closed-from filter drops open issues", async () => {
    const { titles, change } = boot(base);
    await change("filter-closed-from", "2026-01-01");
    expect(titles()).toEqual(["Dark mode toggle"]);
  });

  it("restores filters from the URL", () => {
    const { titles } = boot(base, "?author=octocat");
    expect(titles()).toEqual(["Crash on startup"]);
  });

  it("paginates with page size and next/prev", async () => {
    const { rows, change, click, $ } = boot(many);
    expect(rows()).toHaveLength(50);
    click($("page-next"));
    expect(rows()).toHaveLength(10);
    expect(($("page-next") as HTMLButtonElement).disabled).toBe(true);
    click($("page-prev"));
    expect(rows()).toHaveLength(50);
    await change("page-size", "25");
    expect(rows()).toHaveLength(25);
  });

  it("clamps an out-of-range page number from the URL", () => {
    const { rows, $ } = boot(many, "?page=99");
    expect(rows()).toHaveLength(10);
    expect($("page-info").textContent).toContain("Page 2 of 2");
  });

  it("ignores an unknown sort key from the URL and keeps the default", () => {
    const { titles, th, window } = boot(base, "?sort=foo&dir=asc");
    expect(th("createdAt").getAttribute("aria-sort")).toBe("ascending");
    expect(titles()).toEqual(["Dark mode toggle", "Crash on startup", "Bad link"]);
    expect(new URLSearchParams(window.location.search).get("sort")).toBe("createdAt");
  });
});
