import { Command } from "commander";
import { applyCompatibilityFixes } from "./compatibility-fix.js";
import { DepAgent } from "./engine.js";
import { exitCodeForResult, machineReadableResult } from "./output.js";
import {
	indexManifestPaths,
	indexProject,
	initializeProject,
	readProjectIndex,
} from "./project-index.js";
import type {
	CompatibilityPolicy,
	MajorStrategy,
	MigrationInfoMode,
	OperationProgress,
	OperationResult,
	UpdateRecord,
	UpdateRule,
	UpdateStrategy,
} from "./types.js";
import { PACKAGE_VERSION } from "./version.js";

export { exitCodeForResult };

const VERSION_OUTPUT = `DepAgent ${PACKAGE_VERSION}, (c) 2026, Dmitry Odegov\nhttps://github.com/Dmitry178/DepAgent`;

function parseDepth(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const depth = Number(value);
	if (!Number.isInteger(depth) || depth < 0)
		throw new Error(`Invalid discovery depth: ${value}`);
	return depth;
}
function parseCooldown(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const days = Number(value);
	if (!Number.isInteger(days) || days < 0)
		throw new Error(`Invalid cooldown days: ${value}`);
	return days;
}

function parseMajorStrategy(
	value: string | undefined,
): MajorStrategy | undefined {
	if (value === undefined) return undefined;
	if (value === "next" || value === "latest") return value;
	throw new Error(`Invalid major strategy: ${value}. Use 'next' or 'latest'.`);
}

function parseUpdateStrategy(
	value: string | undefined,
): UpdateStrategy | undefined {
	if (value === undefined) return undefined;
	if (
		value === "current-major" ||
		value === "next" ||
		value === "latest" ||
		value === "target-major"
	)
		return value;
	throw new Error(
		`Invalid update strategy: ${value}. Use current-major, next, latest, or target-major.`,
	);
}

function parseTargetMajor(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const target = Number(value);
	if (!Number.isInteger(target) || target < 0)
		throw new Error(`Invalid target major: ${value}`);
	return target;
}

function parseCompatibilityPolicy(
	value: string | undefined,
): CompatibilityPolicy | undefined {
	if (value === undefined) return undefined;
	if (value === "warn" || value === "reject") return value;
	throw new Error(
		`Invalid compatibility policy: ${value}. Use 'warn' or 'reject'.`,
	);
}

function parseMigrationInfo(
	value: string | undefined,
): MigrationInfoMode | undefined {
	if (value === undefined) return undefined;
	if (value === "none" || value === "links" || value === "content")
		return value;
	throw new Error(
		`Invalid migration info mode: ${value}. Use 'none', 'links', or 'content'.`,
	);
}

function isJsonFormat(format: string | undefined): boolean {
	if (format === undefined || format === "text") return false;
	if (format === "json") return true;
	throw new Error(`Invalid output format: ${format}. Use 'text' or 'json'.`);
}

function parseRule(value: string): UpdateRule {
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		throw new Error(`Invalid update rule JSON: ${value}`);
	}
	if (!parsed || typeof parsed !== "object") {
		throw new Error("Update rule must be a JSON object.");
	}
	const rule = parsed as Record<string, unknown>;
	if (
		typeof rule.manifestPath !== "string" ||
		typeof rule.strategy !== "string" ||
		!["current-major", "next", "latest", "target-major"].includes(rule.strategy)
	)
		throw new Error("Update rule requires manifestPath and a valid strategy.");
	if (
		rule.packages !== undefined &&
		(!Array.isArray(rule.packages) ||
			!rule.packages.every((item): item is string => typeof item === "string"))
	)
		throw new Error("Update rule packages must be an array of strings.");
	if (
		rule.targetMajor !== undefined &&
		(typeof rule.targetMajor !== "number" ||
			!Number.isInteger(rule.targetMajor) ||
			rule.targetMajor < 0)
	)
		throw new Error("Update rule targetMajor must be a non-negative integer.");
	return {
		manifestPath: rule.manifestPath,
		packages: rule.packages as string[] | undefined,
		strategy: rule.strategy as UpdateStrategy,
		targetMajor: rule.targetMajor as number | undefined,
	};
}

