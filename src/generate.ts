import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { getConfig } from "./config.js";
import {
  createRenderer,
  getTimeBucket,
  getRelativeDate,
  renderMarkdown,
  renderUserPill,
  linkifyMentions,
  extractMentionLogins,
  type ResolveUser,
  type TimeBucket,
} from "./render.js";
import type {
  SiteData,
  Release,
  ReleaseCardData,
  TimeBucketData,
  DeveloperInfo,
  IssuesData,
  OrgIssue,
} from "./types.js";
import { writeFeedFiles } from "./feed.js";
import { createUserCache, createGithubUserFetcher, type UserFetcher } from "./users.js";

export interface MarkdownReportOptions {
  dataPath: string;
  outputDir: string;
  siteTitle: string;
}

const BUCKET_ORDER: TimeBucket[] = ["this-week", "last-week", "older"];
const BUCKET_LABELS: Record<TimeBucket, string> = {
  "this-week": "This Week",
  "last-week": "Last Week",
  older: "Older",
};

/** Extract unique developers from releases, sorted alphabetically by display name. */
export function extractDevelopers(
  releases: Release[],
  resolveUser?: ResolveUser,
): DeveloperInfo[] {
  const seen = new Map<string, DeveloperInfo>();
  for (const release of releases) {
    const key = release.author.login.toLowerCase();
    if (!seen.has(key)) {
      const resolved = resolveUser?.(release.author.login);
      seen.set(key, {
        login: release.author.login,
        name: resolved?.name ?? null,
        avatarUrl: resolved?.avatarUrl || release.author.avatarUrl,
        htmlUrl: resolved?.htmlUrl || release.author.htmlUrl,
      });
    }
  }
  return [...seen.values()].sort((a, b) => {
    const nameA = (a.name || a.login).toLowerCase();
    const nameB = (b.name || b.login).toLowerCase();
    return nameA.localeCompare(nameB);
  });
}

function toCardData(
  release: Release,
  now: Date,
  resolveUser?: ResolveUser,
): ReleaseCardData {
  const resolved = resolveUser?.(release.author.login);
  const author = {
    login: release.author.login,
    name: resolved?.name ?? null,
    avatarUrl: resolved?.avatarUrl || release.author.avatarUrl,
    htmlUrl: resolved?.htmlUrl || release.author.htmlUrl,
  };

  let bodyHtml = renderMarkdown(release.body);
  if (resolveUser) {
    bodyHtml = linkifyMentions(bodyHtml, resolveUser);
  }

  return {
    repoName: release.repoName,
    tagName: release.tagName,
    name: release.name,
    publishedAt: release.publishedAt,
    relativeDate: getRelativeDate(release.publishedAt, now),
    bodyHtml,
    htmlUrl: release.htmlUrl,
    author: release.author,
    authorPillHtml: renderUserPill(author),
  };
}

export interface GenerateOptions {
  dataPath: string;
  outputDir: string;
  templatesDir: string;
  siteTitle: string;
  siteUrl: string;
  /** Where the user profile cache lives; defaults to users.json next to dataPath. */
  usersPath?: string;
  /** Fetches GitHub user profiles for uncached logins; omit to build offline. */
  userFetcher?: UserFetcher;
  /** Where fetched issue data lives; defaults to issues.json next to dataPath (issue #31). */
  issuesPath?: string;
  /** Publish private-repo issues found in issues.json. Defaults to false (issue #31). */
  includePrivateIssues?: boolean;
}

/**
 * Read issues.json if present. A missing or unreadable file yields an empty
 * list so the rest of the site still builds (issue #31). Unless
 * includePrivate is true, only issues explicitly marked public are kept, so
 * an issues.json fetched with includePrivateIssues on (or by older code that
 * did not record isPrivate) never publishes private-repo issues.
 */
