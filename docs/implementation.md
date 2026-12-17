# Implementation Plan

## Phase 1: Core dependency management

Status: Completed

### Phase 1.1: Foundation

Status: Completed

- Initialize a Node.js 22.12.0 TypeScript package.
- Enable strict type checking and Vitest.
- Define domain types, application service interfaces, and deterministic result models.

### Phase 1.2: Discovery

Status: Completed

- Implement bounded recursive traversal.
- Apply built-in ignored directories, root `.gitignore`, and user glob patterns.
- Detect `package.json`, `pyproject.toml`, `go.mod`, and `Cargo.toml`.
- Normalize and preserve relative manifest paths.
- Use the current working directory as the default project path and five levels as the default maximum depth.
- Skip generated, vendor, environment, and version control directories.

### Phase 1.3: Adapters and parsing

Status: Completed

- Parse JSON with source-range or targeted replacement support.
- Parse TOML while retaining source text and replacement ranges.
- Parse `go.mod` directives without rewriting unrelated content.
- Support PEP 621 and Poetry dependency tables.
- Support Cargo dependency tables and workspace metadata.
- Use targeted source replacement so comments, whitespace, and unrelated fields remain unchanged.

### Phase 1.4: Registries and caching

Status: Completed

- Implement npm, PyPI, Go proxy, and crates.io clients.
- Use `fetch` with abortable timeouts.
- Normalize cache keys by ecosystem and package name.
- Run unique lookups concurrently and aggregate errors as warnings.
- Map npm, PyPI JSON, proxy.golang.org, and crates.io to their corresponding adapters.

### Phase 1.5: Classification and planning

Status: Completed

- Parse current versions and prefixes.
- Identify pinned versus flexible constraints.
- Classify same-major releases as minor and different-major releases as major.
- Produce a manifest-scoped update plan before writing anything.

### Phase 1.6: Mutation and lockfiles

Status: Completed

- Apply targeted source replacements to preserve formatting and comments.
- Implement workspace-root discovery for JavaScript and Rust.
- Run native lockfile commands once per workspace scope.
- Run isolated Python and Go commands in their manifest directories.
- Convert missing executables and non-zero exits into warnings.
- Synchronize npm, pnpm, yarn, and Cargo workspaces once at their root.
- Synchronize independent Python and Go projects from the manifest directory.

### Phase 1.7: Manifest discovery cache and fast scanner

Status: Completed

- Implement the global operating system cache outside the target repository.
- Derive cache file names from the normalized project root using a truncated SHA 256 hash.
- Add atomic cache writes and silent fallback when cache storage is unavailable or invalid.
- Add project configuration loading from `.depagent/config.toml`.
- Support configured `excluded_directories` globs that prune directories from
  manifest discovery and indexing.
- Validate configuration fields, relative manifest paths, and path traversal.
- Apply configuration precedence from CLI or MCP parameters, then repository configuration, then defaults.
- Add configuration errors for invalid TOML and unsafe manifest paths.
- Add warnings for configured manifest paths that do not exist.
- Cache discovered manifest paths and the detected ecosystem using the canonical Ecosystem type and crates identifier.
- Cache workspace topology and workspace root modification times.
- Implement cache invalidation using scan options, TTL, Git HEAD, Git dirty manifest state, and file existence.
- Add CLI no cache and MCP refreshCache controls.
- Implement the Git fast path with git ls files and a two second timeout.
- Apply custom ignore patterns in memory after Git discovery.
- Add filesystem scanning fallback with directory pruning for non Git projects or Git failures.
- Reuse cached workspace topology when workspace root modification times are unchanged.
- Add scanner performance tests for the synthetic CI workload.

### Phase 1.8: Interfaces and tests

Status: Completed

- Implement CLI rendering and exit codes.
- Implement MCP tool registration, descriptions, and schemas.
- Add unit tests for SemVer, constraints, adapters, and cache behavior.
- Add integration fixtures for monorepositories, `.gitignore`, workspaces, dry-run, and lockfile failures.
- Add GitHub Actions workflows for continuous integration and release validation.
- Automate npm package publication on version tags or GitHub releases so DepAgent can be consumed through `npx`.
- Verify the built package with `npm pack --dry-run` before publication.

## Phase 2: Smart upgrades and verification

Status: Completed

### Phase 2.1: Smart Major Stepping

Status: Completed

- Require explicit `confirmMajor: true` before MCP major mutations.
- Return a structured breaking-change warning before an unconfirmed major update.
- Prevent file changes when major-update confirmation is missing.
- Return a major update preview with current versions, latest versions, major gaps, and available strategies.
- Add a major version history lookup for each supported registry.
- Add an opt in one major step mode that updates a dependency from major X to the next available major instead of the newest major.
- Preserve the original version constraint prefix during stepped major updates.
- Treat Go `0.x` minor-line changes as major-risk updates for checking and mutation.
- Add CLI configuration for one major step behavior.
- Add MCP parameters and structured response fields for stepped major updates.
- Report when an update is a direct major jump or a one major step.

