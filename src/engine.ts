import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { adapters } from "./adapters.js";
import {
	checkCacheInputs,
	readFreshCheckCache,
	writeCheckCache,
} from "./check-cache.js";
import { matchesIgnorePattern } from "./discovery.js";
import {
	type LockfileScope,
	resolveLockfileScope,
	runLockfile,
} from "./lockfiles.js";
import { writeDiagnosticsLog } from "./logs.js";
import {
	discoverCachedManifests,
	type ManifestDiscoveryOptions,
	readRepositoryConfig,
} from "./manifest-cache.js";
import { planManifestUpdates } from "./planning.js";
import { buildRecommendations } from "./recommendations.js";
import { RegistryRequestError, RegistryService } from "./registries.js";
import {
	classifyUpdate,
	extractVersion,
	majorVersionGap,
	selectVersionForStrategy,
	semverSatisfies,
	updateDependencyRange,
} from "./semver.js";
import {
	createSnapshot,
	removeSnapshot,
	restoreSnapshot,
} from "./snapshots.js";
import type {
	CompatibilityIssue,
	CompatibilityPolicy,
	CooldownExclusion,
	DependencyRecord,
	MajorStrategy,
	ManifestReport,
	MigrationHints,
	MigrationInfoMode,
	OperationProgress,
	OperationResult,
	UpdateRecord,
	UpdateRule,
	UpdateStrategy,
	VerificationResult,
} from "./types.js";

function checkOptionsForCache(
	options: OperationOptions,
): Record<string, unknown> {
	return {
		maxDepth: options.maxDepth,
		ignorePatterns: options.ignorePatterns ?? [],
		manifestPaths: options.manifestPaths,
		packages: options.packages?.length ? options.packages : undefined,
		excludedPackages: options.excludedPackages?.length
			? options.excludedPackages
			: undefined,
		majorStrategy: options.majorStrategy,
		strategy: options.strategy,
		targetMajor: options.targetMajor,
		rules: options.rules?.length ? options.rules : undefined,
		compatibilityPolicy: options.compatibilityPolicy,
		migrationInfo: options.migrationInfo,
		cooldownDays: options.cooldownDays,
	};
}

export interface OperationOptions {
	projectPath?: string;
	maxDepth?: number;
	ignorePatterns?: string[];
	manifestPaths?: string[];
	packages?: string[];
	excludedPackages?: string[];
	allowMajor?: boolean;
	dryRun?: boolean;
	syncLockfile?: boolean;
	noCache?: boolean;
	majorStrategy?: MajorStrategy;
	includeAll?: boolean;
	strategy?: UpdateStrategy;
	targetMajor?: number;
	rules?: UpdateRule[];
	compatibilityPolicy?: CompatibilityPolicy;
	migrationInfo?: MigrationInfoMode;
	testCommand?: string;
	rollback?: boolean;
	writeLog?: boolean;
	cooldownDays?: number;
	includeDocker?: boolean;
	onProgress?: (progress: OperationProgress) => void;
	force?: boolean;
}

export interface RegistryLookup {
	getLatest(
		ecosystem: DependencyRecord["ecosystem"],
		packageName: string,
	): Promise<string>;
	getVersions?(
		ecosystem: DependencyRecord["ecosystem"],
		packageName: string,
	): Promise<string[]>;
	getPublicationDates?(
		ecosystem: DependencyRecord["ecosystem"],
		packageName: string,
	): Promise<Record<string, string>>;
	getMetadata?(
		ecosystem: DependencyRecord["ecosystem"],
		packageName: string,
		version: string,
	): Promise<{ peerDependencies: Record<string, string> }>;
	getMigrationHints?(
		ecosystem: DependencyRecord["ecosystem"],
		packageName: string,
		version: string,
		mode: Exclude<MigrationInfoMode, "none">,
	): Promise<MigrationHints>;
}

export class MajorStrategyRequiredError extends Error {
	readonly code = "MAJOR_STRATEGY_REQUIRED";