function loadIssues(issuesPath: string, includePrivate: boolean): OrgIssue[] {
  if (!existsSync(issuesPath)) return [];
  let data: Partial<IssuesData> | null;
  try {
    data = JSON.parse(readFileSync(issuesPath, "utf-8"));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`Could not parse ${issuesPath} (issues.json); rendering no issues: ${reason}`);
    return [];
  }
  const all: OrgIssue[] = Array.isArray(data?.issues) ? data.issues : [];
  if (includePrivate) return all;
  const visible = all.filter((issue) => issue?.isPrivate === false);
  const dropped = all.length - visible.length;
  if (dropped > 0) {
    console.warn(
      `Dropped ${dropped} private or unmarked issue(s) from ${issuesPath}: includePrivateIssues is off. Re-run fetch to refresh issues.json.`,
    );
  }
  return visible;
}

export async function generateSite(options: GenerateOptions): Promise<void> {
  const { dataPath, outputDir, templatesDir, siteTitle } = options;

  if (!existsSync(dataPath)) {
    throw new Error(
      `${dataPath} not found. Run "npm run fetch" first to generate release data.`,
    );
  }

  const raw = readFileSync(dataPath, "utf-8");
  const siteData: SiteData = JSON.parse(raw);
  const now = new Date();
  const renderer = createRenderer(templatesDir);

  const repoList = siteData.repos.map((r) => ({ name: r.name }));

  // --- Index page ---
  const allReleases: Release[] = siteData.repos
    .flatMap((repo) => repo.releases)
    .sort(
      (a, b) =>
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );

  // --- User cache for developer names ---
  const usersPath = options.usersPath ?? join(dirname(dataPath), "users.json");
  const cache = createUserCache({
    cachePath: usersPath,
    fetcher: options.userFetcher,
  });

  for (const release of allReleases) {
    cache.seed(release.author);
    await cache.resolve(release.author.login);
  }
  cache.save();

  const resolveUser: ResolveUser = (login) => cache.getSync(login);

  // --- Developers list for right sidebar (issue #24) ---
  const developers = extractDevelopers(allReleases, resolveUser);

  const bucketMap = new Map<TimeBucket, ReleaseCardData[]>();
  for (const bucket of BUCKET_ORDER) {
    bucketMap.set(bucket, []);
  }
  for (const release of allReleases) {
    const bucket = getTimeBucket(release.publishedAt, now);
    bucketMap.get(bucket)!.push(toCardData(release, now));
  }

  const buckets: TimeBucketData[] = BUCKET_ORDER.filter(
    (b) => bucketMap.get(b)!.length > 0,
  ).map((b) => ({
    label: BUCKET_LABELS[b],
    releases: bucketMap.get(b)!,
  }));

  mkdirSync(outputDir, { recursive: true });

  const indexHtml = renderer.renderPage("index", {
    siteTitle,
    pageTitle: "",
    basePath: "",
    repos: repoList,
    developers,
    generatedAt: siteData.generatedAt,
    buckets,
  });
  writeFileSync(join(outputDir, "index.html"), indexHtml);

  // --- Repo pages ---
  for (const repo of siteData.repos) {
    const repoDir = join(outputDir, repo.name);
    mkdirSync(repoDir, { recursive: true });

    const releases = repo.releases.map((r) => toCardData(r, now));

    const repoHtml = renderer.renderPage("repo", {
      siteTitle,
      pageTitle: repo.name,
      basePath: "../",
      repos: repoList,
      developers,
      generatedAt: siteData.generatedAt,
      activeRepo: repo.name,
      repo: { name: repo.name, description: repo.description, url: repo.url },
      releases,
    });
    writeFileSync(join(repoDir, "index.html"), repoHtml);
  }

  // --- Developer pages ---
  for (const dev of developers) {
    const devDir = join(outputDir, "developer", dev.login);
    mkdirSync(devDir, { recursive: true });

    const loginLower = dev.login.toLowerCase();
    const devReleases = allReleases
      .filter((r) => {
        if (r.author.login.toLowerCase() === loginLower) return true;
        const bodyLower = r.body.toLowerCase();
        return bodyLower.includes("@" + loginLower);
      })
      .map((r) => toCardData(r, now));

    const devHtml = renderer.renderPage("developer", {
      siteTitle,
      pageTitle: dev.name || dev.login,
      basePath: "../../",
      repos: repoList,
      developers,
      generatedAt: siteData.generatedAt,
      activeDeveloper: dev.login,
      developer: {
        login: dev.login,
        name: dev.name,
        avatarUrl: dev.avatarUrl,
        htmlUrl: dev.htmlUrl,
      },
      releases: devReleases,
    });
    writeFileSync(join(devDir, "index.html"), devHtml);
  }

  // --- Issues page (issue #31) ---
  const issuesPath = options.issuesPath ?? join(dirname(dataPath), "issues.json");
  const issues = loadIssues(issuesPath, options.includePrivateIssues === true);
  const issuesHtml = renderer.renderPage("issues", {
    siteTitle,
    pageTitle: "Issues",
    basePath: "",
    org: siteData.org,
    repos: repoList,
    developers,
    generatedAt: siteData.generatedAt,
    activePage: "issues",
    issues,
  });
  writeFileSync(join(outputDir, "issues.html"), issuesHtml);

  // --- Copy stylesheet and static files ---
  const cssSource = join(templatesDir, "style.css");
  copyFileSync(cssSource, join(outputDir, "style.css"));

  const robotsSource = join(templatesDir, "robots.txt");
  copyFileSync(robotsSource, join(outputDir, "robots.txt"));

  // --- Atom feeds ---
  const feedConfig = {
    org: siteData.org,
    outputDir,
    siteTitle,
    siteUrl: options.siteUrl,
  };
  writeFeedFiles(siteData, feedConfig, outputDir, renderer);

  console.log(
    `Generated site: index + ${siteData.repos.length} repo pages + issues (${issues.length}) + feeds → ${outputDir}/`,
  );
}

