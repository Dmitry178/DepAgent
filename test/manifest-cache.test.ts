import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { discoverCachedManifests } from "../src/manifest-cache.js";

async function project(prefix: string): Promise<string> {
	return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

describe("manifest discovery cache", () => {
	it("discovers manifests and reuses an external cache", async () => {
		const root = await project("dependagent-cache-");
		const cache = await project("dependagent-cache-store-");
		const previous = process.env.DEPAGENT_CACHE_DIR;
		process.env.DEPAGENT_CACHE_DIR = cache;
		try {
			await fs.mkdir(path.join(root, "packages", "app"), { recursive: true });
			await fs.writeFile(
				path.join(root, "packages", "app", "package.json"),
				"{}",
			);
			const first = await discoverCachedManifests({
				projectPath: root,
				ignorePatterns: [],
				noCache: true,
			});
			const second = await discoverCachedManifests({
				projectPath: root,
				ignorePatterns: [],
			});
			expect(first.manifests).toEqual([
				{ relativePath: "packages/app/package.json", ecosystem: "npm" },
			]);
			expect(second.manifests).toEqual(first.manifests);
			expect((await fs.readdir(cache)).length).toBe(1);
		} finally {
			if (previous === undefined) delete process.env.DEPAGENT_CACHE_DIR;
			else process.env.DEPAGENT_CACHE_DIR = previous;
		}
	});

	it("loads explicit manifests and warns for missing paths", async () => {
		const root = await project("dependagent-config-");
		await fs.mkdir(path.join(root, ".depagent"), { recursive: true });
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'manifest_paths = ["package.json", "missing/go.mod"]\n',
		);
		await fs.writeFile(path.join(root, "package.json"), "{}");

		const result = await discoverCachedManifests({
			projectPath: root,
			maxDepth: 5,
			ignorePatterns: [],
			noCache: true,
		});

		expect(result.manifests).toEqual([
			{ relativePath: "package.json", ecosystem: "npm" },
		]);
		expect(result.warnings[0]).toContain("CONFIG_MANIFEST_NOT_FOUND");
	});

	it("loads excluded directories from project configuration", async () => {
		const root = await project("dependagent-excluded-config-");
		await fs.mkdir(path.join(root, ".depagent"), { recursive: true });
		await fs.mkdir(path.join(root, "src"), { recursive: true });
		await fs.mkdir(path.join(root, "generated", "nested"), {
			recursive: true,
		});
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'excluded_directories = ["generated/**"]\n',
		);
		await fs.writeFile(path.join(root, "src", "package.json"), "{}");
		await fs.writeFile(
			path.join(root, "generated", "nested", "package.json"),
			"{}",
		);

		const result = await discoverCachedManifests({
			projectPath: root,
			ignorePatterns: [],
			noCache: true,
		});

		expect(result.manifests).toEqual([
			{ relativePath: "src/package.json", ecosystem: "npm" },
		]);
	});

	it("loads excluded ecosystems from project configuration", async () => {
		const root = await project("dependagent-excluded-ecosystem-");
		await fs.mkdir(path.join(root, ".depagent"), { recursive: true });
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'excluded_ecosystems = ["docker"]\n',
		);
		await fs.writeFile(path.join(root, "Dockerfile"), "FROM node:20.0.0\n");
		await fs.writeFile(path.join(root, "package.json"), "{}");

		const result = await discoverCachedManifests({
			projectPath: root,
			ignorePatterns: [],
			noCache: true,
		});

		expect(result.manifests).toEqual([
			{ relativePath: "package.json", ecosystem: "npm" },
		]);
	});

	it("rejects invalid configuration and path traversal", async () => {
		const invalidRoot = await project("dependagent-invalid-config-");
		await fs.mkdir(path.join(invalidRoot, ".depagent"), { recursive: true });
		await fs.writeFile(path.join(invalidRoot, ".depagent", "config.toml"), "{");
		await expect(
			discoverCachedManifests({
				projectPath: invalidRoot,
				ignorePatterns: [],
			}),
		).rejects.toMatchObject({
			code: "CONFIG_INVALID",
		});

		const traversalRoot = await project("dependagent-traversal-");
		await fs.mkdir(path.join(traversalRoot, ".depagent"), { recursive: true });
		await fs.writeFile(
			path.join(traversalRoot, ".depagent", "config.toml"),
			'manifest_paths = ["../package.json"]\n',
		);
		await expect(
			discoverCachedManifests({
				projectPath: traversalRoot,
				ignorePatterns: [],
			}),
		).rejects.toMatchObject({
			code: "CONFIG_PATH_TRAVERSAL",
		});
	});

	it("resolves cached npm workspace topology", async () => {
		const root = await project("dependagent-workspace-cache-");
		await fs.mkdir(path.join(root, "packages", "one"), { recursive: true });
		await fs.mkdir(path.join(root, "packages", "two"), { recursive: true });
		await fs.writeFile(
			path.join(root, "package.json"),
			JSON.stringify({ workspaces: ["packages/*"] }),
		);
		await fs.writeFile(
			path.join(root, "packages", "one", "package.json"),
			"{}",
		);
		await fs.writeFile(
			path.join(root, "packages", "two", "package.json"),
			"{}",
		);

		const result = await discoverCachedManifests({
			projectPath: root,
			ignorePatterns: [],
			noCache: true,
		});

		expect(result.workspaces).toEqual([
			{
				rootPath: "package.json",
				memberPaths: ["packages/one/package.json", "packages/two/package.json"],
			},
		]);
	});

	it("scans the synthetic discovery workload without returning unrelated files", async () => {
		const root = await project("dependagent-performance-");
		await Promise.all(
			Array.from({ length: 500 }, async (_, directoryIndex) => {
				const directory = path.join(root, `directory-${directoryIndex}`);
				await fs.mkdir(directory, { recursive: true });
				await Promise.all(
					Array.from({ length: 10 }, async (_, fileIndex) => {
						const fileName =
							fileIndex === 0 && directoryIndex < 20
								? "package.json"
								: `file-${fileIndex}.txt`;
						await fs.writeFile(path.join(directory, fileName), "{}");
					}),
				);
			}),
		);

		const started = performance.now();
		const result = await discoverCachedManifests({
			projectPath: root,
			ignorePatterns: [],
			noCache: true,
		});
		const elapsed = performance.now() - started;

		expect(result.manifests).toHaveLength(20);
		// Shared CI runners vary in load; guard against severe regressions rather
		// than enforcing a benchmark-level latency in a correctness test.
		expect(elapsed).toBeLessThan(2000);
	});
});
