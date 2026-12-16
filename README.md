# DepAgent

[![CI](https://img.shields.io/github/actions/workflow/status/Dmitry178/DepAgent/ci.yml?label=CI)](https://github.com/Dmitry178/DepAgent/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/MCP-compatible-8A2BE2?logo=anthropic&logoColor=white)](https://modelcontextprotocol.io)
[![license](https://img.shields.io/github/license/Dmitry178/DepAgent?label=license)](./LICENSE.md)

DepAgent is a local CLI and MCP server for checking and updating
dependencies in polyglot repositories. It runs on the user's machine: there
is no hosted service, web interface, or database.

## Installation

Run DepAgent directly from npm without a global installation:

```bash
npx depagent --version
```

`npx` downloads the published package when needed and runs the command; it
does not install a permanent global `depagent` command. To install that command
globally instead, run:

```bash
npm install --global depagent
depagent --version
```

After a global installation, use `depagent init`, `depagent check`, and
`depagent update` directly, without `npx`. The npm global executable directory
must be on your `PATH`. If it is not, either add it to `PATH` or use the
`npx depagent ...` commands below without a global installation.

Supported manifests:

| Manifest         | Ecosystem | Registry        |
| ---------------- | --------- | --------------- |
| `package.json`   | npm       | npm Registry    |
| `pyproject.toml` | Python    | PyPI            |
| `go.mod`         | Go        | Go module proxy |
| `Cargo.toml`     | Rust      | crates.io       |
| `Dockerfile`     | Docker    | Docker Hub/GHCR |
| `compose.yaml`   | Docker    | Docker Hub/GHCR |

## Requirements

- Node.js 22.12.0 or newer
- Network access to the relevant registry for checks and updates
- The native package manager is optional for checks, but required to install
  dependencies after an update

After changing manifests, DepAgent runs the relevant package managers once per
workspace. Installations can run package lifecycle scripts and take time.
Use `--no-install` to change manifests only, leaving lockfiles and installed
dependencies untouched. `--no-sync` remains an alias. Failed installations are
reported as warnings and do not revert manifest changes. For Go, `go mod tidy`
updates module metadata and downloads needed modules; for Rust, `cargo fetch`
updates resolution and downloads sources without building the project. Docker
images are not pulled or rebuilt.

## Quick start

In your project directory, initialize DepAgent once, then check or update
dependencies:

```bash
npx depagent init
npx depagent check
npx depagent update
```

If DepAgent is installed globally and available on `PATH`, omit `npx` from
these examples.

The commands use the current directory by default. A path can be supplied:

```bash
npx depagent init --path ./my-project
npx depagent check ./my-project
npx depagent check ./my-project --format json
npx depagent update --path services/api
```

`check` only reads files. `update` changes non-pinned dependencies within
their current major version and runs the relevant package managers when possible.

After a global installation, the CLI command is `depagent`:

```bash
depagent check
```

Preview changes without writing:

```bash
npx depagent update --dry-run
```

Update selected packages or one manifest:

```bash
npx depagent update typescript zod
npx depagent update --manifest apps/web/package.json
npx depagent update --strategy current-major typescript
npx depagent update --major --strategy target-major --target-major 6 typescript
```

### Verify major updates and rollback

Major updates can be applied one at a time with an explicit verification
command:

```bash
depagent update --major \
  --major-strategy next \
  --test-cmd "npm test" \
  --rollback
```

After each individual major update, DepAgent runs the test command from the
project root. The sequence stops at the first failed verification.

`--test-cmd` explicitly opts in to running a local command. `--rollback`
explicitly opts in to restoring files when verification fails. Snapshots are
stored in `.depagent/snapshots/<date-time>/` and preserve manifest and
lockfile paths, including same-named files in monorepositories. Failed
snapshots are retained for diagnosis; successful snapshots are removed.

## CLI

Running `depagent` without arguments shows the version and available
commands.

Initialize the project before using the CLI check/update workflow:

```bash
depagent init
```

Use `--force` to repair an existing configuration without overwriting its
values. It validates the TOML and appends the current commented examples only
when they are missing:

```bash
depagent init --force
```

`init` performs the initial dependency manifest search. `check` refreshes the
saved index before running. `update` uses the saved index and the local
`check.json` plan; use `--force` or `--no-cache` when a fresh scan and index
refresh are required.

Project settings are stored in `.depagent/config.toml`. The generated
`.depagent/.gitignore` ignores the entire directory by default.

### Check for updates

```text
depagent check [path]
```

Useful options:

```text
--format <text|json>   Select human-readable or machine-readable output
--json                 Compatibility alias for --format json
--all                  Include manifests without available updates
--depth <number>       Maximum discovery depth (default: 5)
--ignore <glob>        Ignore a path; can be repeated
--no-cache             Refresh manifest discovery
--no-index             Skip refreshing the dependency index
--cooldown <days>      Exclude versions published within this many days
```

`check` refreshes `.depagent/index.json` before reading manifest paths. Use
`--no-index` to skip this refresh and discover manifests directly. Use
`check --all` to include indexed manifests without available updates.
The exit code is `3` when updates are available, `2` when no supported
manifests are found, and `0` when the check completes without updates.
The check plan is also saved to `.depagent/check.json` for up to 10 minutes.
`update` reuses it when the operation options and manifest contents still
match; otherwise it runs a fresh check automatically.

In human-readable terminal output, `check` shows discovery progress, then the
number and paths of the package files it found, followed by a separate
dependency-check progress bar while registry lookups are running. Text-mode
`check` and `update` emphasize report headings, actionable package-manager or
DepAgent commands, and diagnostic log paths. These terminal styles are
disabled for JSON and non-interactive output.

### CI-friendly output

Use JSON output when DepAgent is called from a CI job or another script:

```bash
depagent check --format json > depagent-result.json
depagent update --format json
```

The `--json` option is retained as an alias. The JSON result has a stable
`schemaVersion` and includes:

- `status`, `command`, `projectPath`, and the selected `exitCode`;
- a summary of manifests, dependencies, updates, major updates, warnings, and
  errors;
- updates with their manifest, ecosystem, current and target versions,
  category, strategy, and migration hints;
- diagnostics and compatibility issues;
- structured compatibility recommendations and suggested package-manager
  commands;
- `skippedDockerUpdates` when `update` found Docker changes but did not apply
  them because `--include-docker`/`includeDocker` was not set;
- cooldown exclusions;
- verification and rollback details;
- the diagnostics `logPath`, when one was written.

Warnings use stable diagnostic codes and do not require parsing human-readable
messages. The current exit codes are:

| Code | Meaning                                                                   |
| ---: | ------------------------------------------------------------------------- |
|  `0` | Operation completed successfully; update warnings do not change this code |
|  `1` | Invalid arguments, configuration failure, or an uncaught operation error  |
|  `2` | No supported manifests were found                                         |
|  `3` | `check` found available updates                                           |
|  `4` | Update verification failed                                                |

MCP check and update tools return the same versioned structured result model.

### Example result

In a monorepository, results are grouped by the relative path of each
manifest. Regular updates, major updates, and pinned dependencies are shown
separately in the same report:

```text
Dependency manifests:
- apps/mobile/package.json
  - react: 18.3.1 -> 18.4.0
  - typescript: 5.6.3 -> 6.0.1 [major]
- services/api/pyproject.toml
  - httpx: 0.27.2 -> 0.28.1
  - pydantic: 2.8.2 -> 2.10.4
- services/worker/go.mod
  - golang.org/x/sync: v0.8.0 -> v0.10.0 [major]
- tools/desktop/Cargo.toml
  - serde: 1.0.210 -> 1.0.215 [pinned - skipped]

Completed with 1 warning(s) or error(s).
Diagnostics were recorded. Details: .depagent/logs/2026-12-05T21-15-30Z-check.log
```

The MCP tools return the same information as structured data. A response is
organized around the operation, summary, diagnostics, and manifest-scoped
updates:

```json
{
	"schemaVersion": 1,
	"command": "check",
	"status": "updates-available",
	"exitCode": 3,
	"projectPath": "/path/to/project",
	"summary": {
		"manifests": 4,
		"dependencies": 12,
		"updates": 3,
		"majorUpdates": 1,
		"warnings": 0,
		"errors": 0
	},
	"updates": [],
	"diagnostics": [],
	"compatibility": [],
	"cooldownExclusions": []
}
```

### Update dependencies

```text
depagent update [packages...]
```

Useful options:

```text
--format <text|json>           Select human-readable or machine-readable output
--json                         Compatibility alias for --format json
--major                        Allow major updates
--major-strategy <next|latest> Choose a strategy for multi-major updates
--path <dir>                   Limit discovery to a directory
--manifest <file>              Limit the operation to one manifest
--dry-run                      Show changes without writing
--no-install                   Change manifests only; skip installation and lockfiles
--no-sync                      Alias for --no-install
--depth <number>               Maximum discovery depth
--ignore <glob>                Ignore a path; can be repeated
--no-cache                     Refresh manifest discovery
--no-index                     Skip refreshing the dependency index
--force                        Force a fresh dependency check before updating
--strategy <strategy>          current-major, next, latest, or target-major
--target-major <number>        Target major line
--compatibility-policy <mode>  warn or reject peer conflicts
--migration-info <mode>        none, links, or content for major updates
--test-cmd <command>           Run a verification command after each major update
--rollback                     Restore the snapshot after failed verification
--cooldown <days>              Exclude versions published within this many days
--include-docker               Apply Docker image updates; otherwise report them only
```

`update` reuses a fresh `.depagent/check.json` when the check options and
manifest contents still match. In that case it reports that scanning was
skipped. If the cache is missing or stale, `update` runs the same scan,
progress bar, and package-file reporting as `check` before applying changes.
Use `update --force` to force this fresh check even when the cached check is
still valid. During mutation, update reports lockfile synchronization
separately because native package-manager commands can take additional time.

### Compatibility recommendations and fixes

Compatibility conflicts include structured recommendations and, when safe,
commands for the detected package manager:

```bash
depagent fix compatibility
```

The command only shows a preview by default. Apply safe missing-peer fixes with
explicit opt-in:

```bash
depagent fix compatibility --apply
```

Ambiguous conflicts remain marked for manual review. Ordinary `check` and
`update` commands never apply compatibility fixes automatically.

Warnings and errors are written to
`.depagent/logs/<date-time>-<command>.log`. The CLI keeps the normal output
concise and prints the path to the detailed diagnostics.

## Discovery and configuration

DepAgent recursively finds supported manifests, applies the root
`.gitignore`, skips common generated/vendor directories, and groups results by
relative manifest path. It also understands npm, pnpm, and Cargo workspaces.
For JavaScript projects, `package.json` files are supported with npm, Yarn, and
pnpm lockfiles; pnpm projects are detected through `pnpm-lock.yaml` or
`pnpm-workspace.yaml`.

Repository-specific settings are stored in `.depagent/config.toml` after
running `depagent init`:

```toml
# Discovery depth; default: 5
# max_depth = 5

# Additional paths to ignore during discovery
# ignore_patterns = ["examples/**", "vendor/**"]

# Directories to skip entirely during discovery and indexing
# excluded_directories = ["examples", "generated/**"]

# Ecosystems to skip entirely during discovery and indexing
# Docker image updates are enabled by default; opt out for stricter review.
# excluded_ecosystems = ["docker"]

# Restrict discovery to selected manifests
# manifests = ["apps/web/package.json", "services/api/pyproject.toml"]

# Peer dependency conflicts: warn (default) or reject updates
# compatibility_policy = "warn"

# Migration links/content for major updates; default: none
# migration_info = "none"

# Exclude releases published within this many days
# cooldown_days = 7

# Select update strategies for specific manifests or packages
# [[rules]]
# manifest_path = "apps/web/package.json"
# packages = ["typescript", "react"]
# strategy = "current-major"

# [[rules]]
# manifest_path = "package.json"
# packages = ["typescript"]
# strategy = "target-major"
# target_major = 6

# [[rules]]
# manifest_path = "services/api/pyproject.toml"
# strategy = "target-major"
# target_major = 3
```

For example, this rule keeps TypeScript on the 6.x major line in every
`package.json`:

```toml
[[rules]]
manifest_path = "**/package.json"
packages = ["typescript"]
strategy = "target-major"
target_major = 6
```

When packages need different major lines, use separate rules. The `packages`
array groups packages that share the same strategy and target:

```toml
[[rules]]
manifest_path = "**/package.json"
packages = ["typescript"]
strategy = "target-major"
target_major = 6

[[rules]]
manifest_path = "**/package.json"
packages = ["eslint", "prettier"]
strategy = "target-major"
target_major = 8
```

If several packages share the same target major, they can be listed in one
`packages` array instead of repeating the rule.

Command and tool options take precedence over repository configuration.
Cooldown applies to major, minor, and patch releases. Versions published
within the configured number of days are excluded from selection and reported
in the operation result.
Manifest paths must be relative to the project and remain inside it.
`excluded_directories` contains relative directory paths or glob patterns.
Excluded directories are pruned from both filesystem discovery and Git-backed
indexing. `excluded_ecosystems` contains supported ecosystem names, such as
`"docker"`, and excludes their manifests from discovery and indexing.

The configuration file contains only persistent project settings. One-off or
safety-sensitive options such as `--major`, `--dry-run`, `--test-cmd`,
`--rollback`, `--no-sync`, and `--no-cache` remain command-line or MCP
parameters.

The project manifest index is stored in `.depagent/index.json`. `check`
refreshes it automatically; `update` reuses the saved index unless
`--force` or `--no-cache` requests a fresh scan. Pass `--no-index` to either
command to skip the refresh. MCP also supports `refreshIndex: true`.
Dependency check plans are stored locally in `.depagent/check.json` and are
never committed because the generated `.depagent/.gitignore` ignores the
directory. `--no-cache` forces `update` to run a fresh check.

## Safety model

- Pinned versions are reported but never changed automatically.
- Docker manifests are included in `check`.
- `update` reports Docker image updates but skips their mutation by default.
  Use `--include-docker` (or MCP `includeDocker: true`) to apply them.
  MCP agents should ask for confirmation when `skippedDockerUpdates` is non-empty
  and retry only after the user agrees.
- The default update mode never crosses a major version.
- Major updates require `--major` in the CLI.
- The MCP major-update tool requires explicit `confirmMajor: true`.
- Multi-major updates require either `next` (the next available major line) or
  `latest` (directly to the latest version).
- `check` and `--dry-run` do not write manifests or lockfiles.
- Lockfile failures are returned as warnings and do not undo a successful
  manifest update.
- Peer compatibility conflicts are warnings by default; set
  `compatibility_policy = "reject"` to block conflicting mutations.
- Migration source lookup is disabled by default. Use `migration_info = "links"`
  or `"content"` only when migration details are requested.
- Verification commands are never run unless `--test-cmd` or MCP
  `testCommand` is explicitly supplied.
- Files are never restored after verification failure unless `--rollback` or
  MCP `rollback: true` is explicitly supplied.

For Go modules, different `0.x` minor lines are treated as major-risk
updates:

```text
v0.38.0 -> v0.38.5  # regular update
v0.38.0 -> v0.39.4  # major-risk update
```

## MCP

Start the MCP server over stdio:

```bash
depagent mcp
```

The server exposes:

- `check_dependencies` – inspect dependencies without changing files;
- `update_minor_dependencies` – apply non-pinned updates within the current
  major version;
- `update_major_dependencies` – preview and, after confirmation, apply major
  updates.

All MCP tools accept `migrationInfo`: `none` (default), `links`, or `content`.
Migration sources are not fetched unless this is explicitly enabled. Use
`content` only when the user asks for breaking-change or migration details.
All MCP check and update tools also accept `cooldownDays`, which excludes
recent major, minor, and patch releases.

The `update_major_dependencies` tool also accepts `testCommand` and
`rollback`. `testCommand` runs after each major update; `rollback: true`
restores the project-local snapshot if verification fails. Operation warnings
and errors are available through the structured `logPath` result field.

The simplest client configuration is:

```json
{
	"mcpServers": {
		"depagent": {
			"command": "npx",
			"args": ["-y", "depagent", "mcp"]
		}
	}
}
```

For a local checkout, build the project and replace the command with
`node /absolute/path/to/depagent/dist/index.js`, keeping `mcp` as the
argument. Other MCP clients use the same command and argument fields in their
configuration.

## Development

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

### Releasing

Set the same new stable version in `package.json` and `package-lock.json`
(for example, with `npm version 0.2.15 --no-git-tag-version`), update the
changelog, and commit all changes on `main`. Then run:

```sh
make release
```

This creates an annotated `v<version>` tag and atomically pushes `main` and the
tag to the `github` remote. Override it with `make release REMOTE=other` if
needed. A failed push can be retried; an existing tag is reused only when it
points to the current commit. Ordinary pushes to `main` do not create releases.

The tag starts `.github/workflows/publish.yml`, which checks the version, runs
the quality checks, builds an npm tarball, and independently creates a GitHub
Release and publishes the tarball to npm. Configure npm trusted publishing for
the `depagent` package with this GitHub repository and `publish.yml` as the
workflow filename. The repository must permit GitHub Actions to create releases.
If npm publishing fails, the GitHub Release can still exist; inspect and rerun
the failed job after correcting the npm configuration. npm versions cannot be
republished once published.

The compiled executable is written to `dist/index.js`. To use the current
checkout as a global command:

```bash
npm link
depagent --version
```

## Documentation

- [Architecture](ARCHITECTURE.md)
- [CLI specification](docs/cli-spec.md)
- [MCP specification](docs/mcp-spec.md)
- [Adding ecosystems](docs/adding-ecosystems.md)
- [Product requirements](PRD.md)
- [Roadmap](ROADMAP.md)

## License

DepAgent is distributed under the [MIT License](LICENSE.md).