	constructor() {
		super(
			"Major update spans more than one major version. Choose a strategy:\n" +
				"  depagent update --major next   # Update to the next major version\n" +
				"  depagent update --major latest # Update to the latest major version",
		);
		this.name = "MajorStrategyRequiredError";
	}
}

function selected(
	filePath: string,
	root: string,
	options: OperationOptions,
): boolean {
	const relative = path.relative(root, filePath).split(path.sep).join("/");
	if (
		options.manifestPaths?.length &&
		!options.manifestPaths.some(
			(item) => item === relative || path.resolve(root, item) === filePath,
		)
	)
		return false;
	if (options.packages?.length) return true;
	return true;
}

function ruleFor(
	filePath: string,
	root: string,
	packageName: string,
	rules: UpdateRule[] | undefined,
): UpdateRule | undefined {
	if (!rules?.length) return undefined;
	const relative = path.relative(root, filePath).split(path.sep).join("/");
	const matchesManifest = (pattern: string): boolean =>
		pattern === relative ||
		path.resolve(root, pattern) === filePath ||
		matchesIgnorePattern(relative, pattern) ||
		(pattern.startsWith("**/") &&
			matchesIgnorePattern(relative, pattern.slice(3)));
	return [...rules]
		.sort(
			(left, right) =>
				Number(Boolean(right.packages?.length)) -
				Number(Boolean(left.packages?.length)),
		)
		.find(
			(rule) =>
				matchesManifest(rule.manifestPath) &&
				(!rule.packages?.length || rule.packages.includes(packageName)),
		);
}

function versionLine(
	version: string,
	ecosystem: DependencyRecord["ecosystem"],
): number | null {
	const parsed = extractVersion(version);
	if (!parsed) return null;
	const parts = parsed.split(".").map(Number);
	const major = parts[0];
	const minor = parts[1];
	if (major === undefined || minor === undefined) return null;
	return ecosystem === "go" && major === 0 ? minor : major;
}

export class DepAgent {
	constructor(
		private readonly registry: RegistryLookup = new RegistryService(),
	) {}

	async check(options: OperationOptions = {}): Promise<OperationResult> {
		try {
			const result = await this.run(
				{ ...options, allowMajor: true, syncLockfile: false },
				false,
			);
			const projectPath = path.resolve(options.projectPath ?? process.cwd());
			await writeCheckCache(
				projectPath,
				await checkCacheInputs(projectPath, checkOptionsForCache(options)),
				result,
			);
			return result;
		} catch (error) {
			if (options.writeLog !== false) {
				const logPath = await writeThrownLog(
					path.resolve(options.projectPath ?? process.cwd()),
					"check",
					error,
				);
				if (logPath && error instanceof Error)
					error.message += ` Diagnostics: ${logPath}`;
			}
			throw error;
		}
	}

	async update(options: OperationOptions = {}): Promise<OperationResult> {
		try {
			if (options.testCommand && options.allowMajor && !options.dryRun)
				return await this.updateWithVerification(options);
			const projectPath = path.resolve(options.projectPath ?? process.cwd());
			const cacheOptions = checkOptionsForCache(options);
			const cache =
				options.noCache || options.force
					? { result: null, status: "missing" as const }
					: await readFreshCheckCache(
							projectPath,
							await checkCacheInputs(projectPath, cacheOptions),
						);
			let checked = cache.result;
			if (!checked)
				checked = await this.check({
					...options,
					writeLog: false,
				});
			else {
				options.onProgress?.({
					stage: "cache",
					totalFiles: checked.discoveredManifests,
					processedFiles: checked.discoveredManifests,
				});
			}
			const result = await this.applyCheckedResult(checked, options);
			const { logPath: _checkLogPath, ...updateResult } = result;
			return options.writeLog === false
				? updateResult
				: await attachLog(projectPath, "update", updateResult);
		} catch (error) {
			if (options.writeLog !== false) {
				const logPath = await writeThrownLog(
					path.resolve(options.projectPath ?? process.cwd()),
					"update",
					error,
				);
				if (logPath && error instanceof Error)
					error.message += ` Diagnostics: ${logPath}`;
			}
			throw error;
		}
	}

