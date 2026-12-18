import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	npmVulnerabilitySummary,
	resolveLockfileScope,
	runLockfile,
} from "../src/lockfiles.js";
import { writeDiagnosticsLog } from "../src/logs.js";
import { machineReadableResult } from "../src/output.js";

async function temporaryProject(prefix: string): Promise<string> {
	return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

describe("lockfile scopes", () => {
	it("recognizes npm vulnerability summaries without reporting zero", () => {
		expect(
			npmVulnerabilitySummary("3 vulnerabilities (1 moderate, 2 high)"),
		).toBe("3 vulnerabilities (1 moderate, 2 high)");
		expect(
			npmVulnerabilitySummary("\u001b[31mfound 1 vulnerability\u001b[0m."),
		).toBe("found 1 vulnerability");
		expect(npmVulnerabilitySummary("found 0 vulnerabilities")).toBeUndefined();
		expect(
			npmVulnerabilitySummary("run npm audit for details"),
		).toBeUndefined();
	});

	it("records npm vulnerability warnings in diagnostics and logs", async () => {
		const root = await temporaryProject("dependagent-audit-");
		const bin = path.join(root, "bin");
		await fs.mkdir(bin);
		await fs.writeFile(
			path.join(bin, "npm"),
			"#!/bin/sh\nprintf '3 vulnerabilities (1 moderate, 2 high)\\n'\n",
			{ mode: 0o755 },
		);
		const originalPath = process.env.PATH;
		const warnings: string[] = [];
		try {
			process.env.PATH = `${bin}${path.delimiter}${originalPath ?? ""}`;
			await runLockfile(
				{ key: root, cwd: root, command: "npm", args: ["install"] },
				root,
				warnings,
			);
		} finally {
			if (originalPath === undefined) delete process.env.PATH;
			else process.env.PATH = originalPath;
		}
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("3 vulnerabilities (1 moderate, 2 high)");
		expect(warnings[0]).toContain("npm audit fix");
		const result = {
			projectPath: root,
			discoveredManifests: 1,
			manifests: [],
			changes: [],
			warnings,
		};
		const output = machineReadableResult("update", result, 0);
		expect(output.summary.warnings).toBe(1);
		expect(output.status).toBe("completed-with-warnings");
		const log = await writeDiagnosticsLog(root, "update", result);
		expect(log).toBeDefined();
		expect(await fs.readFile(log ?? "", "utf8")).toContain(warnings[0]);
	});

	it("resolves a pnpm workspace once at its root", async () => {
		const root = await temporaryProject("dependagent-pnpm-");
		const manifest = path.join(root, "apps", "web", "package.json");
		await fs.mkdir(path.dirname(manifest), { recursive: true });
		await fs.writeFile(
			path.join(root, "pnpm-workspace.yaml"),
			"packages:\n  - apps/*\n",
		);
		await fs.writeFile(manifest, "{}");

		const scope = await resolveLockfileScope(manifest);

		expect(scope).toEqual({
			key: root,
			cwd: root,
			command: "pnpm",
			args: ["install"],
		});
	});

	it("resolves npm workspaces and lockfiles at the workspace root", async () => {
		const root = await temporaryProject("dependagent-npm-");
		const manifest = path.join(root, "packages", "core", "package.json");
		await fs.mkdir(path.dirname(manifest), { recursive: true });
		await fs.writeFile(
			path.join(root, "package.json"),
			JSON.stringify({ workspaces: ["packages/*"] }),
		);
		await fs.writeFile(path.join(root, "package-lock.json"), "{}");
		await fs.writeFile(manifest, "{}");

		const scope = await resolveLockfileScope(manifest);

		expect(scope.command).toBe("npm");
		expect(scope.args).toEqual(["install"]);
		expect(scope.cwd).toBe(root);
	});

	it("resolves Cargo workspace members at the workspace root", async () => {
		const root = await temporaryProject("dependagent-cargo-");
		const manifest = path.join(root, "crates", "app", "Cargo.toml");
		await fs.mkdir(path.dirname(manifest), { recursive: true });
		await fs.writeFile(
			path.join(root, "Cargo.toml"),
			'[workspace]\nmembers = ["crates/app"]\n',
		);
		await fs.writeFile(manifest, '[package]\nname = "app"\n');

		const scope = await resolveLockfileScope(manifest);

		expect(scope.command).toBe("cargo");
		expect(scope.args).toEqual(["fetch"]);
		expect(scope.cwd).toBe(root);
	});

	it("selects Poetry, uv, and Go runners for isolated projects", async () => {
		const root = await temporaryProject("dependagent-isolated-");
		const poetryManifest = path.join(root, "poetry", "pyproject.toml");
		const uvManifest = path.join(root, "uv", "pyproject.toml");
		const goManifest = path.join(root, "worker", "go.mod");
		await Promise.all([
			fs.mkdir(path.dirname(poetryManifest), { recursive: true }),
			fs.mkdir(path.dirname(uvManifest), { recursive: true }),
			fs.mkdir(path.dirname(goManifest), { recursive: true }),
		]);
		await fs.writeFile(poetryManifest, '[tool.poetry]\nname = "poetry-app"\n');
		await fs.writeFile(uvManifest, '[project]\nname = "uv-app"\n');
		await fs.writeFile(goManifest, "module example.com/worker\n");

		expect((await resolveLockfileScope(poetryManifest)).command).toBe("poetry");
		expect((await resolveLockfileScope(poetryManifest)).args).toEqual([
			"install",
		]);
		expect((await resolveLockfileScope(uvManifest)).command).toBe("uv");
		expect((await resolveLockfileScope(uvManifest)).args).toEqual(["sync"]);
		expect((await resolveLockfileScope(goManifest)).command).toBe("go");
		expect((await resolveLockfileScope(goManifest)).args).toEqual([
			"mod",
			"tidy",
		]);
	});

	it("returns a warning when the lockfile command is unavailable", async () => {
		const root = await temporaryProject("dependagent-runner-");
		const warnings: string[] = [];
		await runLockfile(
			{
				key: root,
				cwd: root,
				command: "dependagent-command-that-does-not-exist",
				args: [],
			},
			root,
			warnings,
		);

		expect(warnings[0]).toContain("not found in PATH");
	});
});
