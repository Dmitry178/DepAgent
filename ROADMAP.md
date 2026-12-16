# DepAgent Roadmap

## v0.1.0 Documentation and architecture

- [x] Product requirements and technical specifications
- [x] System architecture and data flow documentation
- [x] Implementation plan
- [x] CLI and MCP specifications
- [x] AI agent guide and ecosystem extension guide
- [x] MIT license and project documentation

## v0.1.1 Foundation

- [x] TypeScript and Node.js project foundation
- [x] CLI and MCP stdio server
- [x] Initial ecosystem adapter structure
- [x] Initial registry client structure
- [x] Initial dependency classification structure
- [x] Initial update engine and lockfile runner structure
- [x] Initial unit and integration tests

## v0.1.2 Discovery

- [x] Bounded recursive traversal
- [x] Built in ignored directories
- [x] Root gitignore processing
- [x] Custom glob patterns
- [x] Negated ignore rules
- [x] Supported manifest detection
- [x] Normalized relative paths
- [x] Deterministic result sorting

## v0.1.3 Adapters and parsing

- [x] Package json parsing
- [x] PEP 621 and Poetry parsing
- [x] Go module parsing
- [x] Cargo dependency and workspace parsing
- [x] Format preserving targeted replacements
- [x] Workspace metadata support

## v0.1.4 Registries and caching

- [x] Registry clients and per run caching
- [x] Concurrent requests and timeout handling
- [x] Rate limit and network error handling

## v0.1.5 Classification and planning

- [x] Complete SemVer classification
- [x] Complete pinned and range handling
- [x] Manifest scoped update planning

## v0.1.6 Mutation and lockfiles

- [x] Format preserving mutation workflows
- [x] Workspace aware lockfile synchronization
- [x] Isolated project lockfile runners

## v0.1.7 Manifest discovery cache and fast scanner

- [x] Store the manifest discovery cache in the operating system cache directory outside the target repository
- [x] Add cache schema versioning, atomic writes, and silent storage failure fallback
- [x] Add project `.depagent/config.toml` configuration
- [x] Validate configuration values and reject manifest path traversal
- [x] Add configuration errors and warnings for invalid or missing manifest paths
- [x] Cache discovered manifests and workspace topology
- [x] Invalidate cache using scan options, TTL, Git HEAD, Git manifest state, and file existence
- [x] Add the CLI no cache flag and MCP refreshCache parameter
- [x] Implement the Git fast path with git ls files and a two second timeout
- [x] Apply custom ignore patterns after Git discovery
- [x] Add filesystem scanning fallback with directory pruning
- [x] Reuse cached workspace topology when workspace root mtimes are unchanged
- [x] Add manifest cache and configuration tests

## v0.1.8 Interfaces and tests

- [x] Complete CLI rendering and exit codes
- [x] Complete MCP integration
- [x] Full integration and cache test coverage
- [x] Add GitHub Actions CI and npm release workflows

## v0.2.0 Safe major update foundation

- [x] Require explicit confirmation before MCP major mutations
- [x] Warn about possible breaking changes before confirmation
- [x] Prevent mutation when confirmation is missing
- [x] Return a major update preview with current versions, latest versions, major gaps, and available strategies

## v0.2.1: Smart major stepping

- [x] Look up complete registry version history
- [x] Offer `next` and `latest` major update strategies
- [x] Preserve version prefixes for stepped major updates
- [x] Treat Go `0.x` minor-line changes as major-risk updates
- [x] Add CLI and MCP strategy parameters
- [x] Report direct major jumps versus one-major steps

## v0.2.2: Per-target strategies and project configuration

- [x] Add `current-major` updates that stay within the installed major line
- [x] Add explicit `target-major` selection
- [x] Support `current-major`, `next`, `latest`, and `target-major` per manifest and package
- [x] Support mixed update strategies in one monorepository operation
- [x] Add MCP rule arrays and per-package strategy previews
- [x] Add CLI strategy, target-major, and repeatable manifest-scoped rule options
- [x] Preserve major confirmation and version-prefix behavior for all strategies
- [x] Add `depagent init`
- [x] Create `.depagent/config.toml` and an ignored `.depagent/.gitignore`
- [x] Replace legacy JSON configuration files with TOML project configuration
- [x] Show version and command help when the CLI is run without arguments

## v0.2.3: Persistent dependency index

- [x] Add `depagent index`
- [x] Store discovered manifests in `.depagent/index.json`
- [x] Use the project index for CLI `check` and `update`
- [x] Automatically create the index on the first MCP check or update
- [x] Add the MCP `index_dependencies` tool
- [x] Add MCP `refreshIndex` support and reindexing guidance

## v0.2.4: Peer dependency compatibility analysis

- [x] Read peer dependency metadata from supported registry responses
- [x] Compare proposed versions with peer dependency requirements
- [x] Report compatibility warnings in CLI and MCP results
- [x] Support a rejecting compatibility policy before mutation