	private async applyCheckedResult(
		checked: OperationResult,
		options: OperationOptions,
	): Promise<OperationResult> {
		const projectPath = path.resolve(options.projectPath ?? process.cwd());
		if (
			options.allowMajor &&
			checked.manifests.some((manifest) =>
				manifest.major.some(
					(update) =>
						(manifest.ecosystem !== "docker" || options.includeDocker) &&
						(update.majorGap ?? 0) > 1 &&
						!update.majorPath &&
						!update.strategy,
				),
			)
		)
			throw new MajorStrategyRequiredError();
		const repositoryConfig = await readRepositoryConfig(projectPath);
		const compatibilityPolicy =
			options.compatibilityPolicy ??
			repositoryConfig.compatibilityPolicy ??
			"warn";
		const blockedPackages = new Set<string>();
		if (compatibilityPolicy === "reject") {
			for (const issue of checked.compatibility ?? []) {
				blockedPackages.add(issue.packageName);
				blockedPackages.add(issue.peerPackageName);
			}
		}
		const changes: string[] = [];
		const skippedDockerUpdates: UpdateRecord[] = [
			...(checked.skippedDockerUpdates ?? []),
		];
		const warnings = [...checked.warnings];
		const pendingScopes = new Map<string, LockfileScope>();
		options.onProgress?.({
			stage: "update",
			totalFiles: checked.manifests.length,
			processedFiles: 0,
		});
		const reportProgress = (index: number, report: ManifestReport): void => {
			options.onProgress?.({
				stage: "update",
				totalFiles: checked.manifests.length,
				processedFiles: index + 1,
				manifestPath: report.path,
			});
		};
		for (const [index, report] of checked.manifests.entries()) {
			const filePath = path.join(projectPath, report.path);
			const hasDockerUpdates =
				report.ecosystem === "docker" &&
				(report.minor.length > 0 || report.major.length > 0);
			if (hasDockerUpdates && !options.includeDocker) {
				skippedDockerUpdates.push(...report.minor, ...report.major);
				warnings.push(
					`${report.path}: Docker updates were found but skipped; pass --include-docker or includeDocker: true to apply them.`,
				);
				reportProgress(index, report);
				continue;
			}
			const adapter = adapters.find((item) => item.canHandle(filePath));
			if (!adapter) {
				reportProgress(index, report);
				continue;
			}
			const source = await fs.readFile(filePath, "utf8");
			let updatedSource = source;
			const updates = [
				...report.minor,
				...(options.allowMajor ? report.major : []),
			];
			for (const update of updates) {
				if (blockedPackages.has(update.packageName)) continue;
				const nextRange = updateDependencyRange(update, update.latestVersion);
				updatedSource = adapter.replace(updatedSource, update, nextRange);
				if (updatedSource !== source) {
					changes.push(
						`${report.path}: ${update.packageName} ${update.currentRange} -> ${nextRange}`,
					);
				}
			}
			if (!options.dryRun && updatedSource !== source) {
				await fs.writeFile(filePath, updatedSource);
				if (options.syncLockfile !== false) {
					if (report.ecosystem !== "docker") {
						const scope = await this.resolveSyncScope(filePath);
						pendingScopes.set(scope.key, scope);
					}
				}
			}
			reportProgress(index, report);
		}
		await this.installScopes(pendingScopes, projectPath, warnings, options);
		return {
			...checked,
			changes,
			warnings,
			skippedDockerUpdates,
		};
	}

