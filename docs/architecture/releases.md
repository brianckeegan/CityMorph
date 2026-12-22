# Releases

There are two kinds of releases. Each has its own tag, and neither needs the other.

## App releases

Tag `vX.Y.Z`. The app and the pipeline share one version number.

1. Move the notes under `## [Unreleased]` in `CHANGELOG.md` into a new `## [X.Y.Z] - date` section.
2. Run `python3 scripts/bump-version.py X.Y.Z` (or `npm run bump -- X.Y.Z` from `web/`). It sets `web/package.json`,
   `web/package-lock.json` and `pipeline/pyproject.toml`. `--check` tells you whether they agree.
3. Commit, merge to `main`, then tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.

Or skip step 3's command and publish from the web page instead: **Releases → Draft a new release → Choose a tag**,
type `vX.Y.Z` and pick **Create new tag on publish**, set the target to `main`, leave the description empty (the
changelog section is filled in), and press **Publish release**. The workflow then adds the files to that release.

Either way, `.github/workflows/release.yml` runs. It checks that the tag matches the version files, runs `tsc`,
`vitest`, `ruff` and `pytest`, and builds the site. It then creates the GitHub Release, or fills in the one published
from the web page, with the changelog section as its notes (or generated notes if there is none). The release holds a zip of the built site with its data, which you can host
offline, the pipeline wheel, and a `SHA256SUMS` file.

If a release run fails, fix the cause on `main`, then open **Actions → Release → Run workflow** and enter the tag. That
run uses the workflow file from `main`, but checks out, checks and builds the tagged commit, and replaces the release's
files. (Re-running the failed run would use the workflow file as it was at the tag.)

## Data releases

Tag `data-YYYY-MM-DD`. City data changes on its own schedule. After rebuilding cities with `citymorph-build`:

```bash
pip install -e pipeline
citymorph-release             # pack and print the command; changes nothing on GitHub
citymorph-release --publish   # pack and run gh release create data-<today>
```

It writes to `release-data/`: one `<slug>.tar.gz` per city (reproducible: the same bundles give the same bytes),
`cities.json`, `data.json` (per city: build date, fields, file sizes, sources) and `SHA256SUMS`. Publishing needs the
`gh` CLI signed in with access to the repository. See the [CLI reference](../reference/cli.md#citymorph-release).

You can also publish without a local checkout. On GitHub, open **Actions → Data release → Run workflow**, choose the
branch, and optionally enter a date. The workflow (`.github/workflows/data-release.yml`) packs the bundles committed on
that branch, publishes `data-<date>`, and stops if that release already exists. It rebuilds no cities.

### Pinning the data and `npm run fetch-data`

`web/data-version`, when it exists, holds the data release the app uses, for example `data-2026-12-19`, so changing the data is a
one-line change that can be reviewed and reverted.

```bash
cd web
npm ci
npm run fetch-data
npm run dev
```

`fetch-data` downloads `SHA256SUMS`, `cities.json` and every city archive from that release, checks each file against its
checksum, and unpacks them into `web/public/data/`. It stops with an error on any mismatch, and does nothing when the files
are already from the pinned release. The Pages deploy and the release workflow run it before building, but only when
`web/data-version` exists. Until the first data release exists, the data stays committed in `web/public/data/` and
`fetch-data` prints a message and does nothing.

## Publishing the site

Every push to `main` publishes the app, with the twelve prebuilt cities, to GitHub Pages
(`.github/workflows/pages.yml`), and these docs under `/CityMorph/docs/`.
