import { describe, it, expect, vi, afterEach } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { getConfig } from "../src/config.js";

// includePrivateIssues controls whether private-repo issues are published
// on the static site (issue #31), so only a literal `true` may turn it on.

const dirs: string[] = [];

function withConfig(config: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "config-test-"));
  dirs.push(dir);
  writeFileSync(join(dir, "config.json"), JSON.stringify(config));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  return getConfig();
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("getConfig includePrivateIssues", () => {
  it("defaults to false when absent", () => {
    expect(withConfig({ org: "acme" }).includePrivateIssues).toBe(false);
  });

  it("is true when set to true", () => {
    expect(withConfig({ org: "acme", includePrivateIssues: true }).includePrivateIssues).toBe(true);
  });

  it.each([["false"], ["true"], [1], ["yes"], [{}]])(
    "is false for non-boolean value %j",
    (value) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(withConfig({ org: "acme", includePrivateIssues: value }).includePrivateIssues).toBe(false);
    }
  );

  it("warns when the value is present but not a boolean", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    withConfig({ org: "acme", includePrivateIssues: "false" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("includePrivateIssues"));
  });
});