	private async updateWithVerification(
		options: OperationOptions,
	): Promise<OperationResult> {
		const projectPath = path.resolve(options.projectPath ?? process.cwd());
		const testCommand = options.testCommand;
		if (!testCommand) throw new Error("Verification command is required.");
		const repositoryConfig = await readRepositoryConfig(projectPath);
		const discovery = await discoverCachedManifests({
			projectPath,
			maxDepth: options.maxDepth,
			ignorePatterns: options.ignorePatterns ?? [],
			excludedDirectories: repositoryConfig.excludedDirectories,
			manifestPaths: options.manifestPaths,
			noCache: options.noCache,
		});
		const snapshot = await createSnapshot(
			projectPath,
			options.manifestPaths ?? discovery.manifestPaths,
		);
		let result: OperationResult = {
			projectPath,
			discoveredManifests: 0,
			manifests: [],
			changes: [],
			warnings: [],
		};
		try {
			const checked = await this.check({
				...options,
				testCommand: undefined,
				allowMajor: true,
				dryRun: false,
				writeLog: false,
			});
			const majorUpdates = checked.manifests.flatMap((manifest) =>
				manifest.major
					.filter(
						() => manifest.ecosystem !== "docker" || options.includeDocker,
					)
					.map((update) => ({
						manifestPath: manifest.path,
						packageName: update.packageName,
					})),
			);
			const minor = await this.run(
				{
					...options,
					testCommand: undefined,
					allowMajor: false,
					writeLog: false,
				},
				true,
			);
			result = minor;
			for (const update of majorUpdates) {
				const one = await this.run(
					{
						...options,
						testCommand: undefined,
						manifestPaths: [update.manifestPath],
						packages: [update.packageName],
						allowMajor: true,
						writeLog: false,
					},
					true,
				);
				result = mergeResults(result, one);
				const verification = await runVerificationCommand(
					testCommand,
					projectPath,
				);
				if (!verification.success) {
					const rolledBack = options.rollback === true;
					if (rolledBack) await restoreSnapshot(snapshot);
					result.verification = {
						...verification,
						packageName: update.packageName,
						manifestPath: update.manifestPath,
						rolledBack,
						snapshotPath: snapshot.directory,
					};
					return attachLog(projectPath, "update", result);
				}
			}
			result.verification = {
				command: testCommand,
				success: true,
				rolledBack: false,
				snapshotPath: snapshot.directory,
			};
			await removeSnapshot(snapshot);
			return attachLog(projectPath, "update", result);
		} catch (error) {
			if (options.rollback === true) await restoreSnapshot(snapshot);
			throw error;
		}
	}