function updateLine(item: UpdateRecord, suffix = ""): string {
	return `  - ${item.packageName}: ${item.currentVersion} -> ${item.latestVersion}${suffix}`;
}

function bold(
	text: string,
	stream: NodeJS.WriteStream = process.stdout,
): string {
	return stream.isTTY && !process.env.NO_COLOR
		? `\x1b[1m${text}\x1b[22m`
		: text;
}

function underline(
	text: string,
	stream: NodeJS.WriteStream = process.stdout,
): string {
	return stream.isTTY && !process.env.NO_COLOR
		? `\x1b[4m${text}\x1b[24m`
		: text;
}

function printMigrationHints(item: UpdateRecord): void {
	const hints = item.migrationHints;
	if (!hints) return;
	for (const [label, value] of [
		["repository", hints.repositoryUrl],
		["release", hints.releaseUrl],
		["changelog", hints.changelogUrl],
		["migration guide", hints.migrationGuideUrl],
	] as const) {
		if (value) console.log(`    ${label}: ${value}`);
	}
	if (hints.releaseNotes)
		console.log(`    release notes:\n${hints.releaseNotes}`);
	if (hints.changelogExcerpt)
		console.log(`    changelog excerpt:\n${hints.changelogExcerpt}`);
	if (hints.migrationGuideExcerpt)
		console.log(`    migration guide excerpt:\n${hints.migrationGuideExcerpt}`);
}

async function requireProjectIndex(projectPath: string): Promise<string[]> {
	const index = await readProjectIndex(projectPath);
	if (!index)
		throw new Error("Project is not initialized. Run `depagent init` first.");
	return indexManifestPaths(index);
}

async function manifestPathsForOperation(
	projectPath: string,
	noIndex: boolean,
): Promise<string[] | undefined> {
	await requireProjectIndex(projectPath);
	if (noIndex) return undefined;
	return indexManifestPaths((await indexProject(projectPath)).index);
}

