import { Octokit } from "@octokit/rest";
import type { Config, IssuesData, OrgIssue, Release } from "./types.js";

export function createClient(token: string): Octokit {
  return new Octokit({ auth: token });
}

export async function fetchOrgRepos(
  octokit: Octokit,
  org: string
): Promise<Array<{ name: string; url: string; description: string }>> {
  const repos: Array<{ name: string; url: string; description: string }> = [];

  for await (const response of octokit.paginate.iterator(
    octokit.rest.repos.listForOrg,
    { org, per_page: 100, type: "sources" }
  )) {
    for (const repo of response.data) {
      if (repo.archived) continue;
      repos.push({
        name: repo.name,
        url: repo.html_url,
        description: repo.description || "",
      });
    }
  }

  repos.sort((a, b) => a.name.localeCompare(b.name));

  const rateLimit = await octokit.rest.rateLimit.get();
  const remaining = rateLimit.data.rate.remaining;
  console.log(`  Rate limit remaining: ${remaining}`);

  return repos;
}

export async function fetchRepoReleases(
  octokit: Octokit,
  owner: string,
  repo: string,
  includeDrafts: boolean
): Promise<Release[]> {
  const releases: Release[] = [];

  for await (const response of octokit.paginate.iterator(
    octokit.rest.repos.listReleases,
    { owner, repo, per_page: 100 }
  )) {
    for (const rel of response.data) {
      if (rel.draft && !includeDrafts) continue;

      releases.push({
        id: rel.id,
        repoName: repo,
        repoUrl: `https://github.com/${owner}/${repo}`,
        tagName: rel.tag_name,
        name: rel.name || rel.tag_name,
        body: rel.body || "",
        htmlUrl: rel.html_url,
        publishedAt: rel.published_at || rel.created_at,
        isDraft: rel.draft ?? false,
        isPrerelease: rel.prerelease,
        author: {
          login: rel.author?.login || "unknown",
          avatarUrl: rel.author?.avatar_url || "",
          htmlUrl: rel.author?.html_url || "",
        },
      });
    }
  }

  releases.sort(
    (a, b) =>
      new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
  );

  return releases;
}

export interface FetchOrgIssuesOptions {
  /** Include issues from private repos. Defaults to false. */
  includePrivate?: boolean;
}

/**
 * Fetches every issue (open and closed) across the org's non-archived,
 * non-excluded repos. Private repos are skipped unless `includePrivate` is
 * set. Pull requests returned by the issues API are dropped. Uses per-repo
 * listing so results are not subject to the search API's 1000-result cap.
 */
export async function fetchOrgIssues(
  octokit: Octokit,
  org: string,
  excludeRepos: string[],
  options: FetchOrgIssuesOptions = {}
): Promise<OrgIssue[]> {
  const includePrivate = options.includePrivate === true;
  const excluded = new Set(excludeRepos);
  const repos: IssueRepo[] = [];

  for await (const response of octokit.paginate.iterator(
    octokit.rest.repos.listForOrg,
    { org, per_page: 100, type: "sources" }
  )) {
    for (const repo of response.data) {
      if (repo.archived || excluded.has(repo.name)) continue;
      if (repo.private && !includePrivate) continue;
      if (repo.has_issues === false) continue;
      repos.push({ name: repo.name, url: repo.html_url, isPrivate: repo.private });
    }
  }

  const issues: OrgIssue[] = [];

  for (const repo of repos) {
    // Collect per repo so a repo that fails mid-pagination contributes nothing.
    const repoIssues: OrgIssue[] = [];
    try {
      for await (const response of octokit.paginate.iterator(
        octokit.rest.issues.listForRepo,
        { owner: org, repo: repo.name, state: "all", per_page: 100 }
      )) {
        for (const issue of response.data) {
          if (issue.pull_request) continue;
          repoIssues.push(toOrgIssue(repo, issue));
        }
      }
    } catch (err) {
      // 404/410: the repo vanished or has issues disabled. Skip just that
      // repo. Anything else (5xx, rate limits) aborts so fetch never writes
      // a silently truncated issues.json.
      const status = (err as { status?: unknown } | null)?.status;
      if (status !== 404 && status !== 410) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`  Skipping issues for ${repo.name} (${status}): ${reason}`);
      continue;
    }
    issues.push(...repoIssues);
  }

  const rateLimit = await octokit.rest.rateLimit.get();
  const remaining = rateLimit.data.rate.remaining;
  console.log(`  Rate limit remaining: ${remaining}`);

  return issues;
}

/**
 * The fetch script's issues step: fetches issues honoring the config's
 * excludeRepos and includePrivateIssues, in the shape written to
 * data/issues.json.
 */
export async function buildIssuesData(
  octokit: Octokit,
  config: Config,
  generatedAt: string
): Promise<IssuesData> {
  const issues = await fetchOrgIssues(octokit, config.org, config.excludeRepos ?? [], {
    includePrivate: config.includePrivateIssues,
  });
  return { org: config.org, generatedAt, issues };
}

type RawIssue = Awaited<
  ReturnType<Octokit["rest"]["issues"]["listForRepo"]>
>["data"][number];

interface IssueRepo {
  name: string;
  url: string;
  isPrivate: boolean;
}

function toOrgIssue(repo: IssueRepo, issue: RawIssue): OrgIssue {
  return {
    repoName: repo.name,
    repoUrl: repo.url,
    isPrivate: repo.isPrivate,
    number: issue.number,
    title: issue.title,
    htmlUrl: issue.html_url,
    state: issue.state === "closed" ? "closed" : "open",
    stateReason: issue.state_reason ?? null,
    author: issue.user?.login || "unknown",
    assignees: (issue.assignees ?? []).map((a) => a.login),
    labels: (issue.labels ?? [])
      .map((l) => (typeof l === "string" ? l : (l.name ?? "")))
      .filter((name) => name !== ""),
    createdAt: issue.created_at,
    closedAt: issue.closed_at ?? null,
    updatedAt: issue.updated_at,
    commentCount: issue.comments,
  };
}
