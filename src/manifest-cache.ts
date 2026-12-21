import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { adapters } from "./adapters.js";
import {
	discoverManifests,
	ignoredDirectories,
	matchesIgnorePattern,
} from "./discovery.js";
import type {
	CompatibilityPolicy,
	Ecosystem,
	MigrationInfoMode,
	UpdateRule,
	UpdateStrategy,
} from "./types.js";

const CACHE_SCHEMA_VERSION = 1 as const;
const CACHE_TTL_MS = 600_000;
const MANIFEST_NAMES = new Set([
	"package.json",
	"pyproject.toml",
	"go.mod",
	"Cargo.toml",
	"Dockerfile",
	"docker-compose.yml",
	"docker-compose.yaml",
	"compose.yml",
	"compose.yaml",
]);
const CONFIG_PATH = [".depagent", "config.toml"] as const;

function isSupportedManifestName(name: string): boolean {
	return (
		MANIFEST_NAMES.has(name) ||
		name === "Dockerfile" ||
		name.startsWith("Dockerfile.")
	);
}

export type ManifestCacheErrorCode = "CONFIG_INVALID" | "CONFIG_PATH_TRAVERSAL";

export class ManifestConfigurationError extends Error {
	readonly code: ManifestCacheErrorCode;

	constructor(code: ManifestCacheErrorCode, message: string) {
		super(`${code}: ${message}`);
		this.name = "ManifestConfigurationError";
		this.code = code;
	}
}

interface RepositoryConfig {
	manifests?: string[];
	ignore?: string[];
	excludedDirectories?: string[];
	excludedEcosystems?: Ecosystem[];
	excludedPackages?: string[];
	maxDepth?: number;
	rules?: UpdateRule[];
	compatibilityPolicy?: CompatibilityPolicy;
	migrationInfo?: MigrationInfoMode;
	cooldownDays?: number;
}

export interface ManifestDiscoveryOptions {
	projectPath: string;
	maxDepth?: number;
	ignorePatterns: string[];
	excludedDirectories?: string[];
	manifestPaths?: string[];
	noCache?: boolean;
}

export interface CachedManifestInfo {
	relativePath: string;
	ecosystem: Ecosystem;
}

export interface CachedWorkspaceInfo {
	rootPath: string;
	memberPaths: string[];
}

export interface ManifestCacheEntry {
	schemaVersion: typeof CACHE_SCHEMA_VERSION;
	projectRoot: string;
	createdAt: number;
	scanOptionsHash: string;
	gitHead: string | null;
	gitDirtyHash: string | null;
	manifests: CachedManifestInfo[];
	workspaces: CachedWorkspaceInfo[];
	workspaceRootsMtime: Record<string, number>;
}

export interface ManifestDiscoveryResult {
	manifestPaths: string[];
	manifests: CachedManifestInfo[];
	workspaces: CachedWorkspaceInfo[];
	warnings: string[];
}

interface GitState {
	head: string | null;
	dirtyHash: string | null;
	files: string[] | null;
}

