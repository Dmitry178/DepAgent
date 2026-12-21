# DepAgent

[![release](https://img.shields.io/github/v/release/Dmitry178/DepAgent?display_name=tag)](https://github.com/Dmitry178/DepAgent/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/Dmitry178/DepAgent/ci.yml?label=CI)](https://github.com/Dmitry178/DepAgent/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/MCP-compatible-8A2BE2?logo=anthropic&logoColor=white)](https://modelcontextprotocol.io)
[![license](https://img.shields.io/github/license/Dmitry178/DepAgent?label=license)](./LICENSE)

DepAgent checks and updates dependencies across polyglot repositories through
a CLI or an MCP server. It runs locally, groups results by manifest, and
requires no hosted service, web interface, or database.

- Discover manifests in projects and monorepositories.
- Review updates before applying them; pinned dependencies are never changed.
- Keep updates within the current major version by default, or explicitly opt
  into major updates and verification.
- Use the same dependency operations from the terminal or an MCP client.

## Supported ecosystems

| Manifest | Ecosystem | Registry |
| --- | --- | --- |
| `package.json` | npm | npm Registry |
| `pyproject.toml` | Python | PyPI |
| `go.mod` | Go | Go module proxy |
| `Cargo.toml` | Rust | crates.io |
| `Dockerfile`, `compose.yaml` | Docker | Docker Hub / GHCR |

JavaScript projects can use npm, Yarn, or pnpm lockfiles. DepAgent also
understands npm, pnpm, and Cargo workspaces. Docker updates are reported by
default but require explicit opt-in to apply.

## Quick start

You need Node.js 22.12.0 or newer and network access to the relevant
registries. Install DepAgent globally:

```bash
npm install --global depagent
```

Then run these commands from your project directory:

```bash
depagent init    # Create project-local configuration and index manifests
depagent check   # Find available updates without changing dependencies
depagent update  # Apply eligible non-pinned updates within the current major version
```

The npm global executable directory must be on your `PATH`.

Alternatively, install DepAgent in your project as a development dependency:

```bash
npm install --save-dev depagent
```

Run the project-local installation with `npx`:

```bash
npx depagent init
npx depagent check
npx depagent update --dry-run  # Preview changes without applying them
npx depagent update
```

You can also use `npx depagent` without adding DepAgent to your project.
The remaining examples use `depagent`; prefix them with `npx` when using a
project-local installation or running without installing it.

By default, an update also runs the relevant native package managers to
synchronize dependencies and lockfiles. These commands can execute lifecycle
scripts. Use `depagent update --no-install` to change manifests only.
Package managers are not needed for checks.

## CLI

For the full list of commands and options, see the
[CLI specification](docs/cli-spec.md).

Run `depagent` without arguments for available commands, or use
`depagent <command> --help` for options.

### Check and update

For npm aliases such as `"compiler": "npm:typescript@^6.0.3"`, DepAgent
checks the underlying registry package and preserves the alias when updating.
Aliases with exact versions are pinned; unsupported alias ranges are skipped.

```bash
depagent check ./my-project
depagent check --all
depagent check --format json

depagent update typescript zod
depagent update --path services/api
depagent update --manifest apps/web/package.json
depagent update --no-install
depagent update --include-docker
```

`check` reports regular updates, major updates, and pinned dependencies.
`--all` also includes manifests without updates. Package names, `--path`, and
`--manifest` narrow an update; `--include-docker` allows Docker image updates
to be applied. Docker images are not pulled or rebuilt.
When updates are found, text-mode `check` shows example update commands to run
from the checked project directory. JSON output does not include these hints.

To select a version line or allow major updates:

```bash
depagent update --strategy current-major typescript
depagent update --major --strategy target-major --target-major 6 typescript
depagent update --major --major-strategy next
depagent update --major next
depagent update --major latest typescript
```

When an update spans multiple major versions, select `next` for the next
available major line or `latest` to update directly to the latest version.
The optional shorthand immediately after `--major` treats `next` and `latest`
as strategies; put a package with either name before `--major` to select it.
For Go modules, moving between different `0.x` minor lines is treated as a
major-risk update.

For major updates, an explicit verification command can run after each
individual major update:

```bash
depagent update --major --major-strategy next \
  --test-cmd "npm test" --rollback
```

The sequence stops on the first failed verification. `--rollback` opts into
restoring a project-local snapshot; without it, files are not restored.
Snapshots are stored under `.depagent/snapshots/`, retained on failure, and
removed on success. Rollback restores snapshot files, not installed
environments. With `--no-install`, verification uses the existing
environment and may not test the updated dependencies.

Installation and lockfile synchronization are best effort: failures are
reported as warnings and do not undo manifest changes. Text output shows each
package-manager command as it runs, without estimating its progress. Warnings
are displayed in the CLI and recorded in project-local diagnostics when
possible. For Go, `go mod tidy`
updates module metadata and downloads needed modules; for Rust, `cargo fetch`
updates resolution and downloads sources without building the project.
`--no-sync` is an alias for `--no-install`.

When `npm install` reports vulnerabilities, DepAgent records its summary as a
warning and suggests `npm audit` and `npm audit fix`. Review the audit results
and proposed changes before applying fixes. DepAgent does not run an additional
audit; npm settings can disable audit reporting during installation.

### Compatibility

Peer compatibility conflicts are warnings by default. Use
`--compatibility-policy reject` to block conflicting updates. Review
recommendations and optionally apply safe missing-peer fixes:

```bash
depagent fix compatibility
depagent fix compatibility --apply
```

The first command is a preview; ambiguous conflicts require manual review.
Ordinary checks and updates do not apply compatibility fixes automatically.

### Automation and exit codes

Use `--format json` (or its alias `--json`) for machine-readable check and
update results. The versioned result includes the operation status, summary,
manifest-scoped updates, diagnostics, compatibility information, cooldown
exclusions, and verification details when applicable. Skipped Docker updates
are reported in `skippedDockerUpdates`. Diagnostic codes avoid the need to
parse human-readable warnings.

| Exit code | Meaning |
| ---: | --- |
| `0` | Success, including updates completed with warnings |
| `1` | Invalid arguments, configuration failure, or uncaught operation error |
| `2` | No supported manifests found |
| `3` | `check` found available updates |
| `4` | Update verification failed |

Account for exit code `3` when using `check` in CI. Warnings and errors may
also be recorded in `.depagent/logs/`; the result includes `logPath` when a
diagnostic log is written.

## Discovery and configuration

DepAgent searches recursively, applies the root `.gitignore`, skips common
generated and vendor directories, and groups dependencies by relative
manifest path. The default discovery depth is five; `--depth` and repeatable
`--ignore` options adjust discovery for an operation.

`depagent init` creates `.depagent/config.toml` and the manifest index.
`depagent init --force` validates and repairs an existing configuration
without overwriting its values. The generated `.depagent/.gitignore` ignores
local state while allowing `config.toml` and `.gitignore` to be committed.
Existing ignore rules are left unchanged. The configuration is intended for
shared project settings, not secrets.

Persistent project settings can be placed in `.depagent/config.toml`:

```toml
max_depth = 5
ignore_patterns = ["examples/**"]
excluded_directories = ["generated/**"]
excluded_ecosystems = ["docker"]
excluded_packages = ["typescript-deprecation"]
# manifests = ["apps/web/package.json", "services/api/pyproject.toml"]
compatibility_policy = "warn"
migration_info = "none"
cooldown_days = 7

[[rules]]
manifest_path = "**/package.json"
packages = ["typescript"]
strategy = "target-major"
target_major = 6
```

This example excludes Docker from discovery; omit `excluded_ecosystems` to
include it. Rules can target a manifest or packages within it; use separate
rules for different strategies or major lines. Manifest paths must stay inside
the project. Excluded directories and ecosystems are omitted from both
discovery and indexing. Cooldown excludes recently published major, minor, and
patch releases from selection and reports the exclusions.

### Exclude a dependency from checks and updates

To keep the npm alias `"typescript-deprecation": "npm:typescript@^6.0.3"`
out of DepAgent checks and updates, add this top-level setting to the existing
`.depagent/config.toml` (create the file if needed):

```toml
excluded_packages = ["typescript-deprecation"]
```

Use the **dependency name written in the manifest**, not the registry target
(`typescript` in this example). Names are exact and case-sensitive, not glob
patterns. The exclusion applies to every matching name in every discovered
manifest and ecosystem, including explicitly selected packages, CLI and MCP
checks, minor and major updates, and major previews. Excluded dependencies are
not looked up as update candidates or listed as updates, even with `includeAll`.
Other packages may still mention an excluded dependency in peer compatibility
diagnostics. This setting does not edit the manifest or prevent the package
manager from resolving or changing a version allowed by its range; use an exact
manifest version and an appropriate lockfile if actual version pinning is needed.
Existing `rules` select update strategies; they are not exclusions.

For a single MCP operation, `excludedPackages: ["typescript-deprecation"]`
adds to (and does not override) the persistent exclusions.

**Alternative: allow minor and patch updates.** If the intent is to keep
updating the alias without moving to the next major version, do not exclude it.
Instead, use this persistent rule:

```toml
[[rules]]
manifest_path = "package.json"
packages = ["typescript-deprecation"]
strategy = "current-major"
```

For example, this permits updates from 6.0.3 to 6.1.0 but not to 7.1.2.
`current-major` follows the version currently in the manifest; it does not
permanently select major 6 or pin the npm version. Exclusions take precedence
over rules. Agents should clarify ambiguous requests to "exclude" or "pin" a
package: ask whether to omit it from DepAgent, allow only minor/patch updates,
or pin an exact version in the package manager. After excluding a package,
explain that it is excluded from DepAgent and mention the rule alternative.

One-off and safety-sensitive choices such as `--major`, `--dry-run`,
`--test-cmd`, and `--rollback` remain command or MCP parameters. Migration
source lookup is disabled by default; select `links` or `content` when
migration details are needed.

### Local state and caching

- `.depagent/index.json` stores the manifest index. `depagent index` refreshes
  it explicitly; `check` refreshes it automatically. `update` normally reuses
  the index. Use `--no-index` to skip refreshing it.
- `.depagent/check.json` stores a check plan for up to 10 minutes. `update`
  reuses it only when options and manifest contents still match; otherwise it
  performs a fresh check. `--force` or `--no-cache` requests a fresh check.
- `.depagent/logs/` contains detailed diagnostics, and
  `.depagent/snapshots/` contains verification snapshots.

Checks and dry runs do not change manifests or lockfiles, but can write local
index, cache, or diagnostic files under `.depagent/`.

## MCP

For the full list of MCP tools and parameters, see the
[MCP specification](docs/mcp-spec.md).

Start the server over stdio with `depagent mcp`, or configure an MCP client
to run it through npm:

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

The server provides tools for indexing, checking, updating minor and major
dependencies, and reviewing compatibility fixes. Major updates require
`confirmMajor: true`; Docker changes require `includeDocker: true`. Agents
should request confirmation before retrying skipped Docker updates.

Set `syncLockfile: false` to skip installation, `cooldownDays` to exclude
recent releases, or `migrationInfo` to `links` or `content` to request
migration sources. The major-update tool accepts `testCommand` and `rollback`
for opt-in verification and restoration. Check and update tools return the
same versioned structured result model as the CLI.

For a local checkout, build the project and configure the client to run
`node /absolute/path/to/depagent/dist/index.js mcp`.

## Development

```bash
npm ci
make check
```

`make check` runs type checking, lint, tests, a build, an npm package dry run,
and a dependency security audit including low-severity findings. It stops on
the first failure. The audit requires access to the configured npm registry.
The build replaces the generated `dist` directory; no package is published.
CI additionally runs checks against multiple Node.js versions.

The build produces `dist/index.js`. Run `npm link` to use the checkout as a
global `depagent` command.

### Releasing

Run `make check` before releasing. Set the same stable version in `package.json`
and `package-lock.json`, update the changelog, and commit on `main`. Then run
`make release` to create an
annotated version tag and push `main`, followed by the tag in a separate push,
to the `github` remote. Override the remote with `make release REMOTE=other`.
An existing tag is reused only if it points to the current commit. If the tag
push fails, `main` may already have been pushed; retry the command.

The tag starts `.github/workflows/publish.yml`, which runs checks, builds the
npm tarball, and independently creates a GitHub Release and publishes to npm.
Configure npm trusted publishing for this repository and `publish.yml`, and
allow GitHub Actions to create releases. If publishing fails, inspect and rerun
the failed job; a GitHub Release may already exist, and published npm versions
cannot be republished.

If a tag push did not start the workflow, after this workflow is on `main`
dispatch it manually from GitHub Actions with the existing tag as the `tag`
input, or run `gh workflow run publish.yml --ref main -f tag=v1.2.3`.
The workflow builds the tagged source without moving the tag. Manual recovery
disables npm provenance because the workflow itself runs from `main`, not from
the tagged commit; normal tag-triggered releases retain provenance.

## Documentation

- [Documentation index](docs/README.md)
- [CLI specification](docs/cli-spec.md)
- [MCP specification](docs/mcp-spec.md)
- [Architecture](ARCHITECTURE.md)
- [Adding ecosystems](docs/adding-ecosystems.md)
- [Product requirements](PRD.md)
- [Roadmap](ROADMAP.md)

## License

[MIT](LICENSE)
