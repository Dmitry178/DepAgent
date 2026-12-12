import { promises as fs } from "node:fs";
import path from "node:path";
import type {
	CompatibilityIssue,
	CompatibilityRecommendation,
} from "./types.js";

async function exists(filePath: string): Promise<boolean> {
	try {
		await fs.access(filePath);
		return true;
	} catch {
		return false;
	}
}

async function packageManagerRoot(
	projectPath: string,
	manifestPath: string,
): Promise<{ root: string; manager: "npm" | "pnpm" | "yarn" }> {
	let current = path.dirname(path.resolve(projectPath, manifestPath));
	const filesystemRoot = path.parse(current).root;
	while (true) {
		try {
			const packageJson = JSON.parse(
				await fs.readFile(path.join(current, "package.json"), "utf8"),
			) as Record<string, unknown>;
			const packageManager = packageJson.packageManager;
			if (typeof packageManager === "string") {
				const name = packageManager.split("@", 1)[0];
				if (name === "npm" || name === "pnpm" || name === "yarn")
					return { root: current, manager: name };
			}
		} catch {
			// Continue looking for the project root.
		}
		if (await exists(path.join(current, "pnpm-workspace.yaml")))
			return { root: current, manager: "pnpm" };
		if (await exists(path.join(current, "pnpm-lock.yaml")))
			return { root: current, manager: "pnpm" };
		if (await exists(path.join(current, "yarn.lock")))
			return { root: current, manager: "yarn" };
		if (await exists(path.join(current, "package-lock.json")))
			return { root: current, manager: "npm" };
		if (current === filesystemRoot) break;
		current = path.dirname(current);
	}
	return {
		root: path.dirname(path.resolve(projectPath, manifestPath)),
		manager: "npm",
	};
}

function packageCommand(
	manager: "npm" | "pnpm" | "yarn",
	packageName: string,
	requiredRange: string,
): string {
	const spec = `${packageName}@${requiredRange}`;
	if (manager === "pnpm") return `pnpm add ${spec}`;
	if (manager === "yarn") return `yarn add ${spec}`;
	return `npm install ${spec}`;
}

function compatiblePeerRecommendation(
	issue: CompatibilityIssue,
	commands: Record<string, string>,
): CompatibilityRecommendation {
	return {
		kind: "manual-review",
		manifestPath: issue.manifestPath,
		packageName: issue.packageName,
		peerPackageName: issue.peerPackageName,
		requiredRange: issue.requiredRange,
		currentVersion: issue.currentVersion,
		proposedVersion: issue.proposedVersion,
		reason: issue.message,
		commands,
	};
}

export async function buildRecommendations(
	projectPath: string,
	issues: CompatibilityIssue[],
): Promise<CompatibilityRecommendation[]> {
	const recommendations: CompatibilityRecommendation[] = [];
	for (const issue of issues) {
		if (!issue.proposedVersion) {
			const scope = await packageManagerRoot(projectPath, issue.manifestPath);
			const commands = {
				npm: packageCommand("npm", issue.peerPackageName, issue.requiredRange),
				pnpm: packageCommand(
					"pnpm",
					issue.peerPackageName,
					issue.requiredRange,
				),
				yarn: packageCommand(
					"yarn",
					issue.peerPackageName,
					issue.requiredRange,
				),
			};
			recommendations.push({
				kind: "add-peer",
				manifestPath: issue.manifestPath,
				packageName: issue.packageName,
				peerPackageName: issue.peerPackageName,
				requiredRange: issue.requiredRange,
				currentVersion: issue.currentVersion,
				proposedVersion: issue.proposedVersion,
				reason: issue.message,
				commands: {
					[scope.manager]: commands[scope.manager] ?? commands.npm,
				},
			});
			continue;
		}
		recommendations.push(
			compatiblePeerRecommendation(issue, {
				depagent: `depagent update --manifest ${issue.manifestPath} --strategy current-major ${issue.peerPackageName}`,
			}),
		);
	}
	return recommendations.sort((left, right) =>
		`${left.manifestPath}:${left.peerPackageName}:${left.kind}`.localeCompare(
			`${right.manifestPath}:${right.peerPackageName}:${right.kind}`,
		),
	);
}