### Phase 2.2: Per-target update strategies and project configuration

Status: Completed

- Implement `current-major` selection for the latest version within the current major line.
- Implement per-target `next`, `latest`, and explicit `target-major` selection.
- Support different update strategies for different manifests and packages in one monorepository operation.
- Add MCP rule arrays with manifest-scoped and package-scoped strategy selection.
- Report the selected strategy and target version for every affected package.
- Add CLI strategy, target-major, and repeatable manifest-scoped rule options.
- Preserve major confirmation and version-prefix behavior for all strategies.

- Add `depagent init`.
- Create `.depagent/config.toml` and `.depagent/.gitignore`.
- Use TOML for project configuration and remove legacy JSON configuration files.
- Show version and command help when the CLI is run without arguments.

### Phase 2.3: Persistent dependency index

Status: Completed

- Add `depagent index` for explicit manifest discovery refresh.
- Store discovered manifests in `.depagent/index.json`.
- Make CLI `check` and `update` use the project index.
- Automatically create the index on the first MCP check or update.
- Add the MCP `index_dependencies` tool and `refreshIndex` parameter.
- Tell AI agents when reindexing is appropriate after manifest files change.

### Phase 2.4: Peer dependency compatibility analysis

Status: Completed

- Read npm `peerDependencies` metadata for the exact proposed package version.
- Compare proposed updates with peer dependency requirements of other dependencies in the manifest.
- Report incompatible or potentially conflicting peer dependency ranges before mutation.
- Include structured compatibility issues and warnings in CLI and MCP results.
- Support `warn` and `reject` compatibility policies; reject prevents conflicting mutations.
- Configure the policy with `compatibility_policy` in `.depagent/config.toml`, `--compatibility-policy` in the CLI, or `compatibilityPolicy` in MCP.

### Phase 2.5: AI assisted changelog and migration hints

Status: Completed

- Retrieve release and changelog metadata for major updates only.
- Extract GitHub repository, release, and changelog URLs from registry metadata.
- Add opt-in links to GitHub Releases, CHANGELOG files, and migration guides to CLI and MCP responses.
- Return structured migration hint fields for AI agents.
- Keep external changelog retrieval timeout bound, size-limited, and best effort.
- Keep migration lookup disabled by default; use `migration_info = "none"`, `"links"`, or `"content"` to control it.
- Return warnings when an explicitly requested migration source is unavailable.

### Phase 2.6: Verify and rollback

Status: Completed

- Add the CLI option `--test-cmd <command>`.
- Run major updates sequentially instead of applying all major updates at once.
- Run the configured verification command after each individual update.
- Record the pre-update file state before starting a verified update sequence.
- Restore the manifest, lockfile, and affected project files when verification fails.
- Stop the sequence after a failed update and return the failed package and command output.
- Add MCP parameters for verification command and rollback behavior.
- Require explicit user opt in before running commands or restoring files.
- Add integration tests for successful verification, failed verification, partial progress, and rollback.
- Write operation warnings and errors to persistent `.depagent/logs/<date-time>-<command>.log` files and keep console output concise.

### Phase 2.7: Supply-chain cooldown

Status: Completed

- Add the CLI option `--cooldown <days>`.
- Add an equivalent MCP parameter.
- Add the `cooldown_days` project setting in `.depagent/config.toml`; CLI and MCP values override it.
- Include a commented `cooldown_days` example in the file created by `depagent init`.
- Read publication timestamps from registry metadata.
- Exclude versions published less than the configured number of days ago for major, minor, and patch releases.
- Explain cooldown exclusions in CLI and MCP reports.

### Phase 2.8: Project configuration examples

Status: Completed

- Document all persistent discovery, compatibility, migration, cooldown, and
  strategy settings in the generated TOML configuration.
- Add commented configuration examples with short descriptions to
  `depagent init`.
- Add `depagent init --force` to validate and repair an existing configuration
  without overwriting user settings.
- Document configuration settings and their precedence in the README.
- Keep one-off and safety-sensitive operation flags out of persistent project
  configuration.

### Phase 2.9: CI-friendly output

Status: Completed

- Provide stable machine-readable JSON output for check and update operations
  with a versioned result schema.
- Support `--format json` and retain `--json` as a compatibility alias.
- Document and preserve stable CLI exit codes, including the selected exit code
  in machine-readable results.
- Include operation summaries, diagnostics, warnings, compatibility issues,
  cooldown exclusions, verification, and rollback results.
