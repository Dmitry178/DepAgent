import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { exitCodeForResult, runCli } from "../src/cli.js";
import { DepAgent } from "../src/engine.js";
import { createMcpServer } from "../src/mcp.js";
import { RegistryService } from "../src/registries.js";
import type { OperationResult } from "../src/types.js";

function emptyResult(
	overrides: Partial<OperationResult> = {},
): OperationResult {
	return {
		projectPath: "/tmp/project",
		discoveredManifests: 1,
		manifests: [],
		changes: [],
		warnings: [],
		...overrides,
	};
}

describe("interfaces", () => {
	it("prints version information on two lines", async () => {
		const output = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runCli(["node", "depagent", "-V"]);
			expect(output).toHaveBeenCalledWith(
				expect.stringMatching(
					/^DepAgent \S+, \(c\) 2026, Dmitry Odegov\nhttps:\/\/github\.com\/Dmitry178\/DepAgent$/,
				),
			);
		} finally {
			output.mockRestore();
		}
	});

	it("prints detailed help for root help flags", async () => {
		const output = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runCli(["node", "depagent", "help"]);
			const detailedHelp = output.mock.calls.flat().join("\n");
			expect(detailedHelp).toContain("Usage: depagent update");
			const sections = detailedHelp.split("\nUsage: ");
			expect(sections[0]).not.toContain("--format");
			expect(sections[0]).not.toContain("--json");
			for (const command of ["check", "update"]) {
				const section = sections.find((part) =>
					part.startsWith(`depagent ${command} `),
				);
				expect(section).toContain("--format <format>");
				expect(section).toContain("--json");
			}
			for (const flag of ["-h", "--help"]) {
				output.mockClear();
				await runCli(["node", "depagent", flag]);
				expect(output.mock.calls.flat().join("\n")).toBe(detailedHelp);
			}
		} finally {
			output.mockRestore();
		}
	});

	it("does not list command-specific output options in the short help", async () => {
		const stdout = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		const output = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runCli(["node", "depagent"]);
			const help = stdout.mock.calls.map(([chunk]) => String(chunk)).join("");
			expect(help).not.toContain("--format");
			expect(help).not.toContain("--json");
		} finally {
			stdout.mockRestore();
			output.mockRestore();
		}
	});

	it("shows update commands only for actionable text check results", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-check-hints-"),
		);
		const output = vi.spyOn(console, "log").mockImplementation(() => {});
		const check = vi.spyOn(DepAgent.prototype, "check").mockResolvedValue(
			emptyResult({
				manifests: [
					{
						path: "package.json",
						ecosystem: "npm",
						minor: [],
						pinned: [],
						major: [
							{
								manifestPath: "package.json",
								ecosystem: "npm",
								packageName: "alpha",
								currentRange: "^1.0.0",
								currentVersion: "1.0.0",
								constraintKind: "range",
								latestVersion: "3.0.0",
								kind: "major",
							},
						],
					},
				],
			}),
		);
		try {
			await runCli(["node", "depagent", "init", "--path", root]);
			output.mockClear();
			await runCli(["node", "depagent", "check", root, "--no-index"]);
			const text = output.mock.calls.flat().join("\n");
			expect(text).toContain("depagent update ");
			expect(text).toContain("depagent update --major next");
			expect(text).toContain("depagent update --major latest");
			output.mockClear();
			await runCli(["node", "depagent", "check", root, "--no-index", "--json"]);
			expect(output.mock.calls.flat().join("\n")).not.toContain(
				"depagent update",
			);
			output.mockClear();
			check.mockResolvedValue(emptyResult());
			await runCli(["node", "depagent", "check", root, "--no-index"]);
			expect(output.mock.calls.flat().join("\n")).not.toContain(
				"depagent update",
			);
		} finally {
			check.mockRestore();
			output.mockRestore();
		}
	});
	it("shows cache bypass options only in text output", async () => {
		const output = vi.spyOn(console, "log").mockImplementation(() => {});
		const update = vi
			.spyOn(DepAgent.prototype, "update")
			.mockImplementation(async (options) => {
				options?.onProgress?.({
					stage: "cache",
					totalFiles: 1,
					processedFiles: 1,
				});
				return emptyResult();
			});
		try {
			await runCli(["node", "depagent", "update", "--no-index"]);
			expect(output.mock.calls.flat().join("\n")).toContain(
				"Using fresh .depagent/check.json; skipped scanning.\n" +
					"  depagent update --force     # Run a fresh dependency check\n" +
					"  depagent update --no-cache  # Also bypass the discovery cache",
			);
			output.mockClear();
			await runCli(["node", "depagent", "update", "--no-index", "--json"]);
			expect(output.mock.calls.flat().join("\n")).not.toContain(
				"depagent update --force",
			);
		} finally {
			update.mockRestore();
			output.mockRestore();
		}
	});

	it("prints installation commands without an installation progress bar", async () => {
		const output: string[] = [];
		const stdout = vi
			.spyOn(process.stdout, "write")
			.mockImplementation((chunk) => {
				output.push(String(chunk));
				return true;
			});
		const log = vi
			.spyOn(console, "log")
			.mockImplementation((...args: unknown[]) => {
				output.push(`${args.join(" ")}\n`);
			});
		const update = vi
			.spyOn(DepAgent.prototype, "update")
			.mockImplementation(async (options) => {
				const progress = options?.onProgress;
				progress?.({ stage: "packages", totalFiles: 1, processedFiles: 1 });
				progress?.({ stage: "update", totalFiles: 1, processedFiles: 1 });
				progress?.({ stage: "install", totalFiles: 2, processedFiles: 0 });
				progress?.({
					stage: "install",
					totalFiles: 2,
					processedFiles: 0,
					message: "npm install",
				});
				progress?.({ stage: "install", totalFiles: 2, processedFiles: 1 });
				progress?.({
					stage: "install",
					totalFiles: 2,
					processedFiles: 1,
					message: "pnpm install",
				});
				progress?.({ stage: "install", totalFiles: 2, processedFiles: 2 });
				return emptyResult();
			});
		try {
			await runCli(["node", "depagent", "update", "--no-index"]);
			const text = output.join("");
			expect(text).toContain("100%\n\nUpdating dependencies...");
			expect(text).toContain("100%\n\nInstalling dependencies...");
			expect(text).toContain(
				"Installing dependencies...\nRunning: npm install\nRunning: pnpm install\n",
			);
			expect(text.split("Installing dependencies...")[1]).not.toContain(
				"Progress:",
			);
		} finally {
			stdout.mockRestore();
			log.mockRestore();
			update.mockRestore();
		}
	});
	it("prints update warnings even when diagnostics cannot be written", async () => {
		const update = vi.spyOn(DepAgent.prototype, "update").mockResolvedValue(
			emptyResult({
				warnings: [
					"Could not fetch alpha",
					"Could not write diagnostics log: access denied",
				],
			}),
		);
		const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
		const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await runCli(["node", "depagent", "update", "--no-index"]);
			expect(stdout.mock.calls.flat().join("\n")).toContain(
				"No dependency updates reported",
			);
			expect(stderr.mock.calls.flat().join("\n")).toContain(
				"Could not fetch alpha",
			);
			expect(stderr.mock.calls.flat().join("\n")).toContain("access denied");
		} finally {
			update.mockRestore();
			stdout.mockRestore();
			stderr.mockRestore();
		}
	});

	it("summarizes logged warnings in check and update text while retaining JSON details", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-cli-logged-warnings-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0","beta":"^1.0.0"}}',
		);
		const latest = vi
			.spyOn(RegistryService.prototype, "getLatest")
			.mockRejectedValue(new Error("network timeout"));
		const metadata = vi
			.spyOn(RegistryService.prototype, "getMetadata")
			.mockResolvedValue({ peerDependencies: {} });
		const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
		const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
		const progress = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		try {
			await runCli(["node", "depagent", "init", "--path", root]);
			for (const command of ["check", "update"]) {
				stdout.mockClear();
				stderr.mockClear();
				await runCli(
					command === "check"
						? ["node", "depagent", command, root, "--no-index"]
						: ["node", "depagent", command, "--path", root, "--no-index"],
				);
				const output = stdout.mock.calls.flat().join("\n");
				const errors = stderr.mock.calls.flat().join("\n");
				expect(output).toContain("No dependency updates reported");
				expect(errors).toContain("Completed with 2 warning(s) or error(s).");
				expect(errors).not.toContain("Could not check npm package");
				const logPath = errors.match(/(\/[^\s]+\.log)/)?.[1];
				expect(logPath).toBeDefined();
				const log = await fs.readFile(logPath ?? "", "utf8");
				expect(log).toContain('Could not check npm package "alpha"');
				expect(log).toContain('Could not check npm package "beta"');
				expect(log).toContain("network timeout");
			}
			stdout.mockClear();
			await runCli(["node", "depagent", "check", root, "--no-index", "--json"]);
			const json: unknown = JSON.parse(stdout.mock.calls.flat().join("\n"));
			expect(JSON.stringify(json)).toContain("Could not check npm package");
			expect(JSON.stringify(json)).toContain("network timeout");
		} finally {
			latest.mockRestore();
			metadata.mockRestore();
			stdout.mockRestore();
			stderr.mockRestore();
			progress.mockRestore();
		}
	});
	it("parses major strategy shorthand and preserves package selection", async () => {
		const update = vi
			.spyOn(DepAgent.prototype, "update")
			.mockResolvedValue(emptyResult());
		const output = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runCli([
				"node",
				"depagent",
				"update",
				"--major",
				"next",
				"alpha",
				"--no-index",
			]);
			expect(update).toHaveBeenLastCalledWith(
				expect.objectContaining({
					allowMajor: true,
					majorStrategy: "next",
					packages: ["alpha"],
				}),
			);
			await runCli([
				"node",
				"depagent",
				"update",
				"--major",
				"latest",
				"--no-index",
			]);
			expect(update).toHaveBeenLastCalledWith(
				expect.objectContaining({
					majorStrategy: "latest",
					packages: [],
				}),
			);
			await runCli([
				"node",
				"depagent",
				"update",
				"--major",
				"alpha",
				"--no-index",
			]);
			expect(update).toHaveBeenLastCalledWith(
				expect.objectContaining({
					majorStrategy: undefined,
					packages: ["alpha"],
				}),
			);
		} finally {
			update.mockRestore();
			output.mockRestore();
		}
	});
	it("returns the documented CLI exit codes", () => {
		expect(exitCodeForResult("check", emptyResult())).toBe(0);
		expect(
			exitCodeForResult("check", emptyResult({ discoveredManifests: 0 })),
		).toBe(2);
		expect(
			exitCodeForResult(
				"check",
				emptyResult({
					manifests: [
						{
							path: "package.json",
							ecosystem: "npm",
							minor: [],
							major: [],
							pinned: [
								{
									manifestPath: "package.json",
									ecosystem: "npm",
									packageName: "example",
									currentRange: "1.0.0",
									currentVersion: "1.0.0",
									constraintKind: "pinned",
									latestVersion: "1.1.0",
									kind: "minor",
								},
							],
						},
					],
				}),
			),
		).toBe(3);
		expect(
			exitCodeForResult("update", emptyResult({ warnings: ["warning"] })),
		).toBe(0);
	});

	it("requires initialization before CLI checks", async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "dependagent-cli-"));
		await expect(
			runCli(["node", "depagent", "check", root, "--no-cache"]),
		).rejects.toThrow("depagent init");
	});

	it("registers all MCP tools with refresh cache schemas", async () => {
		const server = createMcpServer();
		const client = new Client({ name: "test-client", version: "1.0.0" });
		const [clientTransport, serverTransport] =
			InMemoryTransport.createLinkedPair();
		await Promise.all([
			server.connect(serverTransport),
			client.connect(clientTransport),
		]);
		try {
			const result = await client.listTools();
			expect(result.tools.map((tool) => tool.name)).toEqual([
				"index_dependencies",
				"check_dependencies",
				"update_minor_dependencies",
				"fix_compatibility",
				"update_major_dependencies",
			]);
			const check = result.tools.find(
				(tool) => tool.name === "check_dependencies",
			);
			expect(check?.inputSchema.properties?.refreshCache).toBeDefined();
			expect(check?.inputSchema.properties?.includeAll).toBeDefined();
			expect(check?.inputSchema.properties?.refreshIndex).toBeDefined();
			expect(check?.inputSchema.properties?.excludedPackages).toBeDefined();
			expect(
				JSON.stringify(check?.inputSchema.properties?.excludedPackages),
			).toContain("current-major");
			expect(JSON.stringify(check?.inputSchema.properties?.rules)).toContain(
				"replace the configured rules",
			);
			const major = result.tools.find(
				(tool) => tool.name === "update_major_dependencies",
			);
			expect(major?.inputSchema.properties?.confirmMajor).toBeDefined();
			expect(major?.inputSchema.properties?.majorStrategy).toBeDefined();
			expect(major?.inputSchema.properties?.includeAll).toBeDefined();
			expect(major?.inputSchema.properties?.refreshIndex).toBeDefined();
			expect(major?.inputSchema.properties?.strategy).toBeDefined();
			expect(major?.inputSchema.properties?.targetMajor).toBeDefined();
			expect(major?.inputSchema.properties?.rules).toBeDefined();
			expect(major?.inputSchema.properties?.excludedPackages).toBeDefined();
			const previewRoot = await fs.mkdtemp(
				path.join(os.tmpdir(), "dependagent-mcp-preview-"),
			);
			const response = await client.callTool({
				name: "update_major_dependencies",
				arguments: { projectPath: previewRoot },
			});
			expect(response.isError).toBe(true);
			expect(JSON.stringify(response.content)).toContain(
				"MAJOR_CONFIRMATION_REQUIRED",
			);
		} finally {
			await client.close();
			await server.close();
		}
	});

	it("honors persistent and one-off exclusions through MCP check and update", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-mcp-exclude-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alias":"npm:typescript@^6.0.3","other":"^1.0.0"}}',
		);
		await fs.mkdir(path.join(root, ".depagent"));
		await fs.writeFile(
			path.join(root, ".depagent", "config.toml"),
			'excluded_packages = ["alias"]\n',
		);
		const latest = vi
			.spyOn(RegistryService.prototype, "getLatest")
			.mockResolvedValue("1.1.0");
		const metadata = vi
			.spyOn(RegistryService.prototype, "getMetadata")
			.mockResolvedValue({ peerDependencies: {} });
		const server = createMcpServer();
		const client = new Client({ name: "test-client", version: "1.0.0" });
		const [clientTransport, serverTransport] =
			InMemoryTransport.createLinkedPair();
		await Promise.all([
			server.connect(serverTransport),
			client.connect(clientTransport),
		]);
		try {
			for (const name of [
				"check_dependencies",
				"update_minor_dependencies",
				"update_major_dependencies",
			]) {
				const response = await client.callTool({
					name,
					arguments: {
						projectPath: root,
						excludedPackages: ["other"],
						confirmMajor: true,
						syncLockfile: false,
					},
				});
				expect(response.isError).not.toBe(true);
				expect(JSON.stringify(response.content)).not.toContain("alias");
				expect(JSON.stringify(response.content)).not.toContain("other");
			}
			expect(latest).not.toHaveBeenCalled();
			expect(metadata).not.toHaveBeenCalled();
			expect(
				await fs.readFile(path.join(root, "package.json"), "utf8"),
			).toContain("npm:typescript@^6.0.3");
		} finally {
			await client.close();
			await server.close();
			latest.mockRestore();
			metadata.mockRestore();
		}
	});

	it("updates manifests in a polyglot monorepository fixture", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-monorepo-"),
		);
		await fs.mkdir(path.join(root, "frontend"), { recursive: true });
		await fs.mkdir(path.join(root, "backend"), { recursive: true });
		await fs.writeFile(
			path.join(root, "frontend", "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		await fs.writeFile(
			path.join(root, "backend", "pyproject.toml"),
			'[tool.poetry.dependencies]\nbeta = "^1.0.0"\n',
		);
		const registry = {
			getLatest: async (_ecosystem: string, name: string) =>
				name === "alpha" ? "1.1.0" : "1.2.0",
		};

		const result = await new DepAgent(registry).update({
			projectPath: root,
			syncLockfile: false,
			noCache: true,
		});

		expect(result.discoveredManifests).toBe(2);
		expect(result.changes).toHaveLength(2);
		expect(result.manifests.map((manifest) => manifest.path)).toEqual([
			"backend/pyproject.toml",
			"frontend/package.json",
		]);
		expect(
			await fs.readFile(path.join(root, "frontend", "package.json"), "utf8"),
		).toContain('"alpha":"^1.1.0"');
		expect(
			await fs.readFile(path.join(root, "backend", "pyproject.toml"), "utf8"),
		).toContain('beta = "^1.2.0"');
	});

	it("omits unchanged manifests by default and includes them with includeAll", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-output-scope-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"alpha":"^1.0.0"}}\n',
		);
		const registry = { getLatest: async () => "1.0.0" };

		const compact = await new DepAgent(registry).check({
			projectPath: root,
			noCache: true,
		});
		const expanded = await new DepAgent(registry).check({
			projectPath: root,
			noCache: true,
			includeAll: true,
		});

		expect(compact.manifests).toHaveLength(0);
		expect(expanded.manifests.map((manifest) => manifest.path)).toEqual([
			"package.json",
		]);
	});

	it("supports stepping a major update to the next available major", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-major-step-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"typescript":"^5.0.0"}}\n',
		);
		const registry = {
			getLatest: async () => "7.2.1",
			getVersions: async () => ["5.0.0", "6.19.0", "7.2.1"],
		};

		const result = await new DepAgent(registry).update({
			projectPath: root,
			allowMajor: true,
			majorStrategy: "next",
			syncLockfile: false,
			noCache: true,
		});

		expect(result.changes).toContain(
			"package.json: typescript ^5.0.0 -> ^6.19.0",
		);
		expect(result.manifests[0]?.major[0]?.majorPath).toBe("stepped");
		expect(result.manifests[0]?.major[0]?.majorGap).toBe(1);
	});

	it("supports different strategies for packages in different manifests", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-mixed-strategies-"),
		);
		await fs.mkdir(path.join(root, "android"), { recursive: true });
		await fs.mkdir(path.join(root, "web"), { recursive: true });
		await fs.writeFile(
			path.join(root, "android", "package.json"),
			'{"dependencies":{"typescript":"^6.0.3"}}\n',
		);
		await fs.writeFile(
			path.join(root, "web", "package.json"),
			'{"dependencies":{"typescript":"^5.9.3"}}\n',
		);
		const registry = {
			getLatest: async () => "7.0.2",
			getVersions: async () => ["5.9.3", "6.9.0", "7.0.2"],
		};

		const result = await new DepAgent(registry).update({
			projectPath: root,
			allowMajor: true,
			rules: [
				{
					manifestPath: "android/package.json",
					packages: ["typescript"],
					strategy: "current-major",
				},
				{
					manifestPath: "web/package.json",
					packages: ["typescript"],
					strategy: "target-major",
					targetMajor: 6,
				},
			],
			syncLockfile: false,
			noCache: true,
		});

		expect(result.changes).toEqual([
			"android/package.json: typescript ^6.0.3 -> ^6.9.0",
			"web/package.json: typescript ^5.9.3 -> ^6.9.0",
		]);
		expect(result.manifests[0]?.minor[0]?.strategy).toBe("current-major");
		expect(result.manifests[1]?.major[0]?.strategy).toBe("target-major");
	});

	it("requires a strategy for a multi-major update", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-major-choice-"),
		);
		await fs.writeFile(
			path.join(root, "package.json"),
			'{"dependencies":{"typescript":"^5.0.0"}}\n',
		);

		await expect(
			new DepAgent({
				getLatest: async () => "7.2.1",
			}).update({
				projectPath: root,
				allowMajor: true,
				syncLockfile: false,
				noCache: true,
			}),
		).rejects.toMatchObject({ code: "MAJOR_STRATEGY_REQUIRED" });
	});

	it("treats Go zero-major minor-line changes as major updates", async () => {
		const root = await fs.mkdtemp(
			path.join(os.tmpdir(), "dependagent-go-major-"),
		);
		await fs.writeFile(
			path.join(root, "go.mod"),
			"module example.com/app\n\nrequire golang.org/x/crypto v0.38.0\n",
		);
		const registry = {
			getLatest: async () => "v0.59.0",
			getVersions: async () => ["v0.38.0", "v0.39.4", "v0.59.0"],
		};

		const result = await new DepAgent(registry).update({
			projectPath: root,
			allowMajor: true,
			majorStrategy: "next",
			syncLockfile: false,
			noCache: true,
		});

		expect(result.changes).toContain(
			"go.mod: golang.org/x/crypto v0.38.0 -> v0.39.4",
		);
		expect(result.manifests[0]?.major[0]?.majorPath).toBe("stepped");
	});
});
