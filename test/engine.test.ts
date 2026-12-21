import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DepAgent } from "../src/engine.js";

describe("dependagent engine", () => {
	it("allows an npm alias to update within its current major under a persistent rule", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-alias-current-major-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{"dependencies":{"typescript-deprecation":"npm:typescript@^6.0.3"}}',
		);
		await fs.mkdir(path.join(root, ".depagent"));
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'[[rules]]\nmanifest_path = "package.json"\npackages = ["typescript-deprecation"]\nstrategy = "current-major"\n',
		);
		const agent = new DepAgent({
			getLatest: async () => "7.1.2",
			getVersions: async () => ["6.0.3", "6.1.0", "7.1.2"],
		});
		const checked = await agent.check({ projectPath: root });
		expect(checked.manifests[0]?.minor[0]?.latestVersion).toBe("6.1.0");
		expect(checked.manifests[0]?.major).toEqual([]);
		await agent.update({
			projectPath: root,
			allowMajor: true,
			majorStrategy: "latest",
			syncLockfile: false,
		});
		expect(await fs.readFile(manifest, "utf8")).toContain(
			"npm:typescript@^6.1.0",
		);
	});

	it("excludes manifest names including npm aliases from checks and updates, even after a cached check", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-excluded-packages-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{"dependencies":{"typescript-deprecation":"npm:typescript@^6.0.3","typescript":"^6.0.3","other":"^1.0.0"}}',
		);
		await fs.mkdir(path.join(root, ".depagent"));
		const calls: string[] = [];
		const agent = new DepAgent({
			getLatest: async (_ecosystem, name) => {
				calls.push(name);
				return name === "typescript" ? "6.1.0" : "1.1.0";
			},
			getMetadata: async (_ecosystem, name) => {
				calls.push(`metadata:${name}`);
				return { peerDependencies: {} };
			},
		});
		await agent.check({ projectPath: root });
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'excluded_packages = ["typescript-deprecation"]\n',
		);
		calls.length = 0;
		const checked = await agent.check({ projectPath: root, includeAll: true });
		expect(checked.manifests[0]?.minor.map((item) => item.packageName)).toEqual(
			["typescript", "other"],
		);
		expect(calls.filter((name) => name === "typescript")).toHaveLength(1);
		expect(calls.filter((name) => name === "metadata:typescript")).toHaveLength(
			1,
		);
		await agent.update({
			projectPath: root,
			allowMajor: true,
			syncLockfile: false,
		});
		const result = await fs.readFile(manifest, "utf8");
		expect(result).toContain(
			'"typescript-deprecation":"npm:typescript@^6.0.3"',
		);
		expect(result).toContain('"typescript":"^6.1.0"');
		expect(result).toContain('"other":"^1.1.0"');
	});

	it("combines one-off exclusions with persistent exclusions and invalidates the check cache", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-exclude-once-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0","beta":"^1.0.0"}}',
		);
		await fs.mkdir(path.join(root, ".depagent"));
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'excluded_packages = ["alpha"]\n',
		);
		const agent = new DepAgent({ getLatest: async () => "1.1.0" });
		await agent.check({ projectPath: root });
		await agent.update({
			projectPath: root,
			excludedPackages: ["beta"],
			syncLockfile: false,
		});
		expect(
			await fs.readFile(path.join(root, "package.json"), "utf8"),
		).toContain('"beta":"^1.0.0"');
	});

	it("does not reuse a cached update plan after persistent exclusions change", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-exclude-config-cache-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{"dependencies":{"alpha":"^1.0.0","beta":"^1.0.0"}}',
		);
		const agent = new DepAgent({ getLatest: async () => "1.1.0" });
		await agent.check({ projectPath: root });
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'excluded_packages = ["alpha"]\n',
		);
		await agent.update({ projectPath: root, syncLockfile: false });
		const result = await fs.readFile(manifest, "utf8");
		expect(result).toContain('"alpha":"^1.0.0"');
		expect(result).toContain('"beta":"^1.1.0"');
	});

	it("rejects malformed package exclusions", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-exclude-invalid-"),
		);
		await fs.mkdir(path.join(root, ".depagent"));
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'excluded_packages = [""]\n',
		);
		await expect(
			new DepAgent().check({ projectPath: root, writeLog: false }),
		).rejects.toThrow(
			"excluded_packages must be an array of non-empty strings",
		);
	});

	it("installs a workspace once after every changed manifest has been written", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-install-workspace-"),
		);
		const bin = path.join(root, "bin");
		await fs.mkdir(bin);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"workspaces":["packages/*"]}',
		);
		for (const name of ["a", "b"]) {
			const dir = path.join(root, "packages", name);
			await fs.mkdir(dir, { recursive: true });
			await fs.writeFile(
				path.join(dir, "package.json"),
				`{"dependencies":{"${name}":"^1.0.0"}}`,
			);
		}
		await fs.writeFile(
			path.join(bin, "npm"),
			'#!/bin/sh\nprintf "%s\\n" "$*" >> calls\ncat packages/a/package.json packages/b/package.json > installed\n',
			{ mode: 0o755 },
		);
		const oldPath = process.env.PATH;
		try {
			process.env.PATH = `${bin}:${oldPath ?? ""}`;
			const progress: string[] = [];
			await new DepAgent({ getLatest: async () => "1.1.0" }).update({
				projectPath: root,
				onProgress: (item) =>
					progress.push(
						`${item.stage}:${item.processedFiles}/${item.totalFiles}`,
					),
			});
			expect(await fs.readFile(path.join(root, "calls"), "utf8")).toBe(
				"install\n",
			);
			const installed = await fs.readFile(path.join(root, "installed"), "utf8");
			expect(installed.match(/\^1\.1\.0/g)).toHaveLength(2);
			expect(progress).toContain("install:1/1");
		} finally {
			process.env.PATH = oldPath;
		}
	});

	it("skips installation and lockfile changes when sync is disabled", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-no-install-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}',
		);
		await fs.writeFile(path.join(root, "package-lock.json"), "unchanged");
		const stages: string[] = [];
		await new DepAgent({ getLatest: async () => "1.1.0" }).update({
			projectPath: root,
			syncLockfile: false,
			onProgress: (item) => stages.push(item.stage),
		});
		expect(
			await fs.readFile(path.join(root, "package.json"), "utf8"),
		).toContain("^1.1.0");
		expect(
			await fs.readFile(path.join(root, "package-lock.json"), "utf8"),
		).toBe("unchanged");
		expect(stages).not.toContain("install");
	});
	it("reports a current-major update before a multi-major update", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-major-check-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"typescript":"^5.9.3"}}\n',
		);
		const registry = {
			getLatest: async () => "7.0.2",
			getVersions: async () => ["5.9.3", "5.9.4", "6.9.0", "7.0.2"],
		};

		const result = await new DepAgent(registry).check({
			projectPath: root,
		});

		expect(
			result.manifests[0]?.minor.map((item) => item.latestVersion),
		).toEqual(["5.9.4"]);
		expect(
			result.manifests[0]?.major.map((item) => item.latestVersion),
		).toEqual(["7.0.2"]);
	});

	it("reports check progress for discovered package files", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-progress-check-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		const progress: Array<{
			totalFiles: number;
			processedFiles: number;
			manifestPath?: string;
		}> = [];

		await new DepAgent({
			getLatest: async () => "1.1.0",
		}).check({
			projectPath: root,
			onProgress: (item) => progress.push(item),
		});

		expect(progress).toEqual([
			{ stage: "scan", totalFiles: 1, processedFiles: 0 },
			{
				stage: "scan",
				totalFiles: 1,
				processedFiles: 1,
				manifestPath: "package.json",
			},
			{ stage: "packages", totalFiles: 1, processedFiles: 0 },
			{ stage: "packages", totalFiles: 1, processedFiles: 1 },
		]);
	});

	it("reuses a fresh check cache and reports update progress", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-update-cache-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		const registry = {
			getLatest: async () => "1.1.0",
		};
		const agent = new DepAgent(registry);
		await agent.check({ projectPath: root });
		const progress: string[] = [];

		await agent.update({
			projectPath: root,
			dryRun: true,
			onProgress: (item) =>
				progress.push(
					`${item.stage}:${item.processedFiles}/${item.totalFiles}`,
				),
		});

		expect(progress).toEqual(["cache:1/1", "update:0/1", "update:1/1"]);
	});

	it("updates minor dependencies while skipping pinned dependencies", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-engine-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{\n  "dependencies": {\n    "alpha": "^1.0.0",\n    "beta": "1.0.0"\n  }\n}\n',
		);
		const registry = {
			getLatest: async (_ecosystem: string, name: string) =>
				name === "alpha" ? "1.2.0" : "2.0.0",
		};
		const result = await new DepAgent(registry).update({
			projectPath: root,
			syncLockfile: false,
		});
		const source = await fs.readFile(manifest, "utf8");
		expect(source).toContain('"alpha": "^1.2.0"');
		expect(source).toContain('"beta": "1.0.0"');
		expect(result.changes).toHaveLength(1);
		expect(result.manifests[0]?.pinned[0]?.packageName).toBe("beta");
	});

	it("does not write files during a dry run", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-dry-run-"),
		);
		const manifest = path.join(root, "package.json");
		const original = '{"dependencies":{"alpha":"^1.0.0"}}\n';
		await fs.writeFile(manifest, original);
		const registry = { getLatest: async () => "1.1.0" };
		const result = await new DepAgent(registry).update({
			projectPath: root,
			dryRun: true,
			syncLockfile: false,
		});
		expect(await fs.readFile(manifest, "utf8")).toBe(original);
		expect(result.changes).toHaveLength(1);
	});

	it("checks Docker updates but skips mutation unless explicitly enabled", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-docker-update-"),
		);
		const manifest = path.join(root, "Dockerfile");
		await fs.writeFile(manifest, "FROM node:20.0.0\n");
		const registry = {
			getLatest: async () => "20.1.0",
		};
		const agent = new DepAgent(registry);
		const skipped = await agent.update({
			projectPath: root,
			syncLockfile: false,
		});
		expect(await fs.readFile(manifest, "utf8")).toBe("FROM node:20.0.0\n");
		expect(skipped.manifests[0]?.minor[0]?.packageName).toBe("node");
		expect(skipped.warnings[0]).toContain(
			"Docker updates were found but skipped",
		);

		await agent.update({
			projectPath: root,
			syncLockfile: false,
			includeDocker: true,
		});
		expect(await fs.readFile(manifest, "utf8")).toBe("FROM node:20.1.0\n");
	});

	it("reuses a fresh check plan during update", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-check-cache-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(manifest, '{"dependencies":{"alpha":"^1.0.0"}}\n');
		let lookups = 0;
		const registry = {
			getLatest: async () => {
				lookups += 1;
				return "1.1.0";
			},
		};
		const agent = new DepAgent(registry);
		await agent.check({ projectPath: root });
		const result = await agent.update({
			projectPath: root,
			syncLockfile: false,
		});

		expect(lookups).toBe(1);
		expect(result.changes).toHaveLength(1);
		expect(await fs.readFile(manifest, "utf8")).toContain('"alpha":"^1.1.0"');
		expect(
			await fs
				.readFile(path.join(root, ".depagent", "check.json"), "utf8")
				.then(() => true),
		).toBe(true);
	});

	it("writes update diagnostics for warnings from a fresh or cached check", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-update-warning-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		const agent = new DepAgent({
			getLatest: async () => {
				throw new Error("registry unavailable");
			},
		});
		for (const options of [{ noCache: true }, {}]) {
			const result = await agent.update({ projectPath: root, ...options });
			expect(result.warnings.join("\n")).toContain("registry unavailable");
			expect(result.logPath).toMatch(/-update(?:-\d+)?\.log$/);
			expect(await fs.readFile(result.logPath ?? "", "utf8")).toContain(
				"registry unavailable",
			);
		}
		const withoutLog = await agent.update({
			projectPath: root,
			writeLog: false,
		});
		expect(withoutLog.logPath).toBeUndefined();
	});

	it("checks and updates npm aliases using their registry names", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "depagent-npm-alias-"),
		);
		const manifest = path.join(root, "package.json");
		const source = JSON.stringify(
			{
				dependencies: {
					compiler: "npm:typescript@^6.0.3",
					scoped: "npm:@scope/lib1.2.3@~1.0.0",
					pinned: "npm:typescript@6.0.3",
				},
			},
			null,
			2,
		);
		await fs.writeFile(manifest, source);
		const lookups: string[] = [];
		const metadata: string[] = [];
		const agent = new DepAgent({
			getLatest: async (_ecosystem, name) => {
				lookups.push(name);
				return name === "typescript" ? "7.0.0" : "1.1.0";
			},
			getVersions: async (_ecosystem, name) =>
				name === "typescript"
					? ["6.0.3", "6.1.0", "7.0.0"]
					: ["1.0.0", "1.1.0"],
			getMetadata: async (_ecosystem, name) => {
				metadata.push(name);
				return { peerDependencies: {} };
			},
		});
		const result = await agent.check({ projectPath: root });
		expect(result.warnings).toEqual([]);
		expect(lookups).toEqual(["typescript", "@scope/lib1.2.3", "typescript"]);
		expect(metadata).toEqual(
			expect.arrayContaining(["typescript", "@scope/lib1.2.3"]),
		);
		await agent.update({ projectPath: root, syncLockfile: false });
		const updated = await fs.readFile(manifest, "utf8");
		expect(updated).toContain('"compiler": "npm:typescript@^6.1.0"');
		expect(updated).toContain('"scoped": "npm:@scope/lib1.2.3@~1.1.0"');
		expect(updated).toContain('"pinned": "npm:typescript@6.0.3"');
		await agent.update({
			projectPath: root,
			packages: ["compiler"],
			allowMajor: true,
			syncLockfile: false,
			noCache: true,
		});
		const majorUpdated = await fs.readFile(manifest, "utf8");
		expect(majorUpdated).toContain('"compiler": "npm:typescript@^7.0.0"');
		expect(majorUpdated).toContain('"pinned": "npm:typescript@6.0.3"');
	});

	it("provides major strategy commands in the error and diagnostics", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-major-help-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		const agent = new DepAgent({ getLatest: async () => "3.0.0" });
		let message = "";
		try {
			await agent.update({
				projectPath: root,
				allowMajor: true,
				syncLockfile: false,
			});
		} catch (error) {
			message = String(error);
		}
		expect(message).toContain("depagent update --major next");
		expect(message).toContain("depagent update --major latest");
		const logs = await fs.readdir(path.join(root, ".depagent", "logs"));
		expect(logs).toHaveLength(1);
		const log = await fs.readFile(
			path.join(root, ".depagent", "logs", logs[0] ?? ""),
			"utf8",
		);
		expect(log).toContain("depagent update --major next <package>");
		expect(log).toContain("depagent update --major latest <package>");
		expect(
			await fs.readFile(path.join(root, "package.json"), "utf8"),
		).toContain("^1.0.0");
	});

	it("reports peer compatibility conflicts without blocking by default", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-peer-warning-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{"dependencies":{"plugin":"^1.0.0","core":"^1.0.0"}}\n',
		);
		const registry = {
			getLatest: async (_ecosystem: string, name: string) =>
				name === "plugin" ? "2.0.0" : "3.0.0",
			getMetadata: async (
				_ecosystem: string,
				name: string,
				_version: string,
			) => ({
				peerDependencies:
					name === "plugin"
						? { core: "^2.0.0" }
						: ({} as Record<string, string>),
			}),
		};

		const result = await new DepAgent(registry).update({
			projectPath: root,
			syncLockfile: false,
			allowMajor: true,
			majorStrategy: "latest",
		});

		expect(result.compatibility).toHaveLength(1);
		expect(
			result.warnings.some((warning) =>
				warning.includes("Compatibility conflict"),
			),
		).toBe(true);
		expect(result.changes).toHaveLength(2);
	});

	it("rejects conflicting updates when compatibility policy is reject", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-peer-reject-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{"dependencies":{"plugin":"^1.0.0","core":"^1.0.0"}}\n',
		);
		const registry = {
			getLatest: async (_ecosystem: string, name: string) =>
				name === "plugin" ? "2.0.0" : "3.0.0",
			getMetadata: async (
				_ecosystem: string,
				name: string,
				_version: string,
			) => ({
				peerDependencies:
					name === "plugin"
						? { core: "^2.0.0" }
						: ({} as Record<string, string>),
			}),
		};

		const result = await new DepAgent(registry).update({
			projectPath: root,
			syncLockfile: false,
			allowMajor: true,
			majorStrategy: "latest",
			compatibilityPolicy: "reject",
		});

		expect(result.compatibility).toHaveLength(1);
		expect(result.changes).toHaveLength(0);
		expect(await fs.readFile(manifest, "utf8")).toContain('"plugin":"^1.0.0"');
	});

	it("only requests migration hints when explicitly enabled", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-migration-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		let lookups = 0;
		const registry = {
			getLatest: async () => "2.0.0",
			getMigrationHints: async () => {
				lookups += 1;
				return {
					repositoryUrl: "https://github.com/acme/alpha",
					releaseUrl: "https://github.com/acme/alpha/releases/tag/v2.0.0",
				};
			},
		};

		const withoutHints = await new DepAgent(registry).check({
			projectPath: root,
			noCache: true,
		});
		expect(lookups).toBe(0);
		expect(withoutHints.manifests[0]?.major[0]?.migrationHints).toBeUndefined();

		const withLinks = await new DepAgent(registry).check({
			projectPath: root,
			noCache: true,
			migrationInfo: "links",
		});
		expect(lookups).toBe(1);
		expect(
			withLinks.manifests[0]?.major[0]?.migrationHints?.releaseUrl,
		).toContain("releases/tag/v2.0.0");
	});

	it("verifies major updates one at a time and removes a successful snapshot", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-verify-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{"dependencies":{"alpha":"^1.0.0","beta":"^1.0.0"}}\n',
		);
		const result = await new DepAgent({
			getLatest: async () => "2.0.0",
		}).update({
			projectPath: root,
			allowMajor: true,
			majorStrategy: "latest",
			syncLockfile: false,
			noCache: true,
			testCommand: 'node -e "process.exit(0)"',
			rollback: true,
		});
		expect(result.verification?.success).toBe(true);
		expect(result.changes).toHaveLength(2);
		expect(await fs.readFile(manifest, "utf8")).toContain('"alpha":"^2.0.0"');
		await expect(
			fs.access(result.verification?.snapshotPath ?? ""),
		).rejects.toThrow();
	});

	it("restores all manifests when verification fails", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-rollback-"),
		);
		const manifest = path.join(root, "package.json");
		const original = '{"dependencies":{"alpha":"^1.0.0","beta":"^1.0.0"}}\n';
		await fs.writeFile(manifest, original);
		const result = await new DepAgent({
			getLatest: async () => "2.0.0",
		}).update({
			projectPath: root,
			allowMajor: true,
			majorStrategy: "latest",
			syncLockfile: false,
			noCache: true,
			testCommand: 'node -e "process.exit(1)"',
			rollback: true,
		});
		expect(result.verification?.success).toBe(false);
		expect(result.verification?.rolledBack).toBe(true);
		expect(await fs.readFile(manifest, "utf8")).toBe(original);
		await expect(
			fs.access(result.verification?.snapshotPath ?? ""),
		).resolves.toBeUndefined();
	});

	it("keeps same-named manifests separate in a monorepository snapshot", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-monorepo-snapshot-"),
		);
		const frontend = path.join(root, "frontend", "package.json");
		const backend = path.join(root, "backend", "package.json");
		await fs.mkdir(path.dirname(frontend), { recursive: true });
		await fs.mkdir(path.dirname(backend), { recursive: true });
		await fs.writeFile(frontend, '{"dependencies":{"alpha":"^1.0.0"}}\n');
		await fs.writeFile(backend, '{"dependencies":{"beta":"^1.0.0"}}\n');
		const result = await new DepAgent({
			getLatest: async () => "2.0.0",
		}).update({
			projectPath: root,
			allowMajor: true,
			majorStrategy: "latest",
			syncLockfile: false,
			noCache: true,
			testCommand: 'node -e "process.exit(1)"',
			rollback: true,
		});
		const snapshotPath = result.verification?.snapshotPath;
		expect(snapshotPath).toBeDefined();
		const metadata = JSON.parse(
			await fs.readFile(path.join(snapshotPath ?? "", "snapshot.json"), "utf8"),
		) as { entries: Array<{ relativePath: string }> };
		expect(metadata.entries.map((entry) => entry.relativePath)).toEqual(
			expect.arrayContaining(["backend/package.json", "frontend/package.json"]),
		);
		expect(await fs.readFile(frontend, "utf8")).toContain('"alpha":"^1.0.0"');
		expect(await fs.readFile(backend, "utf8")).toContain('"beta":"^1.0.0"');
	});

	it("keeps partial progress when rollback is not enabled", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-partial-"),
		);
		const manifest = path.join(root, "package.json");
		await fs.writeFile(
			manifest,
			'{"dependencies":{"alpha":"^1.0.0","beta":"^1.0.0"}}\n',
		);
		const result = await new DepAgent({
			getLatest: async () => "2.0.0",
		}).update({
			projectPath: root,
			allowMajor: true,
			majorStrategy: "latest",
			syncLockfile: false,
			noCache: true,
			testCommand: 'node -e "process.exit(1)"',
		});
		expect(result.verification?.rolledBack).toBe(false);
		const source = await fs.readFile(manifest, "utf8");
		expect(source).toContain('"alpha":"^2.0.0"');
		expect(source).toContain('"beta":"^1.0.0"');
	});

	it("writes registry errors to a persistent diagnostics log", async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "dependagent-logs-"));
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		const result = await new DepAgent({
			getLatest: async () => {
				throw new Error("registry unavailable");
			},
		}).check({ projectPath: root, noCache: true });
		expect(result.logPath).toContain(".depagent/logs/");
		expect(await fs.readFile(result.logPath ?? "", "utf8")).toContain(
			"registry unavailable",
		);
	});
});
