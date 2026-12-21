# Changelog

All notable changes to DepAgent are documented in this file.

## v0.1.0 Documentation and architecture

- Defined the DepAgent product vision and scope.
- Created the Product Requirements Document.
- Created the system architecture document with core, adapter, registry, workspace, lockfile, CLI, and MCP layers.
- Created the implementation plan.
- Created the CLI specification.
- Created the MCP specification.
- Created the roadmap.
- Created the AI agent contribution guide.
- Added the MIT license.
- Added the guide for adding new ecosystems.
- Documented the MVP requirements, supported ecosystems, monorepository behavior, safety rules, CLI interface, MCP interface, testing strategy, and future milestones.

## v0.1.1 Foundation

- Created the TypeScript and Node.js 22 project.
- Added CLI commands check, update, and mcp.
- Added the MCP stdio server with three tools.
- Added adapters for npm package.json, PyPI pyproject.toml, Go go.mod, and crates.io Cargo.toml.
- Added recursive manifest discovery.
- Added built in ignore directories and root gitignore support.
- Added maximum depth and custom ignore patterns.
- Added manifest scoped reports.
- Added registry clients with in memory cache and request timeouts.
- Added minor and major classification.
- Added pinned dependency protection.
- Added dry run mode and package and manifest filters.
- Added targeted format preserving updates.
- Added best effort lockfile synchronization.
- Added workspace aware synchronization for npm, pnpm, and Cargo.
- Added initial unit and integration tests.

## v0.1.2 Discovery

- Added bounded recursive traversal.
- Added the default maximum discovery depth.
- Added the built in ignored directories.
- Added root gitignore processing.
- Added custom ignore patterns.
- Added glob pattern support.
- Added negated ignore rule support.
- Added detection for all four supported manifest files.
- Added normalized relative manifest paths.
- Added deterministic manifest result sorting.

## v0.1.3 Adapters and parsing

- Improved package.json parsing.
- Added targeted version replacement without rewriting manifest formatting.
- Added PEP 621 dependency array support.
- Added Poetry dependency support.
- Added Poetry inline dependency tables.
- Added Go require block and comment support.
- Improved Cargo dependency parsing.
- Added Cargo inline dependency tables.
- Added Cargo workspace detection.
- Preserved comments and original formatting in TOML and Go files.
- Extended the adapter interface with workspace metadata support.

## v0.1.4 Registries and caching

- Added npm registry latest version lookup.
- Added PyPI JSON API latest version lookup.
- Added Go proxy latest version lookup.
- Added crates.io latest version lookup.
- Added HTTP request timeouts.
- Added normalized cache keys by ecosystem and package name.
- Added concurrent lookup deduplication through shared in flight promises.
- Added explicit HTTP rate limit and network error handling.
- Added injectable registry fetchers for deterministic tests.
- Added registry tests for all supported ecosystems, endpoint paths, cache reuse, and rate limit errors.

## v0.1.5 Classification and planning

- Added explicit manifest scoped update planning.
- Added separate minor, major, and pinned update groups.
- Added same major minor classification and cross major classification.
- Added current and older version filtering.
- Preserved complete version constraints including suffix ranges.
- Added planning tests for minor, major, pinned, current, and older dependencies.

## v0.1.6 Mutation and lockfiles

- Added a dedicated lockfile scope resolver.
- Added npm workspace detection and root synchronization.
- Added pnpm workspace detection and lockfile only synchronization.
- Added yarn lockfile detection and synchronization.
- Added Cargo workspace root synchronization.
- Added isolated Poetry, uv, and Go lockfile runners.
- Added warnings for missing lockfile tools and non zero exits.
- Preserved dry run behavior without manifest or lockfile writes.
- Added lockfile scope and unavailable runner tests.

## v0.1.7 Manifest discovery cache and fast scanner

- Added an operating system manifest discovery cache outside project repositories.
- Added atomic cache writes with silent fallback when cache storage is unavailable.
- Added depagent.json and .depagent.json configuration support.
- Added configuration validation, path traversal protection, and missing manifest warnings.
- Added workspace topology caching with workspace root modification time checks.
- Added cache invalidation for scan options, TTL, Git state, and manifest existence.
- Added Git manifest discovery with a two-second timeout and filesystem fallback.
- Added CLI --no-cache and MCP refreshCache controls.
- Added manifest cache and configuration tests.

