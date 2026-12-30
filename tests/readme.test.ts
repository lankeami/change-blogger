import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const README = readFileSync(resolve(__dirname, "../README.md"), "utf-8");

describe("README documents the Issues page (issue #31)", () => {
  it("has an Issues Page section", () => {
    expect(README).toMatch(/^## Issues Page$/m);
  });

  it("mentions issues.html and data/issues.json", () => {
    expect(README).toContain("issues.html");
    expect(README).toContain("data/issues.json");
  });

  it("describes sort, filter, pagination and issue/repo links", () => {
    const lower = README.toLowerCase();
    expect(lower).toContain("sort");
    expect(lower).toContain("filter");
    expect(lower).toContain("paginat");
    expect(lower).toMatch(/link.*(issue|repo)/);
  });

  it("documents the includePrivateIssues flag with a private-repo disclosure note", () => {
    expect(README).toContain("includePrivateIssues");
    expect(README).toMatch(/private repo/i);
    expect(README).toMatch(/\*\*Note:\*\*.*private/is);
  });
});
