import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";

export interface LockfileScope {
	key: string;
	cwd: string;
	command: string;
	args: string[];
}

async function exists(filePath: string): Promise<boolean> {
	try {
		await fs.access(filePath);
		return true;
	} catch {
		return false;
	}
}

async function readJson(
	filePath: string,
): Promise<Record<string, unknown> | null> {
	try {
		const value: unknown = JSON.parse(await fs.readFile(filePath, "utf8"));
		return value && typeof value === "object"
			? (value as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

async function javascriptRunner(
	directory: string,
	hasPnpmWorkspace: boolean,
): Promise<LockfileScope> {
	if (
		hasPnpmWorkspace ||
		(await exists(path.join(directory, "pnpm-lock.yaml")))
	) {
		return {
			key: directory,
			cwd: directory,
			command: "pnpm",
			args: ["install"],
		};
	}
	if (await exists(path.join(directory, "yarn.lock"))) {
		return {
			key: directory,
			cwd: directory,
			command: "yarn",
			args: ["install"],
		};
	}
	return {
		key: directory,
		cwd: directory,
		command: "npm",
		args: ["install"],
	};
}

async function resolveJavaScriptScope(
	manifestPath: string,
): Promise<LockfileScope> {
	let current = path.dirname(manifestPath);
	const root = path.parse(current).root;
	while (true) {
		const pnpmWorkspace = path.join(current, "pnpm-workspace.yaml");
		if (await exists(pnpmWorkspace)) return javascriptRunner(current, true);
		const packageJson = await readJson(path.join(current, "package.json"));
		if (packageJson && "workspaces" in packageJson)
			return javascriptRunner(current, false);
		if (current === root) break;
		current = path.dirname(current);
	}
	return javascriptRunner(path.dirname(manifestPath), false);
}

async function resolveCargoScope(manifestPath: string): Promise<LockfileScope> {
	let current = path.dirname(manifestPath);
	const root = path.parse(current).root;
	while (true) {
		const cargoManifest = path.join(current, "Cargo.toml");
		if (
			(await exists(cargoManifest)) &&
			/^\s*\[workspace\]\s*$/m.test(await fs.readFile(cargoManifest, "utf8"))
		) {
			return {
				key: current,
				cwd: current,
				command: "cargo",
				args: ["fetch"],
			};
		}
		if (current === root) break;
		current = path.dirname(current);
	}
	return {
		key: path.dirname(manifestPath),
		cwd: path.dirname(manifestPath),
		command: "cargo",
		args: ["fetch"],
	};
}

export async function resolveLockfileScope(
	manifestPath: string,
): Promise<LockfileScope> {
	switch (path.basename(manifestPath)) {
		case "package.json":
			return resolveJavaScriptScope(manifestPath);
		case "Cargo.toml":
			return resolveCargoScope(manifestPath);
		case "pyproject.toml": {
			const content = await fs.readFile(manifestPath, "utf8");
			const poetry = /^\s*\[tool\.poetry\]\s*$/m.test(content);
			return {
				key: manifestPath,
				cwd: path.dirname(manifestPath),
				command: poetry ? "poetry" : "uv",
				args: poetry ? ["install"] : ["sync"],
			};
		}
		case "go.mod":
			return {
				key: manifestPath,
				cwd: path.dirname(manifestPath),
				command: "go",
				args: ["mod", "tidy"],
			};
		default:
			throw new Error(`Unsupported lockfile manifest: ${manifestPath}`);
	}
}

export function npmVulnerabilitySummary(line: string): string | undefined {
	const clean = stripVTControlCharacters(line).trim();
	const match =
		/^(?:found\s+)?(\d+)\s+vulnerabilit(?:y|ies)(?:\s+\([^)\r\n]*\))?\.?$/i.exec(
			clean,
		);
	return match && Number(match[1]) > 0 ? clean.replace(/\.$/, "") : undefined;
}

export async function runLockfile(
	scope: LockfileScope,
	projectPath: string,
	warnings: string[],
): Promise<void> {
	await new Promise<void>((resolve) => {
		const child = spawn(scope.command, scope.args, {
			cwd: scope.cwd,
			stdio: scope.command === "npm" ? ["ignore", "pipe", "pipe"] : "ignore",
			timeout: 600_000,
		});
		const summaries = new Set<string>();
		for (const stream of [child.stdout, child.stderr]) {
			if (!stream) continue;
			stream.setEncoding("utf8");
			let pending = "";
			stream.on("data", (chunk: string) => {
				const lines = (pending + chunk).split(/\r?\n/);
				pending = (lines.pop() ?? "").slice(-4096);
				for (const line of lines) {
					const summary = npmVulnerabilitySummary(line);
					if (summary) summaries.add(summary);
				}
			});
			stream.on("end", () => {
				const summary = npmVulnerabilitySummary(pending);
				if (summary) summaries.add(summary);
			});
		}
		let reported = false;
		child.on("error", (error: NodeJS.ErrnoException) => {
			warnings.push(
				`Warning: '${scope.command}' ${error.code === "ENOENT" ? "not found in PATH" : `could not start: ${error.message}`}; dependency installation failed for ${path.relative(projectPath, scope.cwd) || "."}`,
			);
			reported = true;
			resolve();
		});
		child.on("close", (code, signal) => {
			for (const summary of summaries) {
				warnings.push(
					`npm (${path.relative(projectPath, scope.cwd) || "."}): ${summary}. Run 'npm audit' for details; review changes before running 'npm audit fix' in that directory.`,
				);
			}
			if (code !== 0 && !reported) {
				warnings.push(
					`Warning: '${scope.command}' failed (${signal ? `signal ${signal}` : `exit code ${code}`}); dependency installation failed for ${path.relative(projectPath, scope.cwd) || "."}`,
				);
			}
			resolve();
		});
	});
}