	private async run(
		options: OperationOptions,
		mutate: boolean,
	): Promise<OperationResult> {
		const projectPath = path.resolve(options.projectPath ?? process.cwd());
		const repositoryConfig = await readRepositoryConfig(projectPath);
		const rules = options.rules ?? repositoryConfig.rules;
		const excludedPackages = new Set([
			...(repositoryConfig.excludedPackages ?? []),
			...(options.excludedPackages ?? []),
		]);
		const compatibilityPolicy =
			options.compatibilityPolicy ??
			repositoryConfig.compatibilityPolicy ??
			"warn";
		const migrationInfo =
			options.migrationInfo ?? repositoryConfig.migrationInfo ?? "none";
		const cooldownDays =
			options.cooldownDays ?? repositoryConfig.cooldownDays ?? 0;
		const cooldownExclusions: CooldownExclusion[] = [];
		const discoveryOptions: ManifestDiscoveryOptions = {
			projectPath,
			maxDepth: options.maxDepth,
			ignorePatterns: options.ignorePatterns ?? [],
			excludedDirectories: repositoryConfig.excludedDirectories,
			manifestPaths: options.manifestPaths,
			noCache: options.noCache,
		};
		const discovery = await discoverCachedManifests(discoveryOptions);
		const files = discovery.manifestPaths;
		if (!mutate)
			options.onProgress?.({
				stage: "scan",
				totalFiles: files.length,
				processedFiles: 0,
			});
		const manifests: ManifestReport[] = [];
		const changes: string[] = [];
		const warnings: string[] = [...discovery.warnings];
		const compatibility: CompatibilityIssue[] = [];
		const pendingScopes = new Map<string, LockfileScope>();
		const parsedFiles = new Map<
			string,
			{
				adapter: (typeof adapters)[number];
				source: string;
				dependencies: DependencyRecord[];
				filtered: DependencyRecord[];
			}
		>();
		let packageCount = 0;
		for (const [index, filePath] of files.entries()) {
			if (!mutate)
				options.onProgress?.({
					stage: "scan",
					totalFiles: files.length,
					processedFiles: index + 1,
					manifestPath: path
						.relative(projectPath, filePath)
						.split(path.sep)
						.join("/"),
				});
			if (!selected(filePath, projectPath, options)) continue;
			const adapter = adapters.find((item) => item.canHandle(filePath));
			if (!adapter) continue;
			const source = await fs.readFile(filePath, "utf8");
			let dependencies: DependencyRecord[] = [];
			try {
				dependencies = adapter.parse(source, filePath);
			} catch (error) {
				warnings.push(
					`Could not parse ${path.relative(projectPath, filePath)}: ${String(error)}`,
				);
				continue;
			}
			const activeDependencies = dependencies.filter(
				(item) => !item.pinned && !excludedPackages.has(item.packageName),
			);
			const filtered = options.packages?.length
				? activeDependencies.filter((item) =>
						options.packages?.includes(item.packageName),
					)
				: activeDependencies;
			parsedFiles.set(filePath, { adapter, source, dependencies, filtered });
			packageCount += filtered.length;
		}
		let processedPackages = 0;
		if (!mutate)
			options.onProgress?.({
				stage: "packages",
				totalFiles: packageCount,
				processedFiles: 0,
			});
		for (const filePath of files) {
			const parsed = parsedFiles.get(filePath);
			if (!parsed) continue;
			const { adapter, source, dependencies, filtered } = parsed;
			const manifestRule = (dependency: DependencyRecord) =>
				ruleFor(filePath, projectPath, dependency.packageName, rules);
			const latest = await Promise.all(
				filtered.map(async (dependency) => {
					try {
						const registryLatest = await this.registry.getLatest(
							dependency.ecosystem,
							dependency.registryPackageName ?? dependency.packageName,
						);
						let latestVersion = registryLatest;
						let versions: string[] | undefined;
						if (cooldownDays > 0) {
							const dates =
								(await this.registry.getPublicationDates?.(
									dependency.ecosystem,
									dependency.registryPackageName ?? dependency.packageName,
								)) ?? {};
							versions = this.registry.getVersions
								? await this.registry.getVersions(
										dependency.ecosystem,
										dependency.registryPackageName ?? dependency.packageName,
									)
								: [registryLatest];
							const cutoff = Date.now() - cooldownDays * 86_400_000;
							const recent = new Set<string>();
							versions = versions.filter((version) => {
								const timestamp = dates[version];
								if (
									timestamp &&
									Number.isFinite(Date.parse(timestamp)) &&
									Date.parse(timestamp) > cutoff
								) {
									recent.add(version);
									cooldownExclusions.push({
										manifestPath: path
											.relative(projectPath, filePath)
											.split(path.sep)
											.join("/"),
										packageName: dependency.packageName,
										version,
										publishedAt: timestamp,
									});
									return false;
								}
								return true;
							});
							const semver = await import("semver");
							const eligible = versions.filter((version) =>
								semver.default.valid(version),
							);
							if (eligible.length)
								latestVersion =
									eligible.sort(semver.default.rcompare)[0] ?? registryLatest;
							else if (recent.has(registryLatest))
								latestVersion = dependency.currentVersion;
						}
						const gap = majorVersionGap(
							dependency.currentVersion,
							latestVersion,
							dependency.ecosystem,
						);
						let minorVersion: string | undefined;
						if (gap !== null && gap > 0 && this.registry.getVersions) {
							try {
								versions ??= await this.registry.getVersions(
									dependency.ecosystem,
									dependency.registryPackageName ?? dependency.packageName,
								);
								const currentMajor = selectVersionForStrategy(
									dependency.currentVersion,
									latestVersion,
									versions,
									"current-major",
									undefined,
									dependency.ecosystem,
								);
								if (
									currentMajor &&
									classifyUpdate(
										dependency.currentVersion,
										currentMajor.version,
										dependency.ecosystem,
									) === "minor"
								)
									minorVersion = currentMajor.version;
							} catch {
								// The major update remains reportable without the version list.
							}
						}
						const rule = manifestRule(dependency);
						const strategy =
							rule?.strategy ??
							options.strategy ??
							(options.majorStrategy as UpdateStrategy | undefined);
						const targetMajor = rule?.targetMajor ?? options.targetMajor;
						let selectedVersion = latestVersion;
						let majorPath: "direct" | "stepped" | undefined;
						if (
							strategy &&
							strategy !== "latest" &&
							this.registry.getVersions
						) {
							const selection = selectVersionForStrategy(
								dependency.currentVersion,
								latestVersion,
								versions ??
									(await this.registry.getVersions(
										dependency.ecosystem,
										dependency.registryPackageName ?? dependency.packageName,
									)),
								strategy,
								targetMajor,
								dependency.ecosystem,
							);
							if (!selection) {
								const currentLine = versionLine(
									dependency.currentVersion,
									dependency.ecosystem,
								);
								if (
									strategy === "target-major" &&
									targetMajor !== undefined &&
									currentLine !== null &&
									currentLine > targetMajor
								)
									throw new Error(
										`Target major ${targetMajor} is below the current ${dependency.ecosystem} version line ${currentLine} for ${dependency.packageName}; target-major does not perform downgrades.`,
									);
								throw new Error(
									`No available version found for ${dependency.packageName} using strategy ${strategy}.`,
								);
							}
							selectedVersion = selection.version;
							majorPath = selection.path;
						}
						if (
							mutate &&
							options.allowMajor &&
							gap !== null &&
							gap > 1 &&
							!strategy
						) {
							if (!options.majorStrategy)
								throw new MajorStrategyRequiredError();
							majorPath =
								options.majorStrategy === "next" ? "stepped" : "direct";
						}
						if (
							mutate &&
							options.allowMajor &&
							gap !== null &&
							gap > 0 &&
							majorPath === undefined
						)
							majorPath = "direct";
						return {
							dependency,
							latestVersion: selectedVersion,
							minorVersion,
							majorPath,
							strategy,
							targetMajor,
						};
					} catch (error) {
						if (error instanceof MajorStrategyRequiredError) throw error;
						if (
							dependency.ecosystem === "go" &&
							error instanceof RegistryRequestError &&
							error.status === 404
						)
							return null;
						warnings.push(
							`Could not check ${dependency.ecosystem} package "${dependency.packageName}": ${String(error)}`,
						);
						return null;
					} finally {
						processedPackages += 1;
						if (!mutate)
							options.onProgress?.({
								stage: "packages",
								totalFiles: packageCount,
								processedFiles: processedPackages,
							});
					}
				}),
			);
			const candidates = latest.filter(
				(item): item is NonNullable<typeof item> => item !== null,
			);
			const migrationHints = new Map<string, MigrationHints>();
			const migrationLookup = this.registry.getMigrationHints;
			if (
				migrationInfo !== "none" &&
				migrationLookup &&
				(!mutate || options.allowMajor)
			) {
				await Promise.all(
					candidates
						.filter(
							(item) =>
								classifyUpdate(
									item.dependency.currentVersion,
									item.latestVersion,
									item.dependency.ecosystem,
								) === "major",
						)
						.map(async (item) => {
							try {
								const hints = await migrationLookup.call(
									this.registry,
									item.dependency.ecosystem,
									item.dependency.registryPackageName ??
										item.dependency.packageName,
									item.latestVersion,
									migrationInfo,
								);
								migrationHints.set(item.dependency.packageName, hints);
								for (const warning of hints.warnings ?? [])
									warnings.push(
										`Migration information for ${item.dependency.packageName}: ${warning}`,
									);
							} catch (error) {
								warnings.push(
									`Could not retrieve migration information for ${item.dependency.ecosystem} package "${item.dependency.packageName}": ${String(error)}`,
								);
							}
						}),
				);
			}
			const plannedCandidates = candidates.map((item) => ({
				...item,
				migrationHints: migrationHints.get(item.dependency.packageName),
			}));
			const proposedVersions = new Map(
				dependencies.map((dependency) => [
					dependency.packageName,
					dependency.currentVersion,
				]),
			);
			for (const item of candidates) {
				const updateKind = classifyUpdate(
					item.dependency.currentVersion,
					item.latestVersion,
					item.dependency.ecosystem,
				);
				const canPropose =
					item.dependency.constraintKind !== "pinned" &&
					(!mutate || options.allowMajor || updateKind === "minor");
				if (canPropose)
					proposedVersions.set(item.dependency.packageName, item.latestVersion);
			}
			const blockedPackages = new Set<string>();
			const reportPath = path
				.relative(projectPath, filePath)
				.split(path.sep)
				.join("/");
			if (this.registry.getMetadata) {
				await Promise.all(
					dependencies
						.filter(
							(dependency) => !excludedPackages.has(dependency.packageName),
						)
						.map(async (dependency) => {
							const proposedVersion =
								proposedVersions.get(dependency.packageName) ??
								dependency.currentVersion;
							try {
								const metadata = await this.registry.getMetadata?.(
									dependency.ecosystem,
									dependency.registryPackageName ?? dependency.packageName,
									proposedVersion,
								);
								if (!metadata) return;
								for (const [peerPackageName, requiredRange] of Object.entries(
									metadata.peerDependencies,
								)) {
									const peerVersion = proposedVersions.get(peerPackageName);
									const valid =
										peerVersion !== undefined &&
										semverSatisfies(peerVersion, requiredRange);
									if (valid) continue;
									const issue: CompatibilityIssue = {
										manifestPath: reportPath,
										packageName: dependency.packageName,
										peerPackageName,
										requiredRange,
										currentVersion: dependency.currentVersion,
										proposedVersion: peerVersion,
										message:
											peerVersion === undefined
												? `${dependency.packageName}@${proposedVersion} requires peer ${peerPackageName}@${requiredRange}, but it is not declared`
												: `${dependency.packageName}@${proposedVersion} requires peer ${peerPackageName}@${requiredRange}, but proposed ${peerPackageName}@${peerVersion} is incompatible`,
									};
									compatibility.push(issue);
									warnings.push(
										`Compatibility conflict in ${reportPath}: ${issue.message}`,
									);
									if (compatibilityPolicy === "reject") {
										blockedPackages.add(dependency.packageName);
										if (
											candidates.some(
												(item) =>
													item.dependency.packageName === peerPackageName,
											)
										)
											blockedPackages.add(peerPackageName);
									}
								}
							} catch (error) {
								warnings.push(
									`Could not read peer dependency metadata for ${dependency.ecosystem} package "${dependency.packageName}": ${String(error)}`,
								);
							}
						}),
				);
			}
			const plan = planManifestUpdates(
				reportPath,
				adapter.ecosystem,
				plannedCandidates,
			);
			const report = plan.report;
			let updatedSource = source;
			for (const change of plan.changes) {
				const shouldUpdate =
					mutate &&
					(options.allowMajor || change.update.kind === "minor") &&
					!blockedPackages.has(change.update.packageName);
				if (shouldUpdate) {
					updatedSource = adapter.replace(
						updatedSource,
						change.update,
						change.nextRange,
					);
					changes.push(
						`${report.path}: ${change.update.packageName} ${change.update.currentRange} -> ${change.nextRange}`,
					);
				}
			}
			if (mutate && !options.dryRun && updatedSource !== source) {
				await fs.writeFile(filePath, updatedSource);
				if (options.syncLockfile !== false && adapter.ecosystem !== "docker") {
					const scope = await this.resolveSyncScope(filePath);
					pendingScopes.set(scope.key, scope);
				}
			}
			if (
				options.includeAll ||
				report.minor.length ||
				report.major.length ||
				report.pinned.length
			)
				manifests.push(report);
		}
		await this.installScopes(pendingScopes, projectPath, warnings, options);
		const result: OperationResult = {
			projectPath,
			discoveredManifests: discovery.manifests.length,
			manifests,
			changes,
			warnings,
			cooldownExclusions: cooldownExclusions.sort((a, b) =>
				`${a.manifestPath}:${a.packageName}:${a.version}`.localeCompare(
					`${b.manifestPath}:${b.packageName}:${b.version}`,
				),
			),
			compatibility,
			recommendations: await buildRecommendations(projectPath, compatibility),
		};
		return options.writeLog === false
			? result
			: attachLog(projectPath, mutate ? "update" : "check", result);
	}