- Use the same structured operation result model for CLI and MCP responses.
- Add deterministic output tests for summaries, diagnostics, verification, and
  exit code reporting.

### Phase 2.10: Discovery exclusions and cached update plans

Status: Completed

- Persist check plans in `.depagent/check.json` for ten minutes and reuse them
  for compatible updates after validating manifest contents.
- Run a fresh check automatically for missing, expired, or invalid check plans
  and report that decision in the operation result.
- Include a commented `excluded_directories` example for skipping directories
  during discovery and indexing.

### Phase 2.11: Docker manifests

Status: Completed

- Add a Dockerfile adapter for image references and tags.
- Add a Docker Compose adapter for image references in services.
- Preserve YAML formatting, comments, anchors, and unrelated service configuration.
- Add Docker Hub and GHCR registry clients for image tag lookup.
- Add pinned image digest handling and never replace pinned digests automatically.
- Add tests for Dockerfile and Docker Compose parsing and source-preserving updates.
- Add `excluded_ecosystems` project configuration for discovery and indexing.
- Add a commented Docker exclusion example to `depagent init` and repair it with
  `depagent init --force` when missing.
- Include Docker in checks by default, but skip Docker mutations in `update`
  unless the explicit `--include-docker` CLI or `includeDocker` MCP option is set.
- Expose skipped Docker updates structurally so MCP agents can ask for explicit
  user confirmation before retrying with `includeDocker: true`.

### Phase 2.12: Compatibility recommendations

Status: Completed

- Add structured recommendations for compatibility conflicts, including the
  reason, required range, proposed version, and possible action.
- Generate package-manager commands for missing npm peers when the manager and
  workspace scope can be determined safely; otherwise return `manual-review`.
- Return recommendations in CLI output and structured MCP/CI results.
- Add a preview workflow that does not run commands or modify manifests.

### Phase 2.13: Explicit compatibility fixes

Status: Completed

- Add a separate `depagent fix compatibility` workflow with `--dry-run` and
  `--apply` modes.
- Add the MCP `fix_compatibility` tool with preview and explicit confirmation.
- Apply only safe missing-peer fixes through the detected package manager.
- Require explicit confirmation before running package-manager commands.
- Use snapshots and rollback for applied fixes; leave ambiguous conflicts for
  manual review.
- Keep ordinary `check` and `update` free of compatibility-fix mutations.

### Phase 2.14: CLI progress and output readability

Status: Completed

- Add live text-mode progress reporting to CLI `check`.
- Show the discovered package-file count and paths after the progress bar.
- Show a separate package/registry lookup progress stage after discovery.
- Reuse a fresh `check.json` during `update` without rescanning, and provide
  `update --force` to require a fresh check.
- Show update-cache status and verbose update progress in human-readable output.
- Report lockfile synchronization separately before running native package
  manager commands.
- Emphasize text-mode `check` and `update` headings, actionable commands, and
  diagnostic log paths in interactive terminals while preserving clean JSON and
  non-interactive output.

### Phase 2.15: Dependency installation

Status: Completed

- Apply manifest changes before running package managers, then process changed
  scopes sequentially once each.
- Use `npm install`, `pnpm install`, `yarn install`, `poetry install`,
  `uv sync`, `go mod tidy`, and `cargo fetch` for their respective projects.
- Leave Docker images unpulled and unbuilt.
- Add `--no-install` and the compatibility alias `--no-sync`; both skip
  package-manager commands and leave lockfiles untouched. MCP uses
  `syncLockfile: false` for the same behavior.
- Reuse compatible fresh check plans and show installation progress separately
  from scanning, dependency checks, and manifest updates.
- Run installation before each major-update verification when `--test-cmd` is
  used. If installation is skipped, verification uses the existing environment;
  snapshot rollback does not restore installed dependencies.
- Report missing executables, non-zero exits, and timeouts as warnings without
  reverting manifest changes.
- Add tests for workspace command ordering, manifest-only updates, and native
  command selection.

### Phase 2.16: CLI guidance and diagnostics

Status: Completed

- Accept `--major next` and `--major latest` as shorthand for selecting a major
  update strategy while retaining `--major-strategy`.
- Show actionable commands when a major update requires a strategy, with
  package-specific examples in the diagnostics log.
- Show update command examples after text-mode checks that find updates,
  including the Docker opt-in when applicable; preserve JSON output.
- Display warning details in the CLI and write update diagnostics for warnings
  from both fresh and cached checks.
- Separate update and installation stages visually and display each native
  package-manager command without an installation progress bar.
- Test strategy parsing, diagnostics, check guidance, and installation output.

## Technical decisions

The implementation should prefer source-preserving parsers or targeted
range replacement over serializing a complete parsed object. Every adapter
must expose parse, inspect, and update operations without leaking
parser details into the core.
