# DepAgent architecture

DepAgent is a local Node.js CLI and MCP server for checking and updating
dependency versions. It is not a web application: there is no frontend,
backend service, database, or hosted runtime.

The program runs in the user's process and works directly with a selected
project directory. It reads manifest files, asks public package registries for
versions, optionally changes manifest files, and can run a native package
manager to refresh a lockfile.

## Supported ecosystems

| Manifest         | Ecosystem | Registry             |
| ---------------- | --------- | -------------------- |
| `package.json`   | npm       | `registry.npmjs.org` |
| `pyproject.toml` | Python    | `pypi.org`           |
| `go.mod`         | Go        | `proxy.golang.org`   |
| `Cargo.toml`     | Rust      | `crates.io`          |

## Runtime structure

```text
CLI (`depagent init|index|check|update`) ─┐
                                          ├─> DepAgent (`src/engine.ts`)
MCP server (`depagent mcp`) ──────────────┘            │
                                                       ├─ load .depagent/config.toml
                                                       ├─ load or refresh index.json
                                                       ├─ parse dependencies
                                                       ├─ query registries
                                                       ├─ classify and plan updates
                                                       ├─ write changed manifests
                                                       └─ optionally sync lockfiles
```

Both interfaces call the same `DepAgent` class. The interface layer only
parses input and formats the result:

- `src/index.ts` is the executable entry point and starts the CLI.
- `src/cli.ts` defines `init`, `index`, `check`, `update`, and `mcp` commands
  using Commander.
- `src/mcp.ts` starts an MCP server over stdio and exposes four tools:
  `index_dependencies`, `check_dependencies`, `update_minor_dependencies`, and
  `update_major_dependencies`.
- `src/engine.ts` coordinates the complete operation and returns an
  `OperationResult`.

## Main operation flow

1. Resolve the project path. If none is supplied, use the current directory.
2. Load `.depagent/config.toml` and the project-local
   `.depagent/index.json`.
3. For `init`, `index`, or an explicit MCP refresh, discover supported
   manifests and update `index.json`. Otherwise use the saved manifest paths.
4. Select an adapter based on the manifest filename.
5. Read and parse dependencies from that manifest.
6. Query the corresponding registry for available versions. Requests for
   dependencies in one manifest are made concurrently and cached during the
   operation.
7. Select and apply global or manifest/package-scoped update strategies.
8. Classify available updates as `minor`, `major`, or `pinned`.
9. Build a manifest-scoped report and a list of targeted replacements.
10. For `check` or `update --dry-run`, return the report without writing.
11. For a real update, replace only dependency version text. If enabled,
    synchronize the relevant lockfile after the manifest has been written.

```text
init   -> discover -> write config and index
index  -> discover -> refresh index
check  -> load index -> parse -> registry lookup -> report

update -> load index -> parse -> registry lookup -> plan
                                      ├─ dry-run: report
                                      └─ write manifest
                                           └─ optional lockfile command
```

The engine processes manifests independently. A result contains relative
manifest paths, so dependencies from different projects in a monorepository
do not get mixed together. Reports and changes are deterministic because
discovered paths are sorted.

## Source modules

### Engine and domain

- `src/engine.ts` – `DepAgent.check()` and `DepAgent.update()`;
  coordinates discovery, parsing, registry requests, planning, writes, and
  lockfile synchronization.
- `src/types.ts` – shared types such as `DependencyRecord`,
  `ManifestReport`, and `OperationResult`.
- `src/planning.ts` – turns registry results into a report and planned
  replacements.
- `src/semver.ts` – extracts versions, identifies pinned/range constraints,
  classifies updates, preserves version prefixes, and selects update
  strategies.

### Manifest discovery and configuration

- `src/discovery.ts` – recursive filesystem discovery of the four supported
  manifest names. It respects `.gitignore`, custom ignore patterns, a maximum
  depth, and a list of common generated/vendor directories.
- `src/manifest-cache.ts` – loads `.depagent/config.toml`, resolves workspace
  information, and stores discovery metadata in the operating-system cache
  directory.
- `src/project-index.ts` – manages the project-local `.depagent/index.json`
  manifest index used by CLI and MCP operations.

The repository configuration is stored in `.depagent/config.toml`:

`excluded_packages` lists exact manifest dependency names to omit from check
and update candidates across ecosystems. npm aliases match their manifest key,
not the registry target. MCP `excludedPackages` adds one-off exclusions to the
repository configuration; both interfaces use the same engine and cache key.

```toml
max_depth = 5
ignore_patterns = ["examples/**"]

[[rules]]
manifest_path = "apps/web/package.json"
packages = ["typescript"]
strategy = "current-major"
```

CLI/MCP options override configuration values. Manifest paths must be relative,
stay inside the project, and use a supported manifest name.

