# Changelog

All notable changes to CivicMorph are listed here, newest first. The app (`web/`) and the
pipeline (`pipeline/`) share one version number. City data is released separately under
`data-YYYY-MM-DD` tags (see the README). The format follows
[Keep a Changelog](https://keepachangelog.com/), and versions follow
[semantic versioning](https://semver.org/).

## [Unreleased]

### Added
- Versioned releases: this changelog, `scripts/bump-version.py`, a workflow that publishes a
  GitHub Release when a `v*` tag is pushed, a packer for data releases, and
  `npm run fetch-data` to download a pinned data release (#21).

## [0.2.0] - 2026-12-19

The first version with the interactive simulator. It has not been tagged; this entry
summarizes the work so far from the commit history.

### Added
- Map view controls, seeds shown on the map, regional transit, a wildfire buffer, center
  names, and Chapel Hill in place of Durham (#45).
- Massing setbacks, Census calibration, clean-slate hazards, goal profiles, a retreat
  interface and transit topology (#42).
- More growth models: ballistic aggregation, cluster condensation, reaction-diffusion and
  annealing (#41).
- Dielectric breakdown and correlated percolation growth models (#26), and a growth plan
  mode based on diffusion-limited aggregation (#25).
- A transit network layer with three generators (#24).
- Wildfire, aviation noise and nuisance layers in the city bundles, and managed retreat
  from flood, fire and nuisances as Step 6 of the plan.
- A growth target that scales from 20% to 200% of today's size, collapsible panels and
  plain-language help (#27, #28).
- GitHub Actions: CI checks (types, tests, build, `ruff`, `pytest`) and a GitHub Pages
  deploy.
- Prebuilt data for ten cities, a city picker, and city presets.
- A clean-slate plan alongside sprawl repair, and terrain-based center siting with
  in-browser walk routing.

### Changed
- Explanations now appear in a tinted box instead of a side bar.
- Floodways and prominences are zoned as natural (T1) by default.
- The pipeline is sturdier when building many cities.

### Fixed
- The clean-slate shortfall: routing holes, infill and intensity fallbacks.

## Earlier - 2026-02-23

The original Python framework, later replaced by the web app.

### Added
- The CivicMorph framework, a Mesa agent-based model, additional user guides and
  revised tutorials.
