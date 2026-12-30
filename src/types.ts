export interface Release {
  id: number;
  repoName: string;
  repoUrl: string;
  tagName: string;
  name: string;
  body: string;
  htmlUrl: string;
  publishedAt: string;
  isDraft: boolean;
  isPrerelease: boolean;
  author: {
    login: string;
    avatarUrl: string;
    htmlUrl: string;
  };
}

export interface RepoSummary {
  name: string;
  url: string;
  description: string;
  releases: Release[];
  latestRelease?: Release;
}

export interface SiteData {
  org: string;
  generatedAt: string;
  repos: RepoSummary[];
}

export interface Config {
  org: string;
  githubToken?: string;
  outputDir: string;
  siteTitle: string;
  siteUrl: string;
  excludeRepos?: string[];
  includeDraftReleases?: boolean;
  /** Include issues from private repos on the issues page (issue #31). */
  includePrivateIssues?: boolean;
}

export interface ReleaseCardData {
  repoName: string;
  tagName: string;
  name: string;
  publishedAt: string;
  relativeDate: string;
  bodyHtml: string;
  htmlUrl: string;
  author: {
    login: string;
    avatarUrl: string;
    htmlUrl: string;
  };
  /** Pre-rendered user pill for the release author (issue #20). */
  authorPillHtml: string;
}

export interface TimeBucketData {
  label: string;
  releases: ReleaseCardData[];
}

/** A developer extracted from release authors for the right sidebar (issue #24). */
export interface DeveloperInfo {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

/**
 * An issue from any repo in the org, for the issues page (issue #31).
 *
 * stateReason, updatedAt and commentCount are not shown by issues.eta (it
 * drops them from the embedded payload). They are kept in issues.json on
 * purpose, as raw data for future columns and other consumers of the file.
 */
export interface OrgIssue {
  repoName: string;
  /** Link out to the repository on GitHub. */
  repoUrl: string;
  /**
   * Whether the issue's repo is private. generate re-checks this against
   * includePrivateIssues so a stale issues.json cannot leak private issues.
   */
  isPrivate: boolean;
  number: number;
  title: string;
  /** Link out to the issue on GitHub. */
  htmlUrl: string;
  state: "open" | "closed";
  stateReason: string | null;
  author: string;
  assignees: string[];
  labels: string[];
  createdAt: string;
  /** null while the issue is open. */
  closedAt: string | null;
  updatedAt: string;
  commentCount: number;
}

/** Issue data written to data/issues.json by fetch (issue #31). */
export interface IssuesData {
  org: string;
  generatedAt: string;
  issues: OrgIssue[];
}