function hash(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function stableJson(value: unknown): string {
	return JSON.stringify(value);
}

function normalizeRelative(value: string): string {
	return value.split(path.sep).join("/");
}

function hasGlob(value: string): boolean {
	return /[*?[{]/.test(value);
}

function ecosystemForManifest(filePath: string): Ecosystem | null {
	const adapter = adapters.find((item) => item.canHandle(filePath));
	return adapter?.ecosystem ?? null;
}

function cacheDirectory(): string {
	const override = process.env.DEPAGENT_CACHE_DIR;
	if (override) return override;
	if (process.platform === "win32")
		return path.join(
			process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
			"depagent",
			"Cache",
		);
	if (process.platform === "darwin")
		return path.join(os.homedir(), "Library", "Caches", "depagent");
	return path.join(
		process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"),
		"depagent",
	);
}

async function exists(filePath: string): Promise<boolean> {
	try {
		await fs.access(filePath);
		return true;
	} catch {
		return false;
	}
}

async function readConfig(
	projectRoot: string,
	overrides: ManifestDiscoveryOptions,
): Promise<{
	config: RepositoryConfig;
	configPath: string | null;
	configContent: string;
	warnings: string[];
}> {
	const configPath = path.join(projectRoot, ...CONFIG_PATH);
	const configExists = await exists(configPath);
	if (!configExists)
		return { config: {}, configPath: null, configContent: "", warnings: [] };

	let content: string;
	try {
		content = await fs.readFile(configPath, "utf8");
	} catch (error) {
		throw new ManifestConfigurationError(
			"CONFIG_INVALID",
			`could not read ${path.basename(configPath)}: ${String(error)}`,
		);
	}
	let value: unknown;
	try {
		value = parseToml(content);
	} catch (error) {
		throw new ManifestConfigurationError(
			"CONFIG_INVALID",
			`invalid TOML in ${path.basename(configPath)}: ${String(error)}`,
		);
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new ManifestConfigurationError(
			"CONFIG_INVALID",
			`${path.relative(projectRoot, configPath)} must contain a TOML table`,
		);
	}
	const record = value as Record<string, unknown>;
	const allowed = new Set([
		"manifests",
		"ignore",
		"excluded_directories",
		"excludedDirectories",
		"excluded_ecosystems",
		"excludedEcosystems",
		"excluded_packages",
		"excludedPackages",
		"maxDepth",
		"manifest_paths",
		"ignore_patterns",
		"max_depth",
		"rules",
		"compatibility_policy",
		"compatibilityPolicy",
		"migration_info",
		"migrationInfo",
		"cooldown_days",
		"cooldownDays",
	]);
	if (Object.keys(record).some((key) => !allowed.has(key))) {
		throw new ManifestConfigurationError(
			"CONFIG_INVALID",
			`${path.relative(projectRoot, configPath)} contains an unknown field`,
		);
	}
	const config: RepositoryConfig = {};
	const cooldownDays = record.cooldownDays ?? record.cooldown_days;
	if (cooldownDays !== undefined) {
		if (
			typeof cooldownDays !== "number" ||
			!Number.isInteger(cooldownDays) ||
			cooldownDays < 0
		)
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"cooldown_days must be a non-negative integer",
			);
		config.cooldownDays = cooldownDays;
	}
	const manifests = record.manifests ?? record.manifest_paths;
	if (manifests !== undefined) {
		if (
			!Array.isArray(manifests) ||
			manifests.some(
				(item) => typeof item !== "string" || item.trim().length === 0,
			)
		)
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"manifests must be an array of non-empty strings",
			);
		config.manifests = manifests;
	}
	const ignore = record.ignore ?? record.ignore_patterns;
	if (ignore !== undefined) {
		if (
			!Array.isArray(ignore) ||
			ignore.some(
				(item) => typeof item !== "string" || item.trim().length === 0,
			)
		)
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"ignore must be an array of non-empty strings",
			);
		config.ignore = ignore;
	}
	const excludedDirectories =
		record.excludedDirectories ?? record.excluded_directories;
	if (excludedDirectories !== undefined) {
		if (
			!Array.isArray(excludedDirectories) ||
			excludedDirectories.some(
				(item) => typeof item !== "string" || item.trim().length === 0,
			)
		)
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"excluded_directories must be an array of non-empty strings",
			);
		config.excludedDirectories = excludedDirectories;
	}
	const excludedEcosystems =
		record.excludedEcosystems ?? record.excluded_ecosystems;
	if (excludedEcosystems !== undefined) {
		const supported: Ecosystem[] = ["npm", "pypi", "go", "crates", "docker"];
		if (
			!Array.isArray(excludedEcosystems) ||
			excludedEcosystems.some(
				(item) =>
					typeof item !== "string" || !supported.includes(item as Ecosystem),
			)
		)
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"excluded_ecosystems must be an array of supported ecosystem names",
			);
		config.excludedEcosystems = excludedEcosystems as Ecosystem[];
	}
	const excludedPackages = record.excludedPackages ?? record.excluded_packages;
	if (excludedPackages !== undefined) {
		if (
			!Array.isArray(excludedPackages) ||
			excludedPackages.some(
				(item) => typeof item !== "string" || item.trim().length === 0,
			)
		)
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"excluded_packages must be an array of non-empty strings",
			);
		config.excludedPackages = excludedPackages;
	}
	const maxDepth = record.maxDepth ?? record.max_depth;
	if (maxDepth !== undefined) {
		if (
			typeof maxDepth !== "number" ||
			!Number.isFinite(maxDepth) ||
			!Number.isInteger(maxDepth) ||
			maxDepth < 0
		)
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"maxDepth must be a finite non-negative integer",
			);
		config.maxDepth = maxDepth;
	}
	if ("rules" in record) {
		if (!Array.isArray(record.rules))
			throw new ManifestConfigurationError(
				"CONFIG_INVALID",
				"rules must be an array",
			);
		config.rules = record.rules.flatMap((item) => {
			if (!item || typeof item !== "object") return [];
			const rule = item as Record<string, unknown>;
			const strategy = rule.strategy;
			if (
				typeof rule.manifest_path !== "string" ||
				typeof strategy !== "string" ||
				!["current-major", "next", "latest", "target-major"].includes(strategy)
			)
				throw new ManifestConfigurationError(
					"CONFIG_INVALID",
					"each rule requires manifest_path and a valid strategy",
				);
			const packages = rule.packages;
			if (
				packages !== undefined &&
				(!Array.isArray(packages) ||
					packages.some((item) => typeof item !== "string"))
			)
				throw new ManifestConfigurationError(
					"CONFIG_INVALID",
					"rule packages must be an array of strings",
				);
			const targetMajor = rule.target_major;
			if (
				targetMajor !== undefined &&
				(typeof targetMajor !== "number" ||
					!Number.isInteger(targetMajor) ||
					targetMajor < 0)
			)
				throw new ManifestConfigurationError(
					"CONFIG_INVALID",
					"rule target_major must be a non-negative integer",
				);
			return [
				{
					manifestPath: rule.manifest_path,
					packages: packages as string[] | undefined,
					strategy: strategy as UpdateStrategy,
					targetMajor: targetMajor as number | undefined,
				},
			];
		});
	}
	const warnings: string[] = [];
	const configuredPaths = overrides.manifestPaths ?? config.manifests;
	const pathsToValidate = [
		...(configuredPaths ?? []),
		...(config.rules ?? []).map((rule) => rule.manifestPath),
	];
	if (pathsToValidate.length) {
		for (const relativePath of pathsToValidate) {
			if (path.isAbsolute(relativePath)) {
				throw new ManifestConfigurationError(
					"CONFIG_PATH_TRAVERSAL",
					`manifest path must be relative: ${relativePath}`,
				);
			}
			const resolved = path.resolve(projectRoot, relativePath);
			const relative = path.relative(projectRoot, resolved);
			if (relative.startsWith("..") || path.isAbsolute(relative)) {
				throw new ManifestConfigurationError(
					"CONFIG_PATH_TRAVERSAL",
					`manifest path is outside the project root: ${relativePath}`,
				);
			}
			if (!isSupportedManifestName(path.basename(resolved))) {
				throw new ManifestConfigurationError(
					"CONFIG_INVALID",
					`unsupported manifest name: ${relativePath}`,
				);
			}
			if (!hasGlob(relativePath) && !(await exists(resolved))) {
				warnings.push(
					`Warning: CONFIG_MANIFEST_NOT_FOUND: ${normalizeRelative(relative)}`,
				);
			}
		}
		const compatibilityPolicy =
			record.compatibilityPolicy ?? record.compatibility_policy;
		if (compatibilityPolicy !== undefined) {
			if (compatibilityPolicy !== "warn" && compatibilityPolicy !== "reject")
				throw new ManifestConfigurationError(
					"CONFIG_INVALID",
					"compatibility_policy must be 'warn' or 'reject'",
				);
			config.compatibilityPolicy = compatibilityPolicy;
		}
		const migrationInfo = record.migrationInfo ?? record.migration_info;
		if (migrationInfo !== undefined) {
			if (
				migrationInfo !== "none" &&
				migrationInfo !== "links" &&
				migrationInfo !== "content"
			)
				throw new ManifestConfigurationError(
					"CONFIG_INVALID",
					"migration_info must be 'none', 'links', or 'content'",
				);
			config.migrationInfo = migrationInfo;
		}
	}
	return { config, configPath, configContent: content, warnings };
}

