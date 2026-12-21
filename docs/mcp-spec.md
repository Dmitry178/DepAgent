# MCP Specification

## Transport

DepAgent runs as an MCP server over stdio:

```bash
npx depagent mcp
```

All tool descriptions and schemas must clearly communicate safety behavior, manifest scope, and the difference between minor and major updates.

## `index_dependencies`

Purpose: discover and persist supported dependency manifests in
`.depagent/index.json`.

Use this tool when new dependency files may have been added or removed.
`check_dependencies` and update tools automatically create the index on first
use, but use the saved index afterward.

Input:

```json
{
	"projectPath": "string, optional",
	"maxDepth": "number, optional",
	"ignorePatterns": ["string, optional"],
	"refreshCache": "boolean, optional"
}
```

The result includes the manifest count and added/removed manifest paths.

## `check_dependencies`

Purpose: recursively inspect a project and return outdated dependencies grouped by manifest path. Use this tool whenever the user asks to check package or dependency versions, or to find outdated dependencies, instead of running package-manager-specific commands directly. It does not modify files.

The scan uses the current working directory when `projectPath` is omitted, defaults to five levels, applies the root `.gitignore`, and skips built in generated, vendor, and environment directories.

Input:

```json
{
	"projectPath": "string, optional",
	"maxDepth": "number, optional",
	"ignorePatterns": ["string, optional"],
	"manifestPaths": ["string, optional"],
	"excludedPackages": ["string, optional"],
	"refreshCache": "boolean, optional",
	"refreshIndex": "boolean, optional",
	"includeAll": "boolean, optional",
	"strategy": "string, optional",
	"targetMajor": "number, optional",
	"rules": "array, optional",
	"migrationInfo": "\"none\" | \"links\" | \"content\", optional; defaults to \"none\""
}
```

When `refreshCache` is `true`, the existing discovery cache is ignored and replaced after a successful scan.

`excludedPackages` adds exact, case-sensitive manifest dependency names to the
persistent `excluded_packages` array in `.depagent/config.toml`. For npm aliases
use the alias key, e.g. `typescript-deprecation`, not the target `typescript`.
This applies across manifests and ecosystems, including major previews and
explicit package selections. Excluded packages are not update candidates;
peer compatibility diagnostics for other packages can still refer to them.
For persistent exclusion use `excluded_packages`, not `rules` or `ignorePatterns`.

Agent guidance: when a request to exclude or pin a dependency is ambiguous,
ask whether the user wants it omitted from DepAgent checks and updates, wants
minor/patch updates only, or wants an exact package-manager version. After
applying an exclusion, explain that it affects DepAgent, not npm, and mention
the `current-major` rule as an alternative that allows minor/patch updates.
Do not silently replace an explicit exclusion with a rule. Neither a rule nor
an exclusion pins the version installed by npm.

For a persistent current-major rule for an npm alias, use its manifest key:

```toml
[[rules]]
manifest_path = "package.json"
packages = ["typescript-deprecation"]
strategy = "current-major"
```

Remove the alias from `excluded_packages` to let the rule take effect.
`current-major` tracks the current major version rather than permanently
pinning a specific major. MCP `rules` apply to one operation and replace, rather
than merge with, configured rules.

## `update_minor_dependencies`

Purpose: update non-pinned dependencies within their current major version. Use this tool when the user asks to update dependencies without crossing major versions, instead of running package-manager-specific commands directly.

Package managers install dependencies by default after manifest changes and may
execute lifecycle scripts. Set `syncLockfile: false` to skip installation and
leave lockfiles unchanged. Installation failures are reported as warnings.
Major verification without installation tests the existing environment;
rollback does not restore installed environments.

Input:

```json
{
	"projectPath": "string, optional",
	"manifestPaths": ["string, optional"],
	"packages": ["string, optional"],
	"excludedPackages": ["string, optional"],
	"syncLockfile": "boolean, default true",
	"maxDepth": "number, optional",
	"ignorePatterns": ["string, optional"],
	"refreshCache": "boolean, optional",
	"includeAll": "boolean, optional",
	"refreshIndex": "boolean, optional",
	"strategy": "string, optional",
	"targetMajor": "number, optional",
	"rules": "array, optional",
	"migrationInfo": "\"none\" | \"links\" | \"content\", optional; defaults to \"none\""
}
```

## `update_major_dependencies`

Purpose: explicitly update non-pinned dependencies across major versions. Use this tool for major dependency updates instead of running package-manager-specific commands directly, but first warn that breaking changes may occur and require explicit user confirmation before mutation.

Input:

