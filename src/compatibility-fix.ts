import { spawn } from "node:child_process";
import path from "node:path";
import {
	createSnapshot,
	removeSnapshot,
	restoreSnapshot,
} from "./snapshots.js";
import type { CompatibilityRecommendation } from "./types.js";

export interface CompatibilityFixResult {
	applied: string[];
	skipped: string[];
	warnings: string[];
	snapshotPath?: string;
}

function commandParts(command: string): string[] {
	const parts: string[] = [];
	const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
	for (const match of command.matchAll(pattern)) {
		const value = match[1] ?? match[2] ?? match[3];
		if (value !== undefined) parts.push(value);
	}
	return parts;
}

async function runCommand(
	command: string,
	cwd: string,
): Promise<{ success: boolean; message?: string }> {
	const [executable, ...args] = commandParts(command);
	if (!executable)
		return { success: false, message: "Empty package-manager command." };
	return new Promise((resolve) => {
		const child = spawn(executable, args, {
			cwd,
			stdio: "ignore",
		});
		const timer = setTimeout(() => {
			child.kill("SIGTERM");
			resolve({
				success: false,
				message: `Command timed out after 120 seconds: ${command}`,
			});
		}, 120_000);
		child.on("error", (error) => {
			clearTimeout(timer);
			resolve({ success: false, message: `${command}: ${String(error)}` });
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve(
				code === 0
					? { success: true }
					: { success: false, message: `Command failed (${code}): ${command}` },
			);
		});
	});
}

export async function applyCompatibilityFixes(
	projectPath: string,
	recommendations: CompatibilityRecommendation[],
	dryRun: boolean,
): Promise<CompatibilityFixResult> {
	const applicable = recommendations.filter(
		(item) =>
			item.kind === "add-peer" && Object.keys(item.commands ?? {}).length === 1,
	);
	const skipped = recommendations
		.filter((item) => !applicable.includes(item))
		.map((item) => `${item.manifestPath}: ${item.peerPackageName}`);
	if (dryRun || applicable.length === 0)
		return { applied: [], skipped, warnings: [] };

	const manifestPaths = [
		...new Set(applicable.map((item) => item.manifestPath)),
	];
	const snapshot = await createSnapshot(projectPath, manifestPaths);
	const applied: string[] = [];
	const warnings: string[] = [];
	try {
		for (const recommendation of applicable) {
			const command = Object.values(recommendation.commands ?? {})[0];
			if (!command) continue;
			const cwd = path.dirname(
				path.resolve(projectPath, recommendation.manifestPath),
			);
			const result = await runCommand(command, cwd);
			if (!result.success) {
				if (result.message) warnings.push(result.message);
				await restoreSnapshot(snapshot);
				return {
					applied: [],
					skipped,
					warnings,
					snapshotPath: snapshot.directory,
				};
			}
			applied.push(`${recommendation.manifestPath}: ${command}`);
		}
		await removeSnapshot(snapshot);
		return { applied, skipped, warnings };
	} catch (error) {
		await restoreSnapshot(snapshot);
		throw error;
	}
}
