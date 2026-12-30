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

  it("falls back to # for a non-https repo URL", () => {
    const { rows } = boot([
      issue({ title: "Evil repo", repoUrl: "javascript:alert(1)" }),
    ]);
    const link = rows()[0].querySelector(".issue-repo-link")!;
    expect(link.getAttribute("href")).toBe("#");
    expect(link.textContent).toBe("api-service");
  });

  it("falls back to # for https links outside github.com", () => {
    const { rows } = boot([
      issue({
        title: "Offsite",
        htmlUrl: "https://evil.example/acme/issues/1",
        repoUrl: "https://github.com.evil.example/acme",
      }),
    ]);
    const r = rows()[0];
    expect(r.querySelector(".issue-title-link")!.getAttribute("href")).toBe("#");
    expect(r.querySelector(".issue-repo-link")!.getAttribute("href")).toBe("#");
  });

  it("sorts by created date descending by default", () => {
    const { titles, th } = boot(base);
    expect(titles()).toEqual(["Bad link", "Crash on startup", "Dark mode toggle"]);
    expect(th("createdAt").getAttribute("aria-sort")).toBe("descending");
  });

  it("clicking a header sorts ascending, clicking again reverses", () => {
    const { titles, th, click } = boot(base);
    // Author ascending (mallory, monalisa, octocat) differs from the default
    // createdAt-descending order, so this only passes if the click sorts.
    click(th("author"));
    expect(titles()).toEqual(["Bad link", "Dark mode toggle", "Crash on startup"]);
    expect(th("author").getAttribute("aria-sort")).toBe("ascending");
    click(th("author"));
    expect(titles()).toEqual(["Crash on startup", "Dark mode toggle", "Bad link"]);
    expect(th("author").getAttribute("aria-sort")).toBe("descending");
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

describe("issues table filters", () => {
  const rich: OrgIssue[] = [
    issue({
      repoName: "api-service",
      number: 12,
      title: "Crash on startup",
      author: "octocat",
      assignees: ["hubot"],
      labels: ["bug", "p1"],
      createdAt: "2026-11-01T10:00:00Z",
    }),
    issue({
      repoName: "web-app",
      repoUrl: "https://github.com/test-org/web-app",
      number: 7,
      title: "Dark mode toggle",
      state: "closed",
      author: "monalisa",
      assignees: ["monalisa"],
      labels: ["enhancement"],
      createdAt: "2026-10-01T10:00:00Z",
      closedAt: "2026-10-15T10:00:00Z",
    }),
    issue({
      repoName: "web-app",
      repoUrl: "https://github.com/test-org/web-app",
      number: 9,
      title: "Old regression",
      state: "closed",
      author: "octocat",
      labels: ["bug"],
      createdAt: "2026-06-01T10:00:00Z",
      closedAt: "2026-07-01T10:00:00Z",
    }),
  ];

  const search = async (
    t: ReturnType<typeof boot>,
    value: string
  ) => {
    (t.$("filter-search") as HTMLInputElement).value = value;
    t.$("filter-search").dispatchEvent(new t.window.Event("input"));
    await new Promise((r) => setTimeout(r, 200));
  };

  const options = (t: ReturnType<typeof boot>, id: string) =>
    [...t.$(id).querySelectorAll("option")].map((o) => o.getAttribute("value"));

  it("free-text search matches title after the debounce", async () => {
    const t = boot(rich);
    await search(t, "crash");
    expect(t.titles()).toEqual(["Crash on startup"]);
  });

  it("search does not apply before the 150ms debounce elapses", async () => {
    const t = boot(rich);
    (t.$("filter-search") as HTMLInputElement).value = "crash";
    t.$("filter-search").dispatchEvent(new t.window.Event("input"));
    await new Promise((r) => setTimeout(r, 20));
    expect(t.rows()).toHaveLength(3);
  });

  it("search matches #number, labels and assignees", async () => {
    const t = boot(rich);
    await search(t, "#7");
    expect(t.titles()).toEqual(["Dark mode toggle"]);
    await search(t, "enhancement");
    expect(t.titles()).toEqual(["Dark mode toggle"]);
    await search(t, "hubot");
    expect(t.titles()).toEqual(["Crash on startup"]);
  });

  it("fills repo, assignee and label selects with unique sorted values", () => {
    const t = boot(rich);
    expect(options(t, "filter-repo")).toEqual(["", "api-service", "web-app"]);
    expect(options(t, "filter-assignee")).toEqual(["", "hubot", "monalisa"]);
    expect(options(t, "filter-label")).toEqual(["", "bug", "enhancement", "p1"]);
  });

  it("repo, assignee and label selects narrow rows", async () => {
    let t = boot(rich);
    await t.change("filter-repo", "web-app");
    expect(t.titles()).toEqual(["Dark mode toggle", "Old regression"]);
    t = boot(rich);
    await t.change("filter-assignee", "hubot");
    expect(t.titles()).toEqual(["Crash on startup"]);
    t = boot(rich);
    await t.change("filter-label", "bug");
    expect(t.titles()).toEqual(["Crash on startup", "Old regression"]);
  });

  it("created-from and created-to bound the created date inclusively", async () => {
    let t = boot(rich);
    await t.change("filter-created-from", "2026-10-01");
    expect(t.titles()).toEqual(["Crash on startup", "Dark mode toggle"]);
    t = boot(rich);
    await t.change("filter-created-to", "2026-10-01");
    expect(t.titles()).toEqual(["Dark mode toggle", "Old regression"]);
  });

  it("closed-to keeps only issues closed on or before the date", async () => {
    const t = boot(rich);
    await t.change("filter-closed-to", "2026-08-01");
    expect(t.titles()).toEqual(["Old regression"]);
  });

  it("Reset clears every filter, restores all rows and clears filter params from the URL", async () => {
    const t = boot(rich, "?author=octocat&label=bug");
    expect(t.titles()).toEqual(["Crash on startup", "Old regression"]);
    await search(t, "crash");
    t.click(t.$("filter-reset"));
    expect(t.rows()).toHaveLength(3);
    for (const id of ["filter-search", "filter-author", "filter-label"]) {
      expect((t.$(id) as HTMLInputElement).value).toBe("");
    }
    const params = new URLSearchParams(t.window.location.search);
    for (const k of ["q", "author", "label"]) expect(params.has(k)).toBe(false);
  });

  it("honors a valid ?size= and ignores an invalid one", () => {
    let t = boot(many, "?size=25");
    expect(t.rows()).toHaveLength(25);
    expect((t.$("page-size") as HTMLSelectElement).value).toBe("25");
    t = boot(many, "?size=7");
    expect(t.rows()).toHaveLength(50);
    expect((t.$("page-size") as HTMLSelectElement).value).toBe("50");
  });
});
