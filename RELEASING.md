# Releasing ChatGPTBox

Official releases of ChatGPTBox are cut by the **Release** GitHub Actions workflow
([.github/workflows/release.yml](.github/workflows/release.yml)), triggered manually via
`workflow_dispatch`. Manual local tag releases are kept as an emergency fallback through
[.github/workflows/tagged-release.yml](.github/workflows/tagged-release.yml).

ChatGPTBox is a personal-first, source-public **Chromium Manifest V3** extension.
Releases publish a single full production archive (`chromium.zip`). Firefox MV2 and
`-without-katex-and-tiktoken` reduced archives are retired to git history.

## Prerequisites (one-time setup)

- **Branch protection caveat.** The finalize step pushes the `chore: release v<version>`
  commit and `v<version>` tag to `master` using the workflow's `GITHUB_TOKEN`. If
  `master` has branch protection enabled, allow pushes from GitHub Actions (or add an
  exception), otherwise the release commit/tag push will be rejected.
- **No external registry token required.** ChatGPTBox ships its browser extension archive
  through GitHub Releases (`chromium.zip`).
  The workflow uses the repository's built-in `GITHUB_TOKEN` with `contents: write`.

<a id="pre-release-privacy-check"></a>

## Pre-release privacy and secret self-check

Before any public commit, tag, or GitHub Release, verify every item directly:

- [ ] No plaintext API tokens, passwords, private keys, or session cookies exist in
  tracked files or commit history.
- [ ] Local runtime configs and secrets (`.env`, `.env.*`, `*.pem`, `*.key`, `*.har`,
  `*.har.*`, `local-diagnostics/`, `~/.chatgptbox/*`) stay listed in
  [.gitignore](.gitignore) and excluded from staging.
- [ ] Raw personal archives (`*.zip`, `*.csv`, `*.xlsx`, `*.pdf`), private wordlists, and
  account backups stay outside Git.
- [ ] Sample fixtures, screenshots, and skill references use synthetic placeholders rather
  than real account names, customer identifiers, or real session data.
- [ ] Internal hostnames, private LAN or overlay IPs, personal emails, custom private
  service ports, and local paths containing real usernames are removed or generalized
  before public release.
- [ ] Exported logs, transcripts, and diagnostic captures have bearer headers, basic auth
  URLs, and prefixed tokens stripped.
- [ ] `git status` and `git diff --cached --name-only` (or `git ls-files --cached`) were
  inspected line by line before committing.
- [ ] A local secret scanner (such as `gitleaks`) passed before publishing to a public
  remote.
- [ ] `git remote -v` points to the intended public repository before running `git push`.

## Cutting a release

1. Land all intended changes on `master` with green checks and complete the
   [Pre-release privacy and secret self-check](#pre-release-privacy-check).
2. Make sure both [README.md](README.md#unreleased) (`### Unreleased`) and
   [README_CN.md](README_CN.md#尚未发布) (`### 尚未发布`) cover everything shipping.
   An empty unreleased section in either language intentionally fails the release.
3. Go to **Actions → Release → Run workflow**, enter the version without a `v` prefix
   (for example `6.0.0`).
4. Optionally run once with `dry_run: true` to exercise version/changelog preparation,
   all quality gates, and the Chromium MV3 production archive without committing,
   tagging, pushing, or publishing a GitHub Release.
5. Run for real (`dry_run: false`). Afterwards verify:
   - `git fetch --tags` shows `v<version>` and `chore: release v<version>` on `master`;
   - the GitHub Release `v<version>` exists with `chromium.zip` attached and the
     extracted changelog notes from `README.md`.

## What the workflow does

1. Prints the plan (`version`, `dry_run`) for the run log.
2. Checks out `master` with full history (`fetch-depth: 0`), sets up Node 22 with npm
   cache, and installs dependencies with `npm ci`.
3. Runs `node scripts/release-prepare.mjs "$VERSION"`, which validates:
   - strict three-part numeric semver `X.Y.Z` (required by Chromium `manifest.json`);
   - strictly greater than the current version;
   - no existing `v<version>` git tag;
   - all three versioned files agree (`package.json`, `package-lock.json` root and
     `packages[""]`, `src/manifest.json`);
   - non-empty `### Unreleased` in `README.md` and `### 尚未发布` in `README_CN.md`.
   It then updates all three versioned files and folds both unreleased changelog sections
   into `### v<version>` with a fresh empty unreleased heading above each.
4. Runs all repository gates in order:
   - `npm run docs:test`
   - `npm run docs:check`
   - `npm run drafts:check`
   - `npm run lint`
   - `npm test`
   - `npm run build`
5. Verifies ZIP integrity (`unzip -tq`) for `build/chromium.zip` and confirms that
   `build/chromium/manifest.json` contains `"version": "<version>"`.
6. Extracts the `### v<version>` release notes from `README.md` via
   `node scripts/release-prepare.mjs "$VERSION" --extract-notes /tmp/release-notes.md`.
7. On `dry_run: true`, prints the archive size and extracted notes and exits without
   modifying Git or creating a release.
8. On a real run, commits the five updated files as `chore: release v<version>`
   (`github-actions[bot]`), creates tag `v<version>`, pushes `master` and `v<version>`,
   and publishes the GitHub Release with `chromium.zip` attached. Because the push
   uses `GITHUB_TOKEN`, it does not recursively re-trigger `tagged-release.yml`.

## Versioning policy

- `package.json`, `package-lock.json` (root and `packages[""]`), and `src/manifest.json`
  share one version and always move together. `scripts/release-prepare.mjs` refuses to
  run if any of them disagree.
- Strict three-part numeric semver `X.Y.Z` (no `-prerelease` suffix, which browser
  extension manifests reject), always strictly greater than the current version. A
  version can only be released once.
- **Patch**: bug fixes, web-adapter compatibility updates, docs, recovery/safety
  tightening. **Minor**: user-visible capabilities, new engine/client controls,
  backward-compatible contract additions. **Major**: breaking contract, scope, or storage
  changes.

## Bilingual changelog discipline

- Accumulate user-visible changes under `### Unreleased` in [README.md](README.md) and
  `### 尚未发布` in [README_CN.md](README_CN.md) as work lands.
- The release script folds each section into `### v<version>` and inserts a fresh empty
  unreleased heading above it, leaving all older release entries untouched.

## Local rehearsal

None of these commit, tag, push, or publish:

```bash
npm run release:prepare -- 6.0.0 --check-only   # validate manifests, tag, and both changelogs
npm run docs:test && npm run docs:check && npm run drafts:check && npm run lint
npm test
npm run build
```

Then dispatch **Actions → Release** with `dry_run: true` for an end-to-end CI rehearsal.

## Emergency manual tag release

If the `Release` workflow cannot push directly to a protected `master` branch, run the
[Pre-release privacy and secret self-check](#pre-release-privacy-check), prepare locally
on a clean `master` checkout, and let
[.github/workflows/tagged-release.yml](.github/workflows/tagged-release.yml) build and
publish from the tag:

```bash
npm run release:prepare -- X.Y.Z
npm run docs:test && npm run docs:check && npm run drafts:check && npm run lint && npm test
git add package.json package-lock.json src/manifest.json README.md README_CN.md
git commit -m "chore: release vX.Y.Z"
git tag "vX.Y.Z"
git push origin master && git push origin "vX.Y.Z"
```