export async function readRepositoryConfig(projectRoot: string): Promise<{
	excludedDirectories?: string[];
	excludedEcosystems?: Ecosystem[];
	excludedPackages?: string[];
	rules?: UpdateRule[];
	compatibilityPolicy?: CompatibilityPolicy;
	migrationInfo?: MigrationInfoMode;
	cooldownDays?: number;
}> {
	return (
		await readConfig(projectRoot, {
			projectPath: projectRoot,
			ignorePatterns: [],
		})
	).config;
}

function parseGitPath(line: string): { status: string; file: string } | null {
	if (line.length < 4) return null;
	const status = line.slice(0, 2);
	const value = line.slice(3);
	const file =
		status.includes("R") && value.includes(" -> ")
			? value.slice(value.lastIndexOf(" -> ") + 4)
			: value;
	return { status, file: normalizeRelative(file) };
}

async function runGit(
	root: string,
	args: string[],
	timeoutMs: number,
): Promise<string | null> {
	return new Promise((resolve) => {
		const child = spawn("git", ["-C", root, ...args], {
			stdio: ["ignore", "pipe", "ignore"],
		});
		let output = "";
		let settled = false;
		const finish = (value: string | null): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(value);
		};
		child.stdout?.on("data", (chunk: Buffer) => {
			output += chunk.toString();
		});
		child.on("error", () => finish(null));
		child.on("close", (code) => finish(code === 0 ? output : null));
		const timer = setTimeout(() => {
			child.kill("SIGTERM");
			finish(null);
		}, timeoutMs);
	});
}