	private async resolveSyncScope(manifestPath: string): Promise<LockfileScope> {
		return resolveLockfileScope(manifestPath);
	}

	private async installScopes(
		scopes: Map<string, LockfileScope>,
		projectPath: string,
		warnings: string[],
		options: OperationOptions,
	): Promise<void> {
		const ordered = [...scopes.values()].sort((a, b) =>
			a.key.localeCompare(b.key),
		);
		if (!ordered.length) return;
		options.onProgress?.({
			stage: "install",
			totalFiles: ordered.length,
			processedFiles: 0,
		});
		for (const [index, scope] of ordered.entries()) {
			options.onProgress?.({
				stage: "install",
				totalFiles: ordered.length,
				processedFiles: index,
				message: `${scope.command} ${scope.args.join(" ")}`,
			});
			await runLockfile(scope, projectPath, warnings);
			options.onProgress?.({
				stage: "install",
				totalFiles: ordered.length,
				processedFiles: index + 1,
			});
		}
	}
}

function mergeResults(
	left: OperationResult,
	right: OperationResult,
): OperationResult {
	return {
		projectPath: left.projectPath,
		discoveredManifests: Math.max(
			left.discoveredManifests,
			right.discoveredManifests,
		),
		manifests: [...left.manifests, ...right.manifests],
		changes: [...left.changes, ...right.changes],
		warnings: [...left.warnings, ...right.warnings],
		skippedDockerUpdates: [
			...(left.skippedDockerUpdates ?? []),
			...(right.skippedDockerUpdates ?? []),
		],
		compatibility: [
			...(left.compatibility ?? []),
			...(right.compatibility ?? []),
		],
		recommendations: [
			...(left.recommendations ?? []),
			...(right.recommendations ?? []),
		],
	};
}