## v0.1.8 Interfaces and tests

- Added documented CLI exit codes for successful checks, missing manifests, and available updates.
- Added strict CLI depth validation and cache controls.
- Added complete MCP tool schemas including cache refresh and discovery options.
- Added structured MCP operation errors.
- Added polyglot monorepository and MCP integration tests.
- Added GitHub Actions CI validation and npm publication workflows.
- Added npm package content verification before publication.

## v0.2.0 Safe major update foundation

- Added an MCP confirmation gate for major dependency updates.
- Added structured warnings about possible breaking changes before major mutations.
- Prevented major-update mutations until the user explicitly confirms continuation.
- Added a major update preview with current versions, latest versions, major gaps, and available strategies.

## v0.2.1 Smart major stepping

- Added registry version history lookup for npm, PyPI, Go, and crates.io.
- Added `next` and `latest` strategies for multi-major updates.
- Preserved version prefixes during stepped major updates.
- Treated Go `0.x` minor-line changes as major-risk updates.
- Added direct versus stepped major update reporting.
- Made every discovered manifest visible in human-readable output, including manifests with no updates.
- Added registry diagnostics with ecosystem, package, request URL, HTTP status, and underlying network or response errors.
- Kept manifest output compact by default; added `check --all` and MCP `includeAll: true` for full manifest listings.

## v0.2.2 Per-target update strategies

- Added `current-major` updates within the installed major line.
- Added explicit `target-major` selection.
- Added manifest/package-scoped MCP rules for mixed monorepository updates.
- Added CLI `--strategy` and `--target-major` options.
- Added `depagent init` and `.depagent/config.toml` project configuration.
- Replaced legacy JSON project configuration files.
- Added a version and command overview for the CLI without arguments.

## v0.2.3 Persistent dependency index

- Added `depagent index`.
- Added `.depagent/index.json` for persisted dependency manifest discovery.
- Made CLI `check` and `update` use the saved project index.
- Added MCP `index_dependencies` and automatic first-use indexing.
- Added MCP `refreshIndex` support for repositories with newly added manifests.

## v0.2.4 Peer dependency compatibility analysis

- Added npm peer dependency metadata lookup for exact proposed package versions.
- Added compatibility analysis between proposed dependency versions and peer ranges.
- Added structured compatibility issues to operation results.
- Added compatibility warnings to CLI and MCP responses.
- Added `warn` and `reject` compatibility policies.
- Added `compatibility_policy` project configuration.
- Added CLI `--compatibility-policy` and MCP `compatibilityPolicy` controls.
- Kept optional npm peer dependencies out of compatibility conflicts.
- Added compatibility analysis and mutation-blocking tests.

## v0.2.5 AI assisted changelog and migration hints

- Added opt-in migration information lookup for major updates.
- Added links to repositories, releases, changelogs, and migration guides.
- Added bounded release notes and changelog content retrieval.
- Disabled external migration source lookup by default.
- Added `migrationInfo` MCP and `--migration-info` CLI controls.

## v0.2.6 Verify and rollback

- Added sequential major updates with an opt-in verification command.
- Added project-local snapshots under `.depagent/snapshots/<date-time>/`.
- Added opt-in restoration of manifests and lockfiles after failed verification.
- Added CLI and MCP verification and rollback parameters.
- Added persistent operation diagnostics under `.depagent/logs/`.

## v0.2.7 Supply-chain cooldown

- Added cooldown filtering for recently published versions across all update types.
- Added CLI, MCP, and TOML configuration support.
- Added publication-date reporting for excluded versions.

## v0.2.8 Project configuration examples

- Added commented TOML examples for all persistent project settings.
- Documented manifest selection, discovery filters, update rules, compatibility,
  migration, and cooldown configuration.

## v0.2.9 CI-friendly output

- Added stable machine-readable JSON output for `check` and `update`.
- Added `--format json` and kept `--json` as a compatibility alias.
- Added schema versioning, operation status, summaries, update records,
  diagnostics, compatibility issues, cooldown exclusions, verification, and
  rollback details to machine-readable results.