async function gitState(root: string): Promise<GitState> {
	const headOutput = await runGit(root, ["rev-parse", "HEAD"], 2000);
	const statusOutput = await runGit(
		root,
		["status", "--porcelain=v1", "--untracked-files=all", "--ignored"],
		2000,
	);
	if (headOutput === null || statusOutput === null)
		return { head: null, dirtyHash: null, files: null };
	const records = statusOutput
		.split(/\r?\n/)
		.map(parseGitPath)
		.filter((item): item is { status: string; file: string } => item !== null);
	const relevant = records.filter(({ status, file }) => {
		const name = path.basename(file);
		if (name === ".gitignore" || name === "config.toml") return true;
		if (!isSupportedManifestName(name)) return false;
		return /[?DAR!]/.test(status);
	});
	const dirtyHash = hash(
		relevant
			.sort((left, right) =>
				`${left.status}:${left.file}`.localeCompare(
					`${right.status}:${right.file}`,
				),
			)
			.map((item) => `${item.status}:${item.file}`)
			.join("\n"),
	);
	return {
		head: headOutput.trim() || null,
		dirtyHash,
		files: null,
	};
}

async function gitManifestFiles(
	root: string,
	maxDepth: number,
	excludedDirectories: string[],
): Promise<string[] | null> {
	const output = await runGit(
		root,
		["ls-files", "--cached", "--others", "--exclude-standard"],
		2000,
	);
	if (output === null) return null;
	return output
		.split(/\r?\n/)
		.filter(Boolean)
		.map(normalizeRelative)
		.filter((file) => {
			const name = path.basename(file);
			const depth = file.split("/").length - 1;
			return (
				isSupportedManifestName(name) &&
				depth <= maxDepth &&
				!isExcludedDirectory(file, excludedDirectories)
			);
		});
}

