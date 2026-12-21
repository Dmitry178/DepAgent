# CLI Specification

## Commands

### `depagent`

Shows the DepAgent version and available commands.

### `depagent init`

Creates `.depagent/config.toml` and `.depagent/.gitignore`, then performs the
initial manifest discovery and creates `.depagent/index.json`. The generated
ignore file excludes local state while allowing itself and `config.toml` to be
committed. Existing ignore files are not overwritten, including with `--force`.

### `depagent index`

Re-scans the repository and refreshes `.depagent/index.json`. Run this after
adding or removing dependency manifests.

### `depagent check [path]`

Checks supported manifests without changing files. The CLI reads manifest paths
from `.depagent/index.json`; run `depagent init` first.

Options:

- `--json`: emit machine-readable JSON
- `--all`: include manifests without available updates
- `--depth <number>`: maximum discovery depth; default `5`
- `--ignore <glob>`: add an ignored path pattern; repeatable
- `--no-cache`: ignore the manifest discovery cache and refresh it
- `--force`: force a fresh dependency check before updating
- `--no-index`: skip refreshing the project dependency index

`check --all` includes indexed manifests without available updates.

Discovery always skips node_modules, .git, .venv, venv, env, **pycache**, target, vendor, dist, build, .next, .turbo, and .cache. The root .gitignore is also applied.

### `depagent update [packages...]`

Updates minor dependencies by default.

Options:

- `--major`: allow major updates
- `--major-strategy <next|latest>`: choose the next major line or the latest version when multiple major versions are available
- `--strategy <current-major|next|latest|target-major>`: select the update target
- `--target-major <number>`: major line used with `--strategy target-major`
- `--rule <json>`: repeatable manifest/package-scoped update rule
- `--path <dir>`: limit manifests to a directory
- `--manifest <file>`: limit the operation to a manifest
- `--dry-run`: show planned changes without writing
- `--no-install`: update manifests only; skip package managers and leave lockfiles untouched
- `--no-sync`: compatibility alias for `--no-install`
- `--no-index`: skip refreshing the project dependency index
- `--test-cmd <command>`: explicitly run a verification command after each major update
- `--rollback`: explicitly restore the pre-update snapshot when verification fails
- `--depth <number>`: maximum discovery depth; default `5`
- `--ignore <glob>`: add an ignored path pattern; repeatable
- `--no-cache`: ignore the manifest discovery cache and refresh it

Package arguments restrict the update to named packages. The path option restricts discovery to a service directory and the manifest option restricts the operation to one manifest. Without `--major`, major updates are reported but not changed.

`update` reuses a fresh `.depagent/check.json` when its options and manifest
contents still match and reports that scanning was skipped. If the cache is
missing or stale, it runs the same scan, progress display, and package-file
report as `check` before applying changes. `--force` always selects the fresh
check path.

After all manifest changes, package managers run sequentially once per changed
workspace, with a separate installation progress bar. They may execute package
scripts; failures are warnings. `--dry-run` never installs. A major update with
`--test-cmd` normally installs before each verification. With `--no-install` or
`--no-sync`, tests run against the existing environment and may not test the
updated dependencies; rollback restores snapshots, not installed environments.

During mutation, human-readable output reports lockfile synchronization
separately because native package-manager commands may take additional time.

`current-major` updates to the latest available version in the installed major
line. `target-major` selects the latest version in the explicitly requested
major line. These options make it possible to update separate manifests in
separate commands with different policies. For one mixed operation, repeat
`--rule` with JSON objects:

```bash
depagent update --major \
  --rule '{"manifestPath":"apps/android/package.json","packages":["typescript"],"strategy":"current-major"}' \
  --rule '{"manifestPath":"apps/web/package.json","packages":["typescript"],"strategy":"target-major","targetMajor":6}'
```

### `depagent fix compatibility`

Previews compatibility recommendations without changing files:

```bash
depagent fix compatibility
```

Use `--apply` only after reviewing the preview to apply safe missing-peer
recommendations through the detected package manager. Use `--dry-run` to make
the preview explicit. Ambiguous conflicts are reported for manual review.

### `depagent mcp`

Starts the MCP server over stdio. Protocol messages are read from stdin and written to stdout. Logs must not corrupt stdout.

## Output

Human output lists manifests with available updates, grouped by relative
manifest path. The `check` command supports `--all` when a complete manifest
inventory is needed:

```text
Dependency manifests:
- apps/web/package.json
  - typescript: 6.0.3 -> 7.0.2 [major]
- services/api/go.mod
  - golang.org/x/crypto: v0.38.0 -> v0.39.4 [major, stepped]
- apps/desktop/Cargo.toml
  - no updates found
```

Text-mode `check` first shows manifest discovery progress and the discovered
package files, then shows a separate progress bar while dependency lookups are
performed. A fresh `update` reports cache reuse; a fresh check for `update`
shows the same discovery and dependency progress before applying changes.

JSON output contains equivalent structured groups, the number of discovered manifests, and warnings. Registry warnings include the ecosystem, package, request URL, HTTP status when available, and the underlying network or response error.

Minor output uses the form `package-name: current-range -> latest-version`. Pinned items include the text `[pinned - skipped]`.

## Exit codes

- `0`: completed successfully
- `1`: invalid arguments or an operation-level failure
- `2`: no supported manifests found
- `3`: updates are available during `check`

Lockfile failures do not change a successful update into an uncaught exception; they are reported as warnings. The final exit policy for a warning-only update is `0`.

## Safety

Pinned requirements are skipped. `--major` is mandatory for major updates. `--dry-run` must not write manifests or lockfiles.
With `--test-cmd`, major updates are applied one at a time. Snapshots are stored
under `.depagent/snapshots/<date-time>/`; `--rollback` is required before files
are restored after a failed verification. Successful snapshots are removed.
Warnings and errors are written to `.depagent/logs/<date-time>-<command>.log`.
The human-readable output shows only the warning count and path to the
diagnostics log. If the log cannot be written, warnings are shown in the
terminal instead so their details are not lost. JSON output retains detailed
diagnostics.