## v0.2.5: AI assisted changelog and migration hints

- [x] Extract repository, release, changelog, and migration URLs from registry metadata
- [x] Add opt-in links and bounded changelog/release content
- [x] Return structured migration hints for major updates
- [x] Keep external source lookup disabled by default

## v0.2.6: Verify and rollback

- [x] Add CLI and MCP verification and rollback options
- [x] Run major updates sequentially with verification after each update
- [x] Capture verification output, exit codes, and timeouts
- [x] Store project-local snapshots with monorepository path preservation
- [x] Stop after failed verification and optionally restore manifests and lockfiles
- [x] Retain failed snapshots and write detailed warnings and errors to log files
- [x] Keep output concise and add integration coverage for verification and rollback

## v0.2.7: Supply-chain cooldown

- [x] Add the CLI `--cooldown <days>` option
- [x] Add an equivalent MCP parameter
- [x] Read publication timestamps from registry metadata
- [x] Exclude versions published less than the configured number of days ago
- [x] Explain cooldown exclusions in CLI and MCP reports

## v0.2.8: Project configuration examples

- [x] Document all persistent discovery, compatibility, migration, cooldown,
      and strategy settings in the generated TOML configuration
- [x] Add commented configuration examples with short descriptions to `depagent init`
- [x] Add `depagent init --force` to repair existing configuration files
      without overwriting user settings
- [x] Document configuration settings and their precedence in the README
- [x] Keep one-off and safety-sensitive operation flags out of persistent
      project configuration

## v0.2.9: CI-friendly output

- [x] Provide stable machine-readable JSON output for check and update operations
- [x] Document and preserve CI exit codes and warning handling
- [x] Include diagnostics, verification, compatibility, and rollback results
- [x] Add deterministic output tests for CI result structures

## v0.2.10: Discovery exclusions and cached update plans

- [x] Persist fresh check plans and reuse them safely during `update`
- [x] Refresh stale or incompatible check plans automatically
- [x] Support `excluded_directories` for pruning directories during discovery and indexing
- [x] Add commented `excluded_directories` examples to generated configuration

## v0.2.11: Docker manifests

- [x] Add Dockerfile support for image references and tags
- [x] Add Docker Compose support for image references in services
- [x] Preserve YAML formatting, comments, anchors, and unrelated configuration
- [x] Add Docker Hub and GHCR registry clients for image tag lookup
- [x] Add pinned image digest handling
- [x] Add source-preserving Dockerfile and Compose update tests
- [x] Add configurable ecosystem exclusions for discovery and indexing
- [x] Add commented Docker exclusion examples to `init` and `init --force`

## v0.2.12: Compatibility recommendations

- [x] Add structured compatibility recommendations
- [x] Explain compatibility conflicts with required ranges and proposed versions
- [x] Generate safe package-manager commands for missing npm peers
- [x] Mark ambiguous compatibility conflicts for manual review
- [x] Return recommendations in CLI and structured MCP/CI results
- [x] Add a recommendation preview without file or lockfile changes

## v0.2.13: Explicit compatibility fixes

- [x] Add `depagent fix compatibility` with preview and `--apply` modes
- [x] Add the MCP `fix_compatibility` tool
- [x] Require explicit confirmation before applying compatibility fixes
- [x] Apply only safe missing-peer fixes through the detected package manager
- [x] Use snapshots and rollback for applied fixes
- [x] Keep ordinary `check` and `update` free of compatibility-fix mutations

## v0.2.14: CLI progress and output readability

- [x] Add live text-mode progress reporting to CLI `check`
- [x] Show the discovered package-file count and paths after the progress bar
- [x] Add a separate dependency lookup progress stage after discovery
- [x] Reuse fresh `check.json` results in `update` without rescanning
- [x] Add `update --force` and verbose cache/update progress output
- [x] Report lockfile synchronization separately before native package-manager
      commands
- [x] Emphasize `check` and `update` headings, actionable commands, and
      diagnostic log paths while keeping JSON and non-interactive output unchanged

## v0.2.15: Dependency installation

- [x] Run native package managers after updating manifests, once per changed
      workspace and sequentially across scopes
- [x] Install npm, pnpm, Yarn, Poetry, and uv dependencies; fetch Cargo
      dependencies and synchronize Go module metadata
- [x] Add `--no-install` and retain `--no-sync` as an alias for manifest-only
      updates; expose the same behavior through MCP `syncLockfile: false`
- [x] Show a separate installation progress stage and reuse fresh check plans
- [x] Synchronize shared workspaces after all their manifest changes
- [x] Preserve per-update installation for major updates verified with
      `--test-cmd` and document rollback limitations
- [x] Report package-manager failures and timeouts as warnings
- [x] Add workspace installation and manifest-only update tests