function matchesExcludedDirectory(
	relativePath: string,
	pattern: string,
): boolean {
	return (
		matchesIgnorePattern(relativePath, pattern) ||
		matchesIgnorePattern(relativePath, pattern.replace(/\/\*\*$/, ""))
	);
}

function isExcludedDirectory(
	relativePath: string,
	excludedDirectories: string[],
): boolean {
	const segments = relativePath.split("/");
	return segments.some((_, index) =>
		excludedDirectories.some((pattern) =>
			matchesExcludedDirectory(segments.slice(0, index + 1).join("/"), pattern),
		),
	);
}

function effectiveIgnorePatterns(
	config: RepositoryConfig,
	options: ManifestDiscoveryOptions,
): string[] {
	return Array.from(
		new Set([...(config.ignore ?? []), ...options.ignorePatterns]),
	).sort();
}

function workspaceMatches(pattern: string, relativePath: string): boolean {
	return (
		matchesIgnorePattern(relativePath, pattern) ||
		matchesIgnorePattern(relativePath, pattern.replace(/\/\*\*$/, ""))
	);
}

async function resolveWorkspaces(
	root: string,
	manifests: CachedManifestInfo[],
): Promise<CachedWorkspaceInfo[]> {
	const result: CachedWorkspaceInfo[] = [];
	for (const manifest of manifests) {
		if (manifest.ecosystem !== "npm" && manifest.ecosystem !== "crates")
			continue;
		const absolute = path.join(root, manifest.relativePath);
		let source: string;
		try {
			source = await fs.readFile(absolute, "utf8");
		} catch {
			continue;
		}
		const patterns: string[] = [];
		if (manifest.ecosystem === "npm") {
			try {
				const json: unknown = JSON.parse(source);
				if (json && typeof json === "object" && "workspaces" in json) {
					const value = (json as { workspaces?: unknown }).workspaces;
					if (Array.isArray(value))
						patterns.push(
							...value.filter(
								(item): item is string => typeof item === "string",
							),
						);
					else if (value && typeof value === "object" && "packages" in value) {
						const packages = (value as { packages?: unknown }).packages;
						if (Array.isArray(packages))
							patterns.push(
								...packages.filter(
									(item): item is string => typeof item === "string",
								),
							);
					}
				}
			} catch {
				continue;
			}
			const directory = path.posix.dirname(manifest.relativePath);
			const members = manifests
				.filter((candidate) => candidate.relativePath !== manifest.relativePath)
				.filter((candidate) =>
					patterns.some((pattern) =>
						workspaceMatches(
							`${pattern.replace(/\/$/, "")}/package.json`,
							candidate.relativePath.slice(
								directory === "." ? 0 : directory.length + 1,
							),
						),
					),
				)
				.map((candidate) => candidate.relativePath);
			if (members.length)
				result.push({
					rootPath: manifest.relativePath,
					memberPaths: members.sort(),
				});
		} else if (/^\s*\[workspace\]\s*$/m.test(source)) {
			const members = [...source.matchAll(/^\s*members\s*=\s*\[([\s\S]*?)\]/m)]
				.flatMap((match) =>
					[...(match[1] ?? "").matchAll(/"([^"]+)"/g)].map(
						(item) => item[1] ?? "",
					),
				)
				.flatMap((pattern) =>
					manifests
						.filter(
							(candidate) => candidate.relativePath !== manifest.relativePath,
						)
						.filter((candidate) =>
							workspaceMatches(`${pattern}/Cargo.toml`, candidate.relativePath),
						)
						.map((candidate) => candidate.relativePath),
				);
			if (members.length)
				result.push({
					rootPath: manifest.relativePath,
					memberPaths: [...new Set(members)].sort(),
				});
		}
	}
	const pnpm = path.join(root, "pnpm-workspace.yaml");
	if (await exists(pnpm)) {
		const content = await fs.readFile(pnpm, "utf8");
		const patterns = [
			...content.matchAll(/^\s*-\s*["']?([^"'#\s]+)["']?\s*$/gm),
		].map((match) => match[1] ?? "");
		const members = manifests
			.filter((item) => item.relativePath !== "package.json")
			.filter((item) =>
				patterns.some((pattern) =>
					workspaceMatches(`${pattern}/package.json`, item.relativePath),
				),
			)
			.map((item) => item.relativePath);
		if (members.length)
			result.push({
				rootPath: "package.json",
				memberPaths: [...new Set(members)].sort(),
			});
	}
	return result;
}