The project index is authoritative for normal CLI and MCP operations. The
`index_dependencies` MCP tool and `depagent index` refresh it after manifests
are added or removed. The operating-system discovery cache remains an
optimization for those refresh operations. It has a ten-minute TTL and is
invalidated when relevant scan options, Git state, manifest existence, or
workspace-root timestamps change. `--no-cache` and `refreshCache: true` force a
fresh discovery. Cache read/write failures do not prevent a fresh discovery.

### Ecosystem adapters

`src/adapters.ts` contains one adapter for each supported manifest:

- `PackageJsonAdapter` reads `dependencies`, `devDependencies`,
  `peerDependencies`, and `optionalDependencies`.
- `TomlAdapter("pypi")` reads Poetry dependencies and PEP 621
  `project` requirements from `pyproject.toml`.
- `GoModAdapter` reads versioned `require` entries from `go.mod`.
- `TomlAdapter("crates")` reads Cargo `dependencies` and
  `workspace.dependencies`.

Each adapter implements the same small contract:

```text
canHandle(path) -> boolean
parse(source, path) -> DependencyRecord[]
replace(source, dependency, version) -> updated source
```

Adapters do not serialize complete manifest documents on update. They replace
the matching version text, which preserves surrounding formatting, comments,
and unrelated content as far as the format-specific replacement allows.

### Registry access

`src/registries.ts` contains `RegistryService`. It:

- maps each ecosystem to its public registry endpoint;
- normalizes package names for cache keys;
- caches duplicate latest/version requests in one service instance;
- limits concurrent registry requests to avoid overwhelming a registry or the
  local network;
- applies a ten-second abortable timeout;
- handles network errors, HTTP errors, rate limits, and malformed responses.

Registry failures become warnings in the operation result, so other
dependencies can still be processed.

### Lockfiles

`src/lockfiles.ts` resolves one synchronization scope and runs a native command
with `child_process.spawn`:

| Situation               | Command                           |
| ----------------------- | --------------------------------- |
| npm project             | `npm install`                     |
| pnpm project/workspace  | `pnpm install`                    |
| Yarn project            | `yarn install`                    |
| Poetry `pyproject.toml` | `poetry install`                  |
| Other Python project    | `uv sync`                         |
| Go module               | `go mod tidy`                     |
| Cargo project/workspace | `cargo fetch`                     |

JavaScript and Cargo workspaces are detected by their workspace declarations.
After all manifest changes, the engine runs these commands sequentially once
per resolved scope. The major verification mode runs them before each test.
`--no-install` (or MCP `syncLockfile: false`) skips commands and lockfile
changes. A missing executable, timeout, or non-zero exit is a warning; it does
not undo a manifest change. Installation can execute package scripts. Docker
images are not pulled or rebuilt.

## Update safety rules

- Pinned dependencies are reported but never changed automatically.
- The normal update operation changes only dependencies within the current
  major line.
- Major updates require `--major` in the CLI or the dedicated MCP tool.
- `current-major`, `next`, `latest`, and `target-major` can be selected
  globally or per manifest/package.
- `current-major` never crosses the installed major line.
- Manifest/package rules allow different targets in one monorepository
  operation.
- The MCP major-update tool first returns a preview and requires
  `confirmMajor: true` before changing files.
- If an update spans more than one major line, the caller must choose
  `majorStrategy: "next"` or `"latest"`. `"next"` selects the highest
  available version in the next major line; `"latest"` jumps directly.
- For Go, changes between different `0.x` minor lines are treated as
  major-risk updates.
- `check` never writes manifests or lockfiles. `update --dry-run` also does
  not write.

## Data and error handling

There is no application database. The main data sources are:

- manifest and lockfile files in the target project;
- in-memory registry request caches;
- project-local configuration and manifest index under `.depagent/`;
- a discovery cache outside the project, normally under the OS cache
  directory (`DEPAGENT_CACHE_DIR` can override it).

The central result shape is:

```text
OperationResult
├─ projectPath
├─ discoveredManifests
├─ manifests[]
│  ├─ path
│  ├─ ecosystem
│  ├─ minor[]
│  ├─ major[]
│  └─ pinned[]
├─ changes[]
└─ warnings[]
```

Warnings are used for registry failures, parse failures, invalid or missing
configured manifests, and lockfile failures. They are returned to MCP clients
and printed separately by the CLI.

MCP uses stdio, so protocol output is kept on stdout and diagnostics are sent
through the normal process error channel. The program has no authentication or
remote authorization layer; access is controlled by the local MCP client and
the operating system.

## Build, test, and distribution

The project is a strict TypeScript ESM package targeting Node.js 22.12.0 or newer.
The package exposes `dist/index.js` as the `depagent` executable. It can be
run from a checkout, installed with npm, or invoked with `npx depagent`.

The repository uses:

- Commander for CLI parsing;
- the MCP SDK and Zod for the MCP server and input schemas;
- `semver` for version logic;
- Vitest for tests and Biome for linting/formatting.

The GitHub Actions workflows run:

```text
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm pack --dry-run
```

Tagged releases additionally publish the built package to npm. Runtime
dependency checks and updates always happen locally in the user's target
repository.