export async function generateReport(options: GenerateOptions): Promise<void> {
  const { dataPath, outputDir, templatesDir, siteTitle } = options;

  if (!existsSync(dataPath)) {
    throw new Error(
      `${dataPath} not found. Run "npm run fetch" first to generate release data.`,
    );
  }

  const raw = readFileSync(dataPath, "utf-8");
  const siteData: SiteData = JSON.parse(raw);
  const now = new Date();
  const renderer = createRenderer(templatesDir);

  // --- User cache: seed authors, resolve authors + @mentions, persist ---
  const usersPath = options.usersPath ?? join(dirname(dataPath), "users.json");
  const cache = createUserCache({
    cachePath: usersPath,
    fetcher: options.userFetcher,
  });

  const allReleases: Release[] = siteData.repos
    .flatMap((repo) => repo.releases)
    .sort(
      (a, b) =>
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );

  const logins = new Set<string>();
  for (const release of allReleases) {
    cache.seed(release.author);
    logins.add(release.author.login);
    for (const login of extractMentionLogins(renderMarkdown(release.body))) {
      logins.add(login);
    }
  }
  for (const login of logins) {
    await cache.resolve(login);
  }
  cache.save();

  const resolveUser: ResolveUser = (login) => cache.getSync(login);

  const repoList = siteData.repos
    .map((r) => ({ name: r.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const bucketMap = new Map<TimeBucket, ReleaseCardData[]>();
  for (const bucket of BUCKET_ORDER) {
    bucketMap.set(bucket, []);
  }
  for (const release of allReleases) {
    const bucket = getTimeBucket(release.publishedAt, now);
    bucketMap.get(bucket)!.push(toCardData(release, now, resolveUser));
  }

  const buckets: TimeBucketData[] = BUCKET_ORDER.filter(
    (b) => bucketMap.get(b)!.length > 0,
  ).map((b) => ({
    label: BUCKET_LABELS[b],
    releases: bucketMap.get(b)!,
  }));

  const repoSections = siteData.repos
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((repo) => ({
      repo: { name: repo.name, description: repo.description, url: repo.url },
      releases: repo.releases.map((r) => toCardData(r, now, resolveUser)),
    }));

  const developers = extractDevelopers(allReleases, resolveUser);

  const css = readFileSync(join(templatesDir, "style.css"), "utf-8");

  mkdirSync(outputDir, { recursive: true });

  const reportHtml = renderer.renderStandalone("report", {
    siteTitle,
    generatedAt: siteData.generatedAt,
    css,
    repos: repoList,
    developers,
    buckets,
    repoSections,
  });
  writeFileSync(join(outputDir, "report.html"), reportHtml);

  console.log(`Generated report → ${join(outputDir, "report.html")}`);
}

function formatDate(publishedAt: string): string {
  const d = new Date(publishedAt);
  return d.toISOString().slice(0, 10);
}

function escapeMarkdownTableCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

export async function generateMarkdownReport(options: MarkdownReportOptions): Promise<void> {
  const { dataPath, outputDir, siteTitle } = options;

  if (!existsSync(dataPath)) {
    throw new Error(
      `${dataPath} not found. Run "npm run fetch" first to generate release data.`,
    );
  }

  const raw = readFileSync(dataPath, "utf-8");
  const siteData: SiteData = JSON.parse(raw);
  const now = new Date();

  const allReleases: Release[] = siteData.repos
    .flatMap((repo) => repo.releases)
    .sort(
      (a, b) =>
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );

  const bucketMap = new Map<TimeBucket, Release[]>();
  for (const bucket of BUCKET_ORDER) {
    bucketMap.set(bucket, []);
  }
  for (const release of allReleases) {
    const bucket = getTimeBucket(release.publishedAt, now);
    bucketMap.get(bucket)!.push(release);
  }

  const lines: string[] = [];
  lines.push(`# ${siteTitle}`);
  lines.push("");
  lines.push(`*Generated: ${siteData.generatedAt}*`);
  lines.push("");

  for (const bucket of BUCKET_ORDER) {
    const releases = bucketMap.get(bucket)!;
    if (releases.length === 0) continue;

    lines.push(`## ${BUCKET_LABELS[bucket]}`);
    lines.push("");
    lines.push("| Repo | Tag | Release Name | Date | Author |");
    lines.push("| --- | --- | --- | --- | --- |");

    for (const release of releases) {
      const repo = escapeMarkdownTableCell(release.repoName);
      const tag = escapeMarkdownTableCell(release.tagName);
      const name = escapeMarkdownTableCell(release.name);
      const date = formatDate(release.publishedAt);
      const author = escapeMarkdownTableCell(release.author.login);
      lines.push(`| ${repo} | ${tag} | ${name} | ${date} | ${author} |`);
    }

    lines.push("");

    // Details blocks for release bodies
    for (const release of releases) {
      if (!release.body || release.body.trim() === "") continue;
      lines.push(`<details>`);
      lines.push(`<summary>${release.repoName} ${release.tagName}</summary>`);
      lines.push("");
      lines.push(release.body);
      lines.push("");
      lines.push(`</details>`);
      lines.push("");
    }
  }

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, "releases.md"), lines.join("\n"));
  console.log(`Generated markdown report → ${join(outputDir, "releases.md")}`);
}

async function main(): Promise<void> {
  const config = getConfig();
  const projectRoot = process.cwd();

  await generateSite({
    dataPath: resolve(projectRoot, "data", "releases.json"),
    outputDir: resolve(projectRoot, config.outputDir),
    templatesDir: resolve(projectRoot, "templates"),
    siteTitle: config.siteTitle,
    siteUrl: config.siteUrl,
    userFetcher: createGithubUserFetcher(config.githubToken),
    includePrivateIssues: config.includePrivateIssues,
  });
}

// Only run main when this file is the direct entry point (not imported as a module)
const isMain =
  process.argv[1] &&
  new URL(import.meta.url).pathname === new URL(process.argv[1], "file://").pathname;

if (isMain) {
  main().catch((err) => {
    console.error("Fatal:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