async function rootMtimes(
	root: string,
	workspaces: CachedWorkspaceInfo[],
): Promise<Record<string, number>> {
	const candidates = new Set<string>([
		"package.json",
		"Cargo.toml",
		"pyproject.toml",
	]);
	for (const workspace of workspaces) candidates.add(workspace.rootPath);
	const result: Record<string, number> = {};
	await Promise.all(
		[...candidates].map(async (relativePath) => {
			try {
				result[relativePath] = (
					await fs.stat(path.join(root, relativePath))
				).mtimeMs;
			} catch {
				// Missing potential roots do not prevent discovery.
			}
		}),
	);
	return result;
}

async function cachePath(projectRoot: string): Promise<string | null> {
	try {
		const realRoot = await fs.realpath(projectRoot);
		return path.join(cacheDirectory(), `${hash(realRoot).slice(0, 32)}.json`);
	} catch {
		return null;
	}
}

async function readCache(filePath: string): Promise<ManifestCacheEntry | null> {
	try {
		const value: unknown = JSON.parse(await fs.readFile(filePath, "utf8"));
		if (
			!value ||
			typeof value !== "object" ||
			(value as { schemaVersion?: unknown }).schemaVersion !==
				CACHE_SCHEMA_VERSION
		)
			return null;
		return value as ManifestCacheEntry;
	} catch {
		return null;
	}
}

async function writeCache(
	filePath: string,
	entry: ManifestCacheEntry,
): Promise<void> {
	try {
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
		await fs.writeFile(
			temporary,
			`${JSON.stringify(entry, null, 2)}\n`,
			"utf8",
		);
		await fs.rename(temporary, filePath);
	} catch {
		// Cache storage is best effort.
	}
}

async function workspaceMtimesMatch(
	root: string,
	entry: ManifestCacheEntry,
): Promise<boolean> {
	const paths = Object.keys(entry.workspaceRootsMtime);
	const values = await Promise.all(
		paths.map(async (relativePath) => {
			try {
				return (await fs.stat(path.join(root, relativePath))).mtimeMs;
			} catch {
				return null;
			}
		}),
	);
	return values.every(
		(value, index) => value === entry.workspaceRootsMtime[paths[index] ?? ""],
	);
}