function print(
	command: "check" | "update",
	result: OperationResult,
	json: boolean,
	exitCode: number,
): void {
	if (json) {
		console.log(
			JSON.stringify(machineReadableResult(command, result, exitCode), null, 2),
		);
		return;
	}
	const styled = !json;
	if (!result.manifests.length) {
		console.log(
			result.warnings.length > 0
				? "No dependency updates reported; the operation completed with warnings."
				: result.discoveredManifests > 0
					? styled
						? bold("No dependency updates found.")
						: "No dependency updates found."
					: "No supported manifests found.",
		);
	} else {
		console.log("");
		console.log(
			styled ? bold("Dependency manifests:") : "Dependency manifests:",
		);
	}
	for (const manifest of result.manifests) {
		console.log(`- ${manifest.path}`);
		for (const item of manifest.minor) console.log(updateLine(item));
		for (const item of manifest.major)
			console.log(
				updateLine(
					item,
					` [major${item.strategy ? `, ${item.strategy}` : ""}${item.majorPath ? `, ${item.majorPath}` : ""}]`,
				),
			);
		for (const item of manifest.major) printMigrationHints(item);
		for (const item of manifest.pinned)
			console.log(updateLine(item, " [pinned - skipped]"));
		if (
			manifest.minor.length === 0 &&
			manifest.major.length === 0 &&
			manifest.pinned.length === 0
		)
			console.log("  - no updates found");
	}
	if (
		command === "check" &&
		result.manifests.some(
			(manifest) => manifest.minor.length > 0 || manifest.major.length > 0,
		)
	) {
		console.log(
			"\nTo update dependencies, run from the checked project directory:",
		);
		console.log(
			"  depagent update                # Update minor and patch versions",
		);
		console.log(
			"  depagent update --major next   # Also update to the next major version",
		);
		console.log(
			"  depagent update --major latest # Also update to the latest major version",
		);
		if (
			result.manifests.some(
				(manifest) =>
					manifest.ecosystem === "docker" &&
					(manifest.minor.length > 0 || manifest.major.length > 0),
			)
		)
			console.log("  Add --include-docker to apply Docker image updates.");
	}
	for (const change of result.changes) console.log(`Changed: ${change}`);
	if (result.cooldownExclusions?.length) {
		console.log(
			`\nCooldown excluded ${result.cooldownExclusions.length} recent release(s):`,
		);
		for (const item of result.cooldownExclusions)
			console.log(
				`- ${item.manifestPath}: ${item.packageName}@${item.version} (published ${item.publishedAt})`,
			);
	}
	if (result.warnings.length) {
		console.error(
			`\n${
				styled
					? bold(
							`Completed with ${result.warnings.length} warning(s) or error(s).`,
							process.stderr,
						)
					: `Completed with ${result.warnings.length} warning(s) or error(s).`
			}`,
		);
		if (!result.logPath)
			for (const warning of result.warnings) console.error(`- ${warning}`);
	}
	if (result.compatibility?.length) {
		console.error(
			`\n${styled ? bold("Compatibility:", process.stderr) : "Compatibility:"}`,
		);
		for (const issue of result.compatibility)
			console.error(`- ${issue.message}`);
	}
	if (result.recommendations?.length) {
		console.error(
			`\n${styled ? bold("Recommendations:", process.stderr) : "Recommendations:"}`,
		);
		for (const recommendation of result.recommendations) {
			const recommendationText = `- ${recommendation.kind}: ${recommendation.reason}`;
			console.error(recommendationText);
			for (const [manager, packageCommand] of Object.entries(
				recommendation.commands ?? {},
			))
				console.error(
					styled
						? `  ${bold(`${manager}:`, process.stderr)} ${underline(packageCommand, process.stderr)}`
						: `  ${manager}: ${packageCommand}`,
				);
		}
	}
	if (result.verification) {
		const verification = result.verification;
		console.log(
			`\nVerification: ${verification.success ? "passed" : "failed"} (${verification.command})`,
		);
		if (verification.packageName)
			console.log(`Package: ${verification.packageName}`);
		if (verification.rolledBack) console.log("Rollback: completed");
		else if (!verification.success)
			console.log(`Snapshot: ${verification.snapshotPath ?? "retained"}`);
		if (verification.stdout) console.log(`stdout:\n${verification.stdout}`);
		if (verification.stderr) console.error(`stderr:\n${verification.stderr}`);
	}
	if (result.logPath) {
		const label = "Diagnostics were recorded. Details:";
		console.error(
			`\n${styled ? bold(label, process.stderr) : label} ${
				styled ? underline(result.logPath, process.stderr) : result.logPath
			}`,
		);
	}
}

function printCheckProgress(progress: OperationProgress): void {
	const percent =
		progress.totalFiles === 0
			? 100
			: Math.floor((progress.processedFiles / progress.totalFiles) * 100);
	const width = 30;
	const filled = Math.round((percent / 100) * width);
	const bar = `${"=".repeat(filled)}${" ".repeat(width - filled)}`;
	process.stdout.write(`\rProgress: [${bar}] ${percent}%`);
	if (progress.processedFiles >= progress.totalFiles)
		process.stdout.write("\n");
}

function printPackageFiles(packageFiles: Set<string>): void {
	console.log(
		`\n${bold(`Found ${packageFiles.size} package file${packageFiles.size === 1 ? "" : "s"}:`)}`,
	);
	for (const file of [...packageFiles].sort()) console.log(`- ${file}`);
	console.log("");
}

function printDetailedHelp(program: Command): void {
	console.log(program.helpInformation().trimEnd());
	for (const command of program.commands) {
		if (command.name() === "help") continue;
		console.log(`\n${command.helpInformation().trimEnd()}`);
		for (const child of command.commands) {
			console.log(`\n${child.helpInformation().trimEnd()}`);
		}
	}
}

