import { classifyUpdate, majorVersionGap, preservePrefix } from "./semver.js";
import type {
	DependencyRecord,
	MajorUpdatePath,
	ManifestReport,
	MigrationHints,
	PlannedChange,
	UpdateRecord,
	UpdateStrategy,
} from "./types.js";

export interface LatestDependency {
	dependency: DependencyRecord;
	latestVersion: string;
	minorVersion?: string;
	majorPath?: MajorUpdatePath;
	strategy?: UpdateStrategy;
	targetMajor?: number;
	migrationHints?: MigrationHints;
}

export interface ManifestUpdatePlan {
	report: ManifestReport;
	changes: PlannedChange[];
}

export function planManifestUpdates(
	manifestPath: string,
	ecosystem: ManifestReport["ecosystem"],
	items: LatestDependency[],
): ManifestUpdatePlan {
	const report: ManifestReport = {
		path: manifestPath,
		ecosystem,
		minor: [],
		major: [],
		pinned: [],
	};
	const changes: PlannedChange[] = [];

	for (const item of items) {
		const kind = classifyUpdate(
			item.dependency.currentVersion,
			item.latestVersion,
			ecosystem,
		);
		if (!kind) continue;
		const update: UpdateRecord = {
			...item.dependency,
			latestVersion: item.latestVersion,
			kind,
			majorPath: item.majorPath,
			strategy: item.strategy,
			targetMajor: item.targetMajor,
			migrationHints: item.migrationHints,
		};
		const gap =
			kind === "major"
				? majorVersionGap(
						item.dependency.currentVersion,
						item.latestVersion,
						ecosystem,
					)
				: null;
		if (gap !== null) {
			update.majorGap = gap;
			if (gap > 1) update.availableStrategies = ["next", "latest"];
		}
		if (item.dependency.constraintKind === "pinned") {
			report.pinned.push(update);
			continue;
		}
		if (kind === "major" && item.minorVersion) {
			const minorUpdate: UpdateRecord = {
				...item.dependency,
				latestVersion: item.minorVersion,
				kind: "minor",
			};
			report.minor.push(minorUpdate);
			changes.push({
				update: minorUpdate,
				nextRange: preservePrefix(
					item.dependency.currentRange,
					item.minorVersion,
				),
			});
		}
		if (kind === "major") report.major.push(update);
		else report.minor.push(update);
		changes.push({
			update,
			nextRange: preservePrefix(
				item.dependency.currentRange,
				item.latestVersion,
			),
		});
	}

	return { report, changes };
}
