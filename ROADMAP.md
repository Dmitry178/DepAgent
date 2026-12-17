# DepAgent Roadmap

This roadmap summarizes product outcomes, not release dates or implementation
tasks. Detailed implementation status is maintained in
[docs/implementation.md](docs/implementation.md); release history is in
[CHANGELOG.md](CHANGELOG.md).

## 1. Discover dependencies reliably

**Status: Complete**

Discover and index supported manifests across projects and monorepositories,
with configurable exclusions and reusable discovery results.

## 2. Plan and apply safe updates

**Status: Complete**

Classify updates, preserve pinned dependencies and manifest formatting, and
apply scoped updates with best-effort package-manager synchronization.

## 3. Make major upgrades manageable

**Status: Complete**

Offer explicit major-version strategies, migration information, compatibility
analysis, and optional verification and rollback.

## 4. Support automation and AI agents

**Status: Complete**

Provide CLI and MCP interfaces backed by shared application services, with
structured results suitable for automation and CI.

## 5. Improve supply-chain and ecosystem coverage

**Status: Complete**

Support release cooldowns and Docker image checks, with explicit opt-in for
Docker updates and compatibility recommendations for npm dependencies.

## 6. Make operations understandable

**Status: Complete**

Provide actionable CLI guidance, visible warnings and diagnostics, and clear
feedback about dependency updates and package-manager commands.

## Future direction

No additional product milestones have been committed yet. New directions should
be added here as outcome-focused milestones; their specifications and
implementation tasks belong in the relevant documentation.