```json
{
	"projectPath": "string, optional",
	"manifestPaths": ["string, optional"],
	"packages": ["string, optional"],
	"excludedPackages": ["string, optional"],
	"syncLockfile": "boolean, default true",
	"maxDepth": "number, optional",
	"ignorePatterns": ["string, optional"],
	"refreshCache": "boolean, optional",
	"includeAll": "boolean, optional",
	"refreshIndex": "boolean, optional",
	"strategy": "\"current-major\" | \"next\" | \"latest\" | \"target-major\", optional",
	"targetMajor": "number, optional",
	"rules": "array of manifest/package-scoped update rules, optional",
	"migrationInfo": "\"none\" | \"links\" | \"content\", optional; defaults to \"none\"",
	"confirmMajor": "boolean, required for execution",
	"majorStrategy": "\"next\" | \"latest\", required when the major gap is greater than one",
	"testCommand": "string, optional; explicitly runs after each major update",
	"rollback": "boolean, optional; explicitly enables snapshot restoration"
}
```

`update_major_dependencies` is confirmation-gated. If `confirmMajor` is not
`true`, the tool performs no mutation and returns
`MAJOR_CONFIRMATION_REQUIRED` with a warning about possible breaking changes.
The agent must ask the user whether to continue and call the tool again with
`confirmMajor: true`.

The confirmation response includes a major update preview with each affected
manifest, package, current version, latest version, major gap, and available
strategies.

When the latest major version is more than one major ahead, the agent must also
choose `majorStrategy`:

- `next` selects the highest available version from the next major line;
- `latest` selects the registry's latest version.

The response identifies stepped updates with `majorPath: "stepped"` and direct
updates with `majorPath: "direct"`.

Rules allow one MCP operation to use different policies in a monorepository:

```json
{
	"confirmMajor": true,
	"rules": [
		{
			"manifestPath": "apps/android-client/package.json",
			"packages": ["typescript"],
			"strategy": "current-major"
		},
		{
			"manifestPath": "apps/web-client/package.json",
			"packages": ["typescript"],
			"strategy": "target-major",
			"targetMajor": 6
		}
	]
}
```

## `fix_compatibility`

Purpose: return compatibility recommendations and preview safe missing-peer
fixes. The tool does not run package-manager commands unless both
`fixCompatibility: true` and `confirmCompatibilityFixes: true` are supplied.

Input:

```json
{
	"projectPath": "string, optional",
	"manifestPaths": ["string, optional"],
	"fixCompatibility": "boolean, optional",
	"confirmCompatibilityFixes": "boolean, optional",
	"dryRun": "boolean, optional"
}
```

Recommendations include the conflict reason, required range, proposed version,
recommendation kind, and package-manager commands when they can be determined
safely. Ambiguous conflicts are marked `manual-review`. Ordinary check and
update tools never apply these fixes.

## Result shape

```json
{
	"projectPath": "string",
	"discoveredManifests": "number",
	"manifests": [
		{
			"path": "string",
			"ecosystem": "npm | pypi | go | crates",
			"minor": [],
			"major": [],
			"pinned": []
		}
	],
	"changes": [],
	"warnings": [],
	"recommendations": [
		{
			"kind": "add-peer | manual-review",
			"manifestPath": "string",
			"packageName": "string",
			"peerPackageName": "string",
			"requiredRange": "string",
			"reason": "string",
			"commands": {}
		}
	],
	"logPath": "string, optional",
	"verification": {
		"command": "string",
		"success": "boolean",
		"packageName": "string, optional",
		"manifestPath": "string, optional",
		"rolledBack": "boolean",
		"snapshotPath": "string, optional"
	}
}
```

Each dependency item includes its package name, current range, latest version, and classification. Update responses additionally include changed files, skipped items, and lockfile warnings.

Major update items may include `majorGap` and `availableStrategies`. Applied
major updates include `majorPath` with either `direct` or `stepped`.

By default, operation results contain only manifests with available updates.
Pass `includeAll: true` to include every discovered manifest, including those
without available updates. Registry failures are returned in `warnings` and
include the ecosystem, package name, complete request URL, HTTP status when
available, and the underlying network or response error.

If `refreshIndex` is `true`, the operation refreshes the project manifest index
before checking or updating. Agents should call `index_dependencies` when the
user reports newly added or removed dependency files.

Minor updates keep the current major version. Major updates are potentially breaking and are never applied by the minor tool. Pinned dependencies are returned in `pinned` and are never modified. Registry failures and lockfile failures are returned in `warnings`.

## Recommended agent flow

1. Call `check_dependencies`.
2. Review manifest paths and pinned items.
3. Call `update_minor_dependencies` for safe updates.
4. Use `update_major_dependencies` only after explicit approval.
5. Run project tests or builds after updates.
