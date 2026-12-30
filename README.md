# change-blogger

Static changelog website that aggregates GitHub release notes across all repositories in a GitHub organization.

## Setup

### 1. Create a GitHub Token

You need a GitHub personal access token with read access to your org's repositories.

**Fine-grained token (recommended):**
- Go to GitHub Settings > Developer settings > Personal access tokens > Fine-grained tokens
- Set Resource owner to your organization
- Repository access: All repositories (or select specific ones)
- Permissions:
  - **Contents**: Read-only
  - **Metadata**: Read-only

**Classic token:**
- Go to GitHub Settings > Developer settings > Personal access tokens > Tokens (classic)
- Select the `repo` scope (or `public_repo` for public repos only)

### 2. Configure

```sh
cp config.example.json config.json
```

Edit `config.json` and add your token:

```json
{
  "org": "your-org",
  "githubToken": "ghp_...",
  "outputDir": "site",
  "siteTitle": "Changelog",
  "siteUrl": "https://your-org.github.io/change-blogger",
  "excludeRepos": [],
  "includeDraftReleases": false,
  "includePrivateIssues": false
}
```

Alternatively, set the `GITHUB_TOKEN` environment variable and omit `githubToken` from the config.

### 3. Install & Build

```sh
npm install
npm run build
```

### 4. Fetch Release Data

```sh
npm run fetch
```

This writes release data to `data/releases.json` and issue data to `data/issues.json`.

### 5. Build & Serve the Site

```sh
make site    # build, fetch, and generate into site/
make serve   # serve site/ at http://localhost:11080 (override: make serve SERVE_PORT=11081)
```

## Issues Page

The generated site includes `site/issues.html`, linked from the **Issues** item in the site navigation. It lists every issue (open and closed, pull requests excluded) across the org's repositories in one table:

- **Columns:** repo, number, title, author, assignees, labels, state, created and closed dates.
- **Links:** each issue title links out to the issue on GitHub, and each repo name links out to the repo on GitHub.
- **Sort:** click any column header to sort ascending/descending.
- **Filter:** free-text search plus repo, state, author, assignee, label, and created/closed date-range filters.
- **Pagination:** 25, 50, 100, or 250 rows per page.

Issue data comes from `data/issues.json`, written by `npm run fetch` (or `make fetch`). If that file is missing, the page renders with an empty table.

### Private repos

By default, issues from private repos are skipped. Set `includePrivateIssues` to `true` in `config.json` to include them.

**Note:** the generated site is static HTML. With `includePrivateIssues` enabled, titles, labels, authors, and assignees of private repo issues are embedded in `issues.html` and visible to anyone who can access the published site. Only enable it when the site is hosted somewhere restricted to people allowed to see those repos.

`generate` re-checks the flag too: when `includePrivateIssues` is off, it drops any private-repo issue still in `data/issues.json` (for example, one left over from an earlier fetch run with the flag on) and logs a warning.

## Config Options

| Option | Required | Default | Description |
|--------|----------|---------|-------------|
| `org` | Yes | — | GitHub organization name |
| `githubToken` | No | `$GITHUB_TOKEN` | GitHub personal access token |
| `outputDir` | No | `"site"` | Directory for generated HTML |
| `siteTitle` | No | `"Changelog"` | Site title |
| `siteUrl` | No | `""` | Base URL for the site |
| `excludeRepos` | No | `[]` | Repos to skip |
| `includeDraftReleases` | No | `false` | Include draft releases |
| `includePrivateIssues` | No | `false` | Include issues from private repos on the issues page |

## License

MIT
