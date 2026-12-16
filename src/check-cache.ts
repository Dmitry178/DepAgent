import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { OperationResult } from "./types.js";

const CHECK_CACHE_SCHEMA_VERSION = 1 as const;
const CHECK_CACHE_TTL_MS = 600_000;
const CHECK_CACHE_FILE = ".depagent/check.json";

interface CachedManifest {
	path: string;
	hash: string;
}

interface CheckCache {
	schemaVersion: typeof CHECK_CACHE_SCHEMA_VERSION;
	projectRoot: string;
	createdAt: number;
	optionsHash: string;
	manifests: CachedManifest[];
	result: OperationResult;
}

export type CheckCacheStatus =
	"missing" | "invalid" | "expired" | "options-changed" | "files-changed";

export interface CheckCacheRead {
	result: OperationResult | null;
	status?: CheckCacheStatus;
	ageMs?: number;
}

function hash(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function stableJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
	if (value && typeof value === "object") {
		return `{${Object.entries(value as Record<string, unknown>)
			.filter(([, item]) => item !== undefined)
			.sort(([left], [right]) => left.localeCompare(right))
			.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
			.join(",")}}`;
	}
	return JSON.stringify(value);
}

function cachePath(projectRoot: string): string {
	return path.join(projectRoot, CHECK_CACHE_FILE);
}

export function checkCacheOptionsHash(
	projectRoot: string,
	options: Record<string, unknown>,
	configContent: string,
	gitignoreContent: string,
): string {
	return hash(
		stableJson({
			projectRoot,
			options,
			configContent,
			gitignoreContent,
		}),
	);
}

async function fileHash(filePath: string): Promise<string | null> {
	try {
		return hash(await fs.readFile(filePath, "utf8"));
	} catch {
		return null;
	}
}

async function readText(filePath: string): Promise<string> {
	try {
		return await fs.readFile(filePath, "utf8");
	} catch {
		return "";
	}
}

export async function writeCheckCache(
	projectRoot: string,
	optionsHash: string,
	result: OperationResult,
): Promise<void> {
	const root = path.resolve(projectRoot);
	const manifests: CachedManifest[] = [];
	for (const manifest of result.manifests) {
		const relativePath = manifest.path.replaceAll("\\", "/");
		const contentHash = await fileHash(path.join(root, relativePath));
		if (contentHash) manifests.push({ path: relativePath, hash: contentHash });
	}
	const entry: CheckCache = {
		schemaVersion: CHECK_CACHE_SCHEMA_VERSION,
		projectRoot: await fs.realpath(root).catch(() => root),
		createdAt: Date.now(),
		optionsHash,
		manifests,
		result,
	};
	try {
		await fs.mkdir(path.dirname(cachePath(root)), { recursive: true });
		const temporary = `${cachePath(root)}.${process.pid}.tmp`;
		await fs.writeFile(
			temporary,
			`${JSON.stringify(entry, null, 2)}\n`,
			"utf8",
		);
		await fs.rename(temporary, cachePath(root));
	} catch {
		// Check caching is best effort.
	}
}

export async function readFreshCheckCache(
	projectRoot: string,
	optionsHash: string,
): Promise<CheckCacheRead> {
	const root = path.resolve(projectRoot);
	let entry: CheckCache;
	try {
		const value: unknown = JSON.parse(
			await fs.readFile(cachePath(root), "utf8"),
		);
		if (
			!value ||
			typeof value !== "object" ||
			(value as { schemaVersion?: unknown }).schemaVersion !==
				CHECK_CACHE_SCHEMA_VERSION
		)
			return { result: null, status: "invalid" };
		entry = value as CheckCache;
	} catch {
		return { result: null, status: "missing" };
	}
	const ageMs = Date.now() - entry.createdAt;
	if (ageMs < 0 || ageMs > CHECK_CACHE_TTL_MS)
		return { result: null, status: "expired", ageMs };
	const realRoot = await fs.realpath(root).catch(() => root);
	if (
		entry.projectRoot !== realRoot ||
		entry.optionsHash !== optionsHash ||
		!entry.result ||
		!Array.isArray(entry.manifests)
	)
		return { result: null, status: "options-changed", ageMs };
	for (const manifest of entry.manifests) {
		const current = await fileHash(path.join(root, manifest.path));
		if (current !== manifest.hash)
			return { result: null, status: "files-changed", ageMs };
	}
	return { result: entry.result, ageMs };
}

export async function checkCacheInputs(
	projectRoot: string,
	options: Record<string, unknown>,
): Promise<string> {
	const root = path.resolve(projectRoot);
	return checkCacheOptionsHash(
		root,
		options,
		await readText(path.join(root, ".depagent", "config.toml")),
		await readText(path.join(root, ".gitignore")),
	);
}

export function checkCacheRelativePath(): string {
	return CHECK_CACHE_FILE;
}