async function attachLog(
	projectPath: string,
	command: "check" | "update",
	result: OperationResult,
): Promise<OperationResult> {
	try {
		const logPath = await writeDiagnosticsLog(projectPath, command, result);
		return logPath ? { ...result, logPath } : result;
	} catch (error) {
		return {
			...result,
			warnings: [
				...result.warnings,
				`Could not write diagnostics log: ${String(error)}`,
			],
		};
	}
}

async function writeThrownLog(
	projectPath: string,
	command: "check" | "update",
	error: unknown,
): Promise<string | undefined> {
	try {
		return await writeDiagnosticsLog(projectPath, command, {
			projectPath,
			discoveredManifests: 0,
			manifests: [],
			changes: [],
			warnings: [
				String(error),
				...(error instanceof MajorStrategyRequiredError
					? [
							"To update only a specific package, replace <package> with its name:\n" +
								"  depagent update --major next <package>   # Update only this package to the next major version\n" +
								"  depagent update --major latest <package> # Update only this package to the latest major version",
						]
					: []),
			],
		});
	} catch {
		// Preserve the original operation error when log storage is unavailable.
		return undefined;
	}
}

async function runVerificationCommand(
	command: string,
	projectPath: string,
): Promise<
	Omit<
		VerificationResult,
		"packageName" | "manifestPath" | "rolledBack" | "snapshotPath"
	>
> {
	return new Promise((resolve) => {
		const child = spawn(command, {
			cwd: projectPath,
			shell: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout?.on("data", (chunk: Buffer) => {
			stdout += chunk.toString();
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr += chunk.toString();
		});
		const timer = setTimeout(() => {
			child.kill("SIGTERM");
			resolve({
				command,
				success: false,
				exitCode: null,
				stdout,
				stderr: `${stderr}\nVerification command timed out after 120 seconds.`,
			});
		}, 120_000);
		child.on("error", (error) => {
			clearTimeout(timer);
			resolve({
				command,
				success: false,
				exitCode: null,
				stdout,
				stderr: `${stderr}\n${String(error)}`,
			});
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({
				command,
				success: code === 0,
				exitCode: code,
				stdout,
				stderr,
			});
		});
	});
}
