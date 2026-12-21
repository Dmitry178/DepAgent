import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { applyCompatibilityFixes } from "./compatibility-fix.js";
import { DepAgent } from "./engine.js";
import { exitCodeForResult, machineReadableResult } from "./output.js";
import {
	indexManifestPaths,
	indexProject,
	readProjectIndex,
} from "./project-index.js";
import type { OperationResult } from "./types.js";
import { PACKAGE_VERSION } from "./version.js";

const input = {
	projectPath: z.string().optional(),
	maxDepth: z.number().int().nonnegative().optional(),
	ignorePatterns: z.array(z.string()).optional(),
	manifestPaths: z.array(z.string()).optional(),
	packages: z.array(z.string()).optional(),
	excludedPackages: z
		.array(z.string().min(1))
		.optional()
		.describe(
			"Additionally exclude exact manifest dependency names, including npm alias keys, from DepAgent checks and updates. Persistent exclusions use excluded_packages in .depagent/config.toml. If the user's intent is ambiguous, ask whether to exclude the package completely or allow minor/patch updates with a current-major rule. After applying an exclusion, explain this alternative and that neither option pins the npm version.",
		),
	syncLockfile: z
		.boolean()
		.optional()
		.describe(
			"Set false to update manifests only, without modifying lockfiles or installing packages.",
		),
	refreshCache: z.boolean().optional(),
	includeAll: z.boolean().optional(),
	refreshIndex: z.boolean().optional(),
	cooldownDays: z
		.number()
		.int()
		.nonnegative()
		.optional()
		.describe("Exclude versions published within this many days."),
	strategy: z
		.enum(["current-major", "next", "latest", "target-major"])
		.optional(),
	targetMajor: z.number().int().nonnegative().optional(),
	migrationInfo: z
		.enum(["none", "links", "content"])
		.optional()
		.describe(
			"Migration information is opt-in. Use links for URLs or content only when the user asks for migration details.",
		),
	rules: z
		.array(
			z.object({
				manifestPath: z.string(),
				packages: z.array(z.string()).optional(),
				strategy: z.enum(["current-major", "next", "latest", "target-major"]),
				targetMajor: z.number().int().nonnegative().optional(),
			}),
		)
		.optional()
		.describe(
			"Per-operation update strategies, not exclusions. Use current-major to allow minor/patch updates while staying on the current major line. Persistent rules belong in .depagent/config.toml. Per-operation rules replace the configured rules.",
		),
	compatibilityPolicy: z.enum(["warn", "reject"]).optional(),
	testCommand: z
		.string()
		.optional()
		.describe(
			"Explicitly opt in to running this command after each major update.",
		),
	rollback: z
		.boolean()
		.optional()
		.describe(
			"Explicitly opt in to restoring the snapshot after verification failure.",
		),
	includeDocker: z
		.boolean()
		.optional()
		.describe(
			"Apply Docker image tag updates. Docker updates are reported but skipped by default.",
		),
	fixCompatibility: z.boolean().optional(),
	confirmCompatibilityFixes: z.boolean().optional(),
	dryRun: z.boolean().optional(),
};

const majorInput = {
	...input,
	confirmMajor: z.boolean().optional(),
	majorStrategy: z.enum(["next", "latest"]).optional(),
};

function majorPreview(result: OperationResult) {
	return result.manifests.flatMap((manifest) =>
		manifest.major.map((update) => ({
			manifestPath: manifest.path,
			ecosystem: manifest.ecosystem,
			packageName: update.packageName,
			currentVersion: update.currentVersion,
			latestVersion: update.latestVersion,
			majorGap: update.majorGap ?? 0,
			availableStrategies: update.availableStrategies ?? [],
			strategy: update.strategy,
			targetMajor: update.targetMajor,
		})),
	);
}

function errorResponse(error: unknown): CallToolResult {
	const code =
		error &&
		typeof error === "object" &&
		"code" in error &&
		typeof error.code === "string"
			? error.code
			: "OPERATION_FAILED";
	return {
		content: [
			{
				type: "text",
				text: JSON.stringify({ code, error: String(error) }),
			},
		],
		isError: true,
	};
}

async function ensureProjectIndex(
	projectPath: string | undefined,
	refreshIndex: boolean | undefined,
) {
	const root = projectPath ?? process.cwd();
	const existing = refreshIndex ? null : await readProjectIndex(root);
	return existing ?? (await indexProject(root)).index;
}