export async function runCli(argv: string[]): Promise<void> {
	if (argv.length === 3 && argv[2] === "-V") {
		console.log(VERSION_OUTPUT);
		return;
	}
	const program = new Command()
		.name("depagent")
		.version(VERSION_OUTPUT, "-v, --version")
		.addHelpCommand(false);
	program
		.command("init")
		.description("initialize the project configuration and dependency index")
		.option("--path <dir>", "project directory")
		.option(
			"--force",
			"repair the existing configuration without overwriting user settings",
		)
		.action(async (options: { path?: string; force?: boolean }) => {
			const result = await initializeProject(options.path ?? process.cwd(), {
				force: options.force,
			});
			console.log(
				result.created
					? "Initialized DepAgent project."
					: result.repaired
						? "Repaired DepAgent project configuration."
						: "DepAgent project is already initialized.",
			);
			console.log(
				`Indexed ${result.index.index.manifests.length} dependency manifests.`,
			);
		});
	program
		.command("check")
		.description("check dependencies for available updates")
		.argument("[path]")
		.option("--json", "output stable machine-readable JSON")
		.option("--format <format>", "output format: text or json", "text")
		.option("--all", "include manifests without available updates")
		.option("--depth <number>", "maximum discovery depth")
		.option("--no-cache", "ignore and refresh the discovery cache")
		.option("--no-index", "skip refreshing the dependency index")
		.option(
			"--cooldown <days>",
			"exclude releases published within this many days",
		)
		.option(
			"--compatibility-policy <policy>",
			"peer compatibility policy: warn or reject",
		)
		.option(
			"--migration-info <mode>",
			"major migration information: none, links, or content",
		)
		.option(
			"--ignore <glob>",
			"ignored glob",
			(value, values: string[]) => [...values, value],
			[],
		)
		.action(
			async (
				projectPath: string | undefined,
				options: {
					json?: boolean;
					format: string;
					all?: boolean;
					depth: string;
					ignore: string[];
					cache?: boolean;
					index?: boolean;
					compatibilityPolicy?: string;
					migrationInfo?: string;
					cooldown?: string;
				},
			) => {
				const resolvedProjectPath = projectPath ?? process.cwd();
				const json = Boolean(options.json) || isJsonFormat(options.format);
				if (!json) console.log("Scanning project files...");
				const manifestPaths = await manifestPathsForOperation(
					resolvedProjectPath,
					options.index === false,
				);
				const packageFiles = new Set<string>();
				let packageFilesPrinted = false;
				const result = await new DepAgent().check({
					projectPath: resolvedProjectPath,
					manifestPaths,
					maxDepth: parseDepth(options.depth),
					ignorePatterns: options.ignore,
					noCache: options.cache === false,
					includeAll: options.all,
					compatibilityPolicy: parseCompatibilityPolicy(
						options.compatibilityPolicy,
					),
					migrationInfo: parseMigrationInfo(options.migrationInfo),
					cooldownDays: parseCooldown(options.cooldown),
					onProgress: json
						? undefined
						: (progress) => {
								if (progress.manifestPath)
									packageFiles.add(progress.manifestPath);
								if (
									progress.stage === "scan" &&
									progress.processedFiles >= progress.totalFiles &&
									!packageFilesPrinted
								) {
									printCheckProgress(progress);
									packageFilesPrinted = true;
									printPackageFiles(packageFiles);
									return;
								}
								if (
									progress.stage === "packages" &&
									progress.processedFiles === 0
								)
									console.log("Checking dependencies...");
								printCheckProgress(progress);
							},
				});
				if (!json && !packageFilesPrinted) {
					printPackageFiles(packageFiles);
				}
				const exitCode = exitCodeForResult("check", result);
				print("check", result, json, exitCode);
				process.exitCode = exitCode;
			},
		);
	program
		.command("update")
		.description("update dependencies in the selected manifests")
		.argument("[packages...]")
		.option("--json", "output stable machine-readable JSON")
		.option("--format <format>", "output format: text or json", "text")
		.option(
			"--major [strategy]",
			"allow major updates; optionally select next or latest",
		)
		.option(
			"--major-strategy <strategy>",
			"major update strategy: next or latest",
		)
		.option(
			"--strategy <strategy>",
			"update strategy: current-major, next, latest, or target-major",
		)
		.option("--target-major <number>", "target major version")
		.option(
			"--rule <json>",
			"manifest/package-scoped update rule as JSON; repeatable",
			(value, values: string[]) => [...values, value],
			[],
		)
		.option("--path <dir>")
		.option("--manifest <file>")
		.option("--depth <number>", "maximum discovery depth")
		.option(
			"--ignore <glob>",
			"ignored glob",
			(value, values: string[]) => [...values, value],
			[],
		)
		.option("--dry-run")
		.option("--no-sync", "skip package installation (alias for --no-install)")
		.option(
			"--no-install",
			"update manifests only; leave lockfiles and installed packages unchanged",
		)
		.option(
			"--test-cmd <command>",
			"verification command after each major update",
		)
		.option("--rollback", "restore the snapshot when verification fails")
		.option("--no-cache", "ignore and refresh the discovery cache")
		.option("--force", "force a fresh dependency check before updating")
		.option("--no-index", "skip refreshing the dependency index")
		.option(
			"--include-docker",
			"apply Docker image updates; otherwise report them without changing files",
		)
		.option(
			"--cooldown <days>",
			"exclude releases published within this many days",
		)
		.option(
			"--compatibility-policy <policy>",
			"peer compatibility policy: warn or reject",
		)
		.option(
			"--migration-info <mode>",
			"major migration information: none, links, or content",
		)
		.action(
			async (
				packages: string[],
				options: {
					major?: boolean | string;
					json?: boolean;
					format: string;
					majorStrategy?: string;
					strategy?: string;
					targetMajor?: string;
					rule: string[];
					path?: string;
					manifest?: string;
					depth?: string;
					ignore: string[];
					dryRun?: boolean;
					sync?: boolean;
					install?: boolean;
					testCmd?: string;
					rollback?: boolean;
					cache?: boolean;
					force?: boolean;
					index?: boolean;
					compatibilityPolicy?: string;
					migrationInfo?: string;
					cooldown?: string;
					includeDocker?: boolean;
				},
			) => {
				const majorArgument =
					typeof options.major === "string" ? options.major : undefined;
				const shorthand =
					majorArgument === "next" || majorArgument === "latest"
						? majorArgument
						: undefined;
				if (majorArgument && !shorthand) packages.unshift(majorArgument);
				if (
					shorthand &&
					options.majorStrategy &&
					shorthand !== options.majorStrategy
				)
					throw new Error("Conflicting major strategies. Choose one strategy.");
				const manifestPaths = options.manifest ? [options.manifest] : undefined;
				const resolvedProjectPath = options.path ?? process.cwd();
				const json = Boolean(options.json) || isJsonFormat(options.format);
				const indexedManifestPaths =
					options.force || options.cache === false
						? await manifestPathsForOperation(
								resolvedProjectPath,
								options.index === false,
							)
						: options.index === false
							? undefined
							: await requireProjectIndex(resolvedProjectPath);
				const result = await new DepAgent().update({
					projectPath: resolvedProjectPath,
					packages,
					manifestPaths: manifestPaths ?? indexedManifestPaths,
					maxDepth: parseDepth(options.depth),
					ignorePatterns: options.ignore,
					allowMajor: Boolean(options.major),
					majorStrategy: parseMajorStrategy(options.majorStrategy ?? shorthand),
					strategy: parseUpdateStrategy(options.strategy),
					targetMajor: parseTargetMajor(options.targetMajor),
					rules: options.rule.map(parseRule),
					dryRun: Boolean(options.dryRun),
					syncLockfile: options.sync !== false && options.install !== false,
					testCommand: options.testCmd,
					rollback: options.rollback,
					noCache: options.cache === false,
					compatibilityPolicy: parseCompatibilityPolicy(
						options.compatibilityPolicy,
					),
					migrationInfo: parseMigrationInfo(options.migrationInfo),
					cooldownDays: parseCooldown(options.cooldown),
					includeDocker: Boolean(options.includeDocker),
					force: Boolean(options.force),
					onProgress: json
						? undefined
						: (() => {
								const packageFiles = new Set<string>();
								let scanCompleted = false;
								let packageFilesPrinted = false;
								let updateStarted = false;
								let installStarted = false;
								return (progress: OperationProgress) => {
									if (progress.stage === "cache") {
										console.log(
											"Using fresh .depagent/check.json; skipped scanning.",
										);
										console.log(
											"  depagent update --force     # Run a fresh dependency check",
										);
										console.log(
											"  depagent update --no-cache  # Also bypass the discovery cache",
										);
										return;
									}
									if (progress.stage === "scan") {
										if (!scanCompleted && progress.processedFiles === 0)
											console.log("Scanning project files...");
										if (progress.manifestPath)
											packageFiles.add(progress.manifestPath);
										printCheckProgress(progress);
										if (
											progress.processedFiles >= progress.totalFiles &&
											!scanCompleted
										) {
											scanCompleted = true;
											printPackageFiles(packageFiles);
											packageFilesPrinted = true;
										}
										return;
									}
									if (progress.stage === "packages") {
										if (progress.processedFiles === 0)
											console.log("Checking dependencies...");
										printCheckProgress(progress);
										return;
									}
									if (progress.stage === "install") {
										if (!installStarted) {
											console.log("\nInstalling dependencies...");
											installStarted = true;
										}
										if (progress.message)
											console.log(`Running: ${progress.message}`);
										return;
									}
									if (!packageFilesPrinted && scanCompleted) {
										printPackageFiles(packageFiles);
										packageFilesPrinted = true;
									}
									if (!updateStarted) {
										if (progress.totalFiles > 0)
											console.log("\nUpdating dependencies...");
										updateStarted = true;
									}
									if (progress.totalFiles > 0) printCheckProgress(progress);
								};
							})(),
				});
				const exitCode = exitCodeForResult("update", result);
				print("update", result, json, exitCode);
				process.exitCode = exitCode;
			},
		);
	program
		.command("mcp")
		.description("start the Model Context Protocol server")
		.action(async () => {
			await startMcp();
		});
	const fix = program
		.command("fix")
		.description("apply explicit project fixes");
	fix.addHelpCommand(false);
	fix
		.command("compatibility")
		.description("preview or apply compatibility conflict fixes")
		.option("--path <dir>", "project directory")
		.option("--manifest <file>", "limit the operation to one manifest")
		.option("--apply", "apply only safe fixes after explicit confirmation")
		.option("--dry-run", "show fixes without changing files")
		.action(
			async (options: {
				path?: string;
				manifest?: string;
				apply?: boolean;
				dryRun?: boolean;
			}) => {
				const projectPath = options.path ?? process.cwd();
				const manifestPaths = options.manifest
					? [options.manifest]
					: await requireProjectIndex(projectPath);
				const checked = await new DepAgent().check({
					projectPath,
					manifestPaths,
					writeLog: false,
				});
				const recommendations = checked.recommendations ?? [];
				if (!recommendations.length) {
					console.log("No compatibility fixes found.");
					return;
				}
				console.log("Compatibility fix preview:");
				for (const recommendation of recommendations) {
					console.log(`- ${recommendation.kind}: ${recommendation.reason}`);
					for (const [manager, command] of Object.entries(
						recommendation.commands ?? {},
					))
						console.log(`  ${manager}: ${command}`);
				}
				if (!options.apply || options.dryRun) return;
				const result = await applyCompatibilityFixes(
					projectPath,
					recommendations,
					false,
				);
				for (const change of result.applied) console.log(`Applied: ${change}`);
				for (const warning of result.warnings)
					console.error(`Warning: ${warning}`);
				for (const skipped of result.skipped)
					console.log(`Manual review: ${skipped}`);
			},
		);
	program
		.command("help", { hidden: true })
		.description("show detailed help for all commands and options")
		.action(() => printDetailedHelp(program));
	if (argv.length <= 2) {
		console.log(`DepAgent ${PACKAGE_VERSION}`);
		program.outputHelp();
		return;
	}
	if (argv.length === 3 && (argv[2] === "-h" || argv[2] === "--help")) {
		printDetailedHelp(program);
		return;
	}
	await program.parseAsync(argv);
}

async function startMcp(): Promise<void> {
	const { startMcpServer } = await import("./mcp.js");
	await startMcpServer();
}