export async function discoverCachedManifests(
	options: ManifestDiscoveryOptions,
): Promise<ManifestDiscoveryResult> {
	const projectRoot = path.resolve(options.projectPath);
	const loaded = await readConfig(projectRoot, options);
	const maxDepth = options.maxDepth ?? loaded.config.maxDepth ?? 5;
	const ignorePatterns = effectiveIgnorePatterns(loaded.config, options);
	const excludedDirectories = [
		...new Set([
			...(loaded.config.excludedDirectories ?? []),
			...(options.excludedDirectories ?? []),
		]),
	].sort();
	const excludedEcosystems = [
		...new Set(loaded.config.excludedEcosystems ?? []),
	].sort();
	const explicitPaths = options.manifestPaths ?? loaded.config.manifests;
	const scanOptionsHash = hash(
		stableJson({
			maxDepth,
			ignorePatterns,
			excludedDirectories,
			excludedEcosystems,
			configPath: loaded.configPath ? path.basename(loaded.configPath) : null,
			configContent: loaded.configContent,
			gitignore: await (async () => {
				try {
					const stat = await fs.stat(path.join(projectRoot, ".gitignore"));
					return stat.mtimeMs;
				} catch {
					return null;
				}
			})(),
			explicitPaths: explicitPaths ?? null,
		}),
	);
	const cacheFile = await cachePath(projectRoot);
	const git = explicitPaths
		? { head: null, dirtyHash: null, files: null }
		: await gitState(projectRoot);
	const cached =
		cacheFile && !options.noCache ? await readCache(cacheFile) : null;
	const realProjectRoot = await fs
		.realpath(projectRoot)
		.catch(() => projectRoot);
	const cacheBaseValid =
		cached !== null &&
		cached.projectRoot === realProjectRoot &&
		Date.now() - cached.createdAt <= CACHE_TTL_MS &&
		cached.scanOptionsHash === scanOptionsHash &&
		cached.gitHead === git.head &&
		cached.gitDirtyHash === git.dirtyHash &&
		(
			await Promise.all(
				cached.manifests.map(async (manifest) =>
					exists(path.join(projectRoot, manifest.relativePath)),
				),
			)
		).every(Boolean);
	if (cacheBaseValid && cached) {
		if (await workspaceMtimesMatch(projectRoot, cached)) {
			return {
				manifestPaths: cached.manifests.map((manifest) =>
					path.join(projectRoot, manifest.relativePath),
				),
				manifests: cached.manifests,
				workspaces: cached.workspaces,
				warnings: loaded.warnings,
			};
		}
		const workspaces = await resolveWorkspaces(projectRoot, cached.manifests);
		const refreshed: ManifestCacheEntry = {
			...cached,
			createdAt: Date.now(),
			workspaces,
			workspaceRootsMtime: await rootMtimes(projectRoot, workspaces),
		};
		if (cacheFile) await writeCache(cacheFile, refreshed);
		return {
			manifestPaths: cached.manifests.map((manifest) =>
				path.join(projectRoot, manifest.relativePath),
			),
			manifests: cached.manifests,
			workspaces,
			warnings: loaded.warnings,
		};
	}

	let relativePaths: string[];
	if (explicitPaths) {
		relativePaths = [];
		for (const item of explicitPaths) {
			const relative = normalizeRelative(
				path.relative(projectRoot, path.resolve(projectRoot, item)),
			);
			if (await exists(path.join(projectRoot, relative)))
				if (!isExcludedDirectory(relative, excludedDirectories))
					relativePaths.push(relative);
		}
	} else {
		const gitFiles =
			git.files ??
			(await gitManifestFiles(projectRoot, maxDepth, excludedDirectories));
		if (gitFiles) {
			relativePaths = gitFiles.filter(
				(file) =>
					!file.split("/").some((segment) => ignoredDirectories.has(segment)) &&
					!isExcludedDirectory(file, excludedDirectories) &&
					!ignorePatterns.some((pattern) =>
						matchesIgnorePattern(file, pattern),
					),
			);
		} else {
			const files = await discoverManifests(projectRoot, {
				maxDepth,
				ignorePatterns,
				excludedDirectories,
			});
			relativePaths = files.map((file) =>
				normalizeRelative(path.relative(projectRoot, file)),
			);
		}
	}
	relativePaths = [...new Set(relativePaths)].sort();
	const manifests = relativePaths.flatMap((relativePath) => {
		const ecosystem = ecosystemForManifest(
			path.join(projectRoot, relativePath),
		);
		return ecosystem && !excludedEcosystems.includes(ecosystem)
			? [{ relativePath, ecosystem }]
			: [];
	});
	const workspaces = await resolveWorkspaces(projectRoot, manifests);
	const entry: ManifestCacheEntry = {
		schemaVersion: CACHE_SCHEMA_VERSION,
		projectRoot: await fs.realpath(projectRoot).catch(() => projectRoot),
		createdAt: Date.now(),
		scanOptionsHash,
		gitHead: git.head,
		gitDirtyHash: git.dirtyHash,
		manifests,
		workspaces,
		workspaceRootsMtime: await rootMtimes(projectRoot, workspaces),
	};
	if (cacheFile) await writeCache(cacheFile, entry);
	return {
		manifestPaths: manifests.map((manifest) =>
			path.join(projectRoot, manifest.relativePath),
		),
		manifests,
		workspaces,
		warnings: loaded.warnings,
	};
}
