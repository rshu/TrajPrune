# Releasing TrajPrune

TrajPrune publishes to **GitHub Releases**, **PyPI (`trajprune`)**, and **Homebrew (`rshu/homebrew-trajprune`)** from a version tag `vX.Y.Z` via [`.github/workflows/release.yml`](../.github/workflows/release.yml).

## One-Time Setup

### 1. PyPI Trusted Publishing (OIDC)
1. On https://pypi.org/manage/account/publishing/, add a Trusted Publisher:
   - **PyPI Project Name:** `trajprune`
   - **Owner:** `rshu`
   - **Repository:** `TrajPrune`
   - **Workflow:** `release.yml`
   - **Environment:** `pypi`
2. In `rshu/TrajPrune` → Settings → Environments, create an environment named `pypi` (optionally with required reviewers).

### 2. Optional Automatic Homebrew Tap Dispatch
To dispatch `update.yml` on `rshu/homebrew-trajprune` automatically after each GitHub Release:
1. Create a fine-grained PAT scoped to `rshu/homebrew-trajprune` with **Actions: Read and write**.
2. Add it to `rshu/TrajPrune` → Settings → Secrets and variables → Actions as `HOMEBREW_TAP_TOKEN`.

*(Without this secret, the release workflow still succeeds and prints the manual `gh workflow run` command in the job summary.)*

## Cutting a Release

1. Update the version in both files:
   - `package.json` (`"version"`)
   - `packaging/pypi/trajprune/__init__.py` (`__version__`)
2. Validate locally:
   ```bash
   npm run version:check
   npm run typecheck
   npm test
   npm run build
   npm run package:release
   uv build --out-dir dist/pypi
   uvx twine check --strict dist/pypi/*
   ```
3. Commit, tag, and push:
   ```bash
   git add package.json packaging/pypi/trajprune/__init__.py
   git commit -m "Release vX.Y.Z"
   git tag -a vX.Y.Z -m "TrajPrune vX.Y.Z"
   git push origin main --follow-tags
   ```
4. Automated publish steps:
   - **GitHub Release:** creates `vX.Y.Z` with `trajprune-vX.Y.Z.tar.gz`, `SHA256SUMS.txt`, and generated release notes.
   - **PyPI:** publishes `trajprune-X.Y.Z-py3-none-any.whl` and `trajprune-X.Y.Z.tar.gz` via Trusted Publishing.
   - **Homebrew (`rshu/homebrew-trajprune`):** dispatches `update.yml` (or run `gh workflow run update.yml --repo rshu/homebrew-trajprune -f version=X.Y.Z`), then merge the prepared branch once the 4-OS formula test matrix passes.

## Dry-Run

Trigger **Release** manually via `workflow_dispatch` (defaults to `dry_run: true`) to run the full build, tarball check, PyPI wheel/sdist build, `twine check --strict`, and isolated wheel smoke test without publishing.
