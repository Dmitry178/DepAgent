import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveLockfileScope, runLockfile } from "../src/lockfiles.js";

async function temporaryProject(prefix: string): Promise<string> {
	return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

describe("lockfile scopes", () => {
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
