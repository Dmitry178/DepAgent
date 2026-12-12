import { describe, expect, it } from "vitest";
import { planManifestUpdates } from "../src/planning.js";
import type { DependencyRecord } from "../src/types.js";

function dependency(
	packageName: string,
	currentRange: string,
	constraintKind: DependencyRecord["constraintKind"],
): DependencyRecord {
	return {
		manifestPath: "apps/web/package.json",
		ecosystem: "npm",
		packageName,
		currentRange,
		currentVersion: currentRange.replace(/^[^0-9]*/, ""),
		constraintKind,
	};
}

describe("manifest update planning", () => {
	it("creates separate minor, major, and pinned groups", () => {
		const plan = planManifestUpdates("apps/web/package.json", "npm", [
			{
				dependency: dependency("minor-package", "^1.2.0", "range"),
				latestVersion: "1.4.0",
			},
			{
				dependency: dependency("major-package", "~1.2.0", "range"),
				latestVersion: "2.0.0",
			},
			{
				dependency: dependency("pinned-package", "1.2.0", "pinned"),
				latestVersion: "1.5.0",
			},
		]);

		expect(plan.report.minor.map((item) => item.packageName)).toEqual([
			"minor-package",
		]);
		expect(plan.report.major.map((item) => item.packageName)).toEqual([
			"major-package",
		]);
		expect(plan.report.pinned.map((item) => item.packageName)).toEqual([
			"pinned-package",
		]);
		expect(plan.changes.map((change) => change.nextRange)).toEqual([
			"^1.4.0",
			"~2.0.0",
		]);
	});

	it("ignores current and older versions", () => {
		const plan = planManifestUpdates("package.json", "npm", [
			{
				dependency: dependency("current", "^1.2.0", "range"),
				latestVersion: "1.2.0",
			},
			{
				dependency: dependency("older", "^1.2.0", "range"),
				latestVersion: "1.1.0",
			},
		]);

		expect(plan.report.minor).toHaveLength(0);
		expect(plan.report.major).toHaveLength(0);
		expect(plan.changes).toHaveLength(0);
	});

	it("plans the current-major update before a major update", () => {
		const plan = planManifestUpdates("package.json", "npm", [
			{
				dependency: dependency("typescript", "^5.9.3", "range"),
				latestVersion: "7.0.2",
				minorVersion: "5.9.4",
			},
		]);

		expect(plan.report.minor.map((item) => item.latestVersion)).toEqual([
			"5.9.4",
		]);
		expect(plan.report.major.map((item) => item.latestVersion)).toEqual([
			"7.0.2",
		]);
		expect(plan.changes.map((change) => change.nextRange)).toEqual([
			"^5.9.4",
			"^7.0.2",
		]);
	});
});