- Made CLI and MCP operation results use the same structured output model.
- Documented stable CI exit codes and included the selected exit code in JSON
  results.
- Added tests for deterministic output, diagnostics, verification results, and
  exit code reporting.

## v0.2.10 Discovery exclusions and cached update plans

- Added `excluded_directories` configuration for discovery and indexing.
- Added commented `excluded_directories` examples to generated configuration.
- Saved check plans locally and reused fresh plans during `update` after
  validating operation options and manifest contents.
- Automatically refreshed missing or expired check plans before updates.

## v0.2.11 Docker manifests

- Added `excluded_ecosystems` project configuration for discovery and indexing.
- Added a commented `excluded_ecosystems = ["docker"]` example to `depagent init`.
- Added `depagent init --force` repair support for the ecosystem exclusion example.
- Docker remains enabled by default; projects can opt out when image updates need
  stricter review.
- Docker manifests are included in `check`, while `update` reports but skips
  Docker mutations unless `--include-docker` or MCP `includeDocker: true` is set.
- Machine-readable results expose skipped Docker changes in
  `skippedDockerUpdates` so agents can request explicit user confirmation.
- Corrected Go proxy paths for modules with uppercase path segments and added a
  version-list fallback when the `@latest` endpoint returns 404.
- Ignored Go version/toolchain directives as dependencies, skipped locally
  replaced modules, and treated unavailable private Go modules as non-fatal.
- Retried transient Go proxy failures for public `@latest` lookups.

## v0.2.12 Compatibility recommendations

- Added structured recommendations for peer dependency conflicts, including
  required ranges, proposed versions, and reasons.
- Added package-manager commands for safe missing-peer recommendations.
- Marked ambiguous conflicts for manual review.
- Included recommendations in CLI and structured MCP/CI results.
- Added a recommendation preview without changing manifests or lockfiles.

## v0.2.13 Explicit compatibility fixes

- Added `depagent fix compatibility` with preview and `--apply` modes.
- Added the MCP `fix_compatibility` tool with explicit confirmation.
- Applied only safe missing-peer fixes through the detected package manager.
- Added snapshots and rollback for applied compatibility fixes.
- Kept ordinary `check` and `update` free of compatibility-fix mutations.

## v0.2.14 CLI progress and output readability

- Added separate scan and dependency lookup progress stages to `check`.
- Displayed discovered package-file counts and paths.
- Reused fresh check plans during `update` and added `update --force`.
- Added cache, update, and lockfile synchronization progress output.
- Improved interactive headings, actionable commands, and diagnostic log paths
  while preserving machine-readable output.

## v0.2.15 Package installation

- Install dependencies after manifest updates, sequentially once per workspace.
- Add `--no-install` to leave lockfiles and installed dependencies untouched.
- Display installation progress and retain `--no-sync` as an alias.
- Synchronize shared workspaces only after their manifests have all been updated.
- Use `uv sync`, `poetry install`, and `cargo fetch` for package synchronization.
- Report missing package managers, non-zero exits, and timeouts as warnings.
- Keep Docker images unpulled and unbuilt.
- Run installation before each major-update verification unless it is skipped;
  snapshot rollback does not restore installed dependencies.

## v0.2.16 CLI guidance and diagnostics

- Add `--major next` and `--major latest` shorthand and actionable commands
  when a major update requires a strategy, including package-specific examples
  in diagnostics.
- Show update command examples after text-mode `check` results with updates.
- Show warning details in the CLI and write update diagnostics for warnings
  from fresh and cached checks.
- Separate update and installation stages visually and show package-manager
  commands without a misleading installation progress bar.
- Preserve machine-readable JSON output.

## v0.2.17 npm alias support

- Support npm aliases with explicit semantic versions, including scoped packages,
  while preserving alias names and version constraints during updates.
- Report vulnerability summaries from `npm install` as warnings, include them in
  diagnostics logs and JSON output, and suggest `npm audit` and `npm audit fix`.

## v0.2.18 Dependency exclusions and concise diagnostics

- Add package exclusions to project configuration and MCP.
- Document update rules as an alternative to exclusions.
- Keep detailed CLI warnings in diagnostic logs, with terminal fallback.
