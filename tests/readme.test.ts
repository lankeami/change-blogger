import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const README = readFileSync(resolve(__dirname, "../README.md"), "utf-8");

// Structural checks only: wording inside sections is free to change.
describe("README documents the Issues page (issue #31)", () => {
  it("has an Issues Page section", () => {
    expect(README).toMatch(/^## Issues Page$/m);
  });

  it("lists includePrivateIssues in the config table", () => {
    expect(README).toMatch(/^\| `includePrivateIssues` \|/m);
  });
});