async function toolResponse(
	action: () => Promise<unknown>,
): Promise<CallToolResult> {
	try {
		return {
			content: [
				{ type: "text", text: JSON.stringify(await action(), null, 2) },
			],
		};
	} catch (error) {
		return errorResponse(error);
	}
}

async function operationToolResponse(
	command: "check" | "update",
	action: () => Promise<OperationResult>,
): Promise<CallToolResult> {
	try {
		const result = await action();
		return {
			content: [
				{
					type: "text",
					text: JSON.stringify(
						machineReadableResult(
							command,
							result,
							exitCodeForResult(command, result),
						),
						null,
						2,
					),
				},
			],
		};
	} catch (error) {
		return errorResponse(error);
	}
}

export function createMcpServer(): McpServer {
	const server = new McpServer({
		name: "depagent",
		version: PACKAGE_VERSION,
	});
	server.registerTool(
		"index_dependencies",
		{
			description:
				"Discover and persist all supported dependency manifests in .depagent/index.json. Use this tool when new dependency files may have been added or removed. check_dependencies and update tools automatically create the index on first use, but normally use the saved index afterward.",
			inputSchema: {
				projectPath: z.string().optional(),
				maxDepth: z.number().int().nonnegative().optional(),
				ignorePatterns: z.array(z.string()).optional(),
				refreshCache: z.boolean().optional(),
			},
		},
		async (args) =>
			toolResponse(async () => {
				const result = await indexProject(args.projectPath ?? process.cwd(), {
					maxDepth: args.maxDepth,
					ignorePatterns: args.ignorePatterns ?? [],
					noCache: true,
				});
				return {
					indexPath: ".depagent/index.json",
					manifestCount: result.index.manifests.length,
					added: result.added,
					removed: result.removed,
					created: result.created,
				};
			}),
	);
	server.registerTool(
		"check_dependencies",
		{
			description:
				"Recursively scan a project for outdated JavaScript, Python, Go, Rust, and Docker dependencies. Persistent package exclusions are configured with excluded_packages in .depagent/config.toml; use the manifest name for npm aliases. excludedPackages adds one-off exclusions. If an exclusion request is ambiguous, ask whether to exclude the package or allow minor/patch updates with a current-major rule. After applying an exclusion explain that alternative and that neither option pins the npm version. Results are grouped by manifest path. Migration sources are not fetched unless explicitly requested.",
			inputSchema: {
				projectPath: z.string().optional(),
				maxDepth: z.number().int().nonnegative().optional(),
				ignorePatterns: z.array(z.string()).optional(),
				manifestPaths: z.array(z.string()).optional(),
				excludedPackages: input.excludedPackages,
				refreshCache: z.boolean().optional(),
				includeAll: z.boolean().optional(),
				refreshIndex: z.boolean().optional(),
				strategy: input.strategy,
				targetMajor: input.targetMajor,
				rules: input.rules,
				cooldownDays: input.cooldownDays,
			},
		},
		async (args) =>
			operationToolResponse("check", async () => {
				const index = await ensureProjectIndex(
					args.projectPath,
					args.refreshIndex,
				);
				return new DepAgent().check({
					...args,
					manifestPaths: args.manifestPaths ?? indexManifestPaths(index),
					noCache: args.refreshCache,
					includeAll: args.includeAll,
				});
			}),
	);
	server.registerTool(
		"update_minor_dependencies",
		{
			description:
				"Update non-pinned dependencies within their current major version. Package managers install dependencies by default and may run scripts; set syncLockfile=false to update manifests only. Failures are warnings. Docker updates are checked and reported but skipped by default; if skippedDockerUpdates is non-empty, ask the user whether Docker image changes should be applied, then call this tool again with includeDocker: true only after explicit confirmation. Manifest formatting is preserved. Do not fetch migration sources unless the user explicitly asks for them.",
			inputSchema: input,
		},
		async (args) =>
			operationToolResponse("update", async () => {
				const index = await ensureProjectIndex(
					args.projectPath,
					args.refreshIndex,
				);
				return new DepAgent().update({
					...args,
					manifestPaths: args.manifestPaths ?? indexManifestPaths(index),
					allowMajor: false,
					noCache: args.refreshCache,
					includeAll: args.includeAll,
				});
			}),
	);
	server.registerTool(
		"fix_compatibility",
		{
			description:
				"Preview compatibility recommendations and, only with explicit confirmation, apply safe missing-peer fixes. This tool never applies ambiguous recommendations.",
			inputSchema: {
				...input,
				fixCompatibility: z
					.boolean()
					.optional()
					.describe("Request compatibility fixes instead of preview only."),
				confirmCompatibilityFixes: z
					.boolean()
					.optional()
					.describe("Explicitly confirm applying safe compatibility fixes."),
			},
		},
		async (args) =>
			toolResponse(async () => {
				const index = await ensureProjectIndex(
					args.projectPath,
					args.refreshIndex,
				);
				const projectPath = args.projectPath ?? process.cwd();
				const result = await new DepAgent().check({
					...args,
					manifestPaths: args.manifestPaths ?? indexManifestPaths(index),
					noCache: args.refreshCache,
					includeAll: true,
				});
				const recommendations = result.recommendations ?? [];
				if (
					args.fixCompatibility === true &&
					args.confirmCompatibilityFixes !== true
				)
					return {
						code: "COMPATIBILITY_CONFIRMATION_REQUIRED",
						requiresConfirmation: true,
						preview: recommendations,
					};
				const fix = await applyCompatibilityFixes(
					projectPath,
					recommendations,
					args.dryRun !== false && args.fixCompatibility !== true,
				);
				return {
					preview: recommendations,
					...fix,
				};
			}),
	);
	server.registerTool(
		"update_major_dependencies",
		{
			description:
				"Update non-pinned dependencies across major versions. Docker updates are checked and reported but skipped by default; if skippedDockerUpdates is non-empty, ask the user whether Docker image changes should be applied, then call this tool again with includeDocker: true only after explicit confirmation. Use this tool for major dependency updates instead of running package-manager-specific commands directly, but first ask the user for explicit confirmation. Major updates may introduce breaking changes. Before calling this tool, ask the user for explicit confirmation. Then call it again with confirmMajor=true. Without confirmMajor=true, this tool only returns a warning and never changes files. testCommand explicitly opts in to running a verification command after each major update; rollback explicitly opts in to restoring the snapshot after a failure.",
			inputSchema: majorInput,
		},
		async (args) => {
			if (args.confirmMajor !== true) {
				try {
					const index = await ensureProjectIndex(
						args.projectPath,
						args.refreshIndex,
					);
					const checked = await new DepAgent().check({
						...args,
						manifestPaths: args.manifestPaths ?? indexManifestPaths(index),
						noCache: args.refreshCache,
						includeAll: args.includeAll,
					});
					return {
						content: [
							{
								type: "text" as const,
								text: JSON.stringify({
									code: "MAJOR_CONFIRMATION_REQUIRED",
									requiresConfirmation: true,
									availableStrategies: ["next", "latest"],
									warning:
										"Major dependency updates may introduce breaking changes. Ask the user whether to continue. If the latest version is more than one major ahead, also ask whether to use the next major line or the latest version, then pass majorStrategy as 'next' or 'latest' together with confirmMajor=true.",
									preview: majorPreview(checked),
								}),
							},
						],
						isError: true,
					};
				} catch (error) {
					return errorResponse(error);
				}
			}
			if (!args.majorStrategy) {
				try {
					const index = await ensureProjectIndex(
						args.projectPath,
						args.refreshIndex,
					);
					const checked = await new DepAgent().check({
						...args,
						manifestPaths: args.manifestPaths ?? indexManifestPaths(index),
						noCache: args.refreshCache,
						includeAll: args.includeAll,
					});
					const preview = majorPreview(checked);
					if (
						preview.some(
							(item) =>
								item.majorGap > 1 &&
								(item.ecosystem !== "docker" || args.includeDocker),
						)
					)
						return {
							content: [
								{
									type: "text" as const,
									text: JSON.stringify({
										code: "MAJOR_STRATEGY_REQUIRED",
										requiresConfirmation: true,
										requiresStrategy: true,
										availableStrategies: ["next", "latest"],
										preview,
									}),
								},
							],
							isError: true,
						};
				} catch (error) {
					return errorResponse(error);
				}
			}
			return operationToolResponse("update", async () => {
				const index = await ensureProjectIndex(
					args.projectPath,
					args.refreshIndex,
				);
				return new DepAgent().update({
					...args,
					manifestPaths: args.manifestPaths ?? indexManifestPaths(index),
					allowMajor: true,
					noCache: args.refreshCache,
					includeAll: args.includeAll,
				});
			});
		},
	);
	return server;
}

export async function startMcpServer(): Promise<void> {
	const server = createMcpServer();
	await server.connect(new StdioServerTransport());
}
