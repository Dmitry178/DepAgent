import type {
	CompatibilityIssue,
	CompatibilityRecommendation,
	OperationResult,
	UpdateRecord,
	VerificationResult,
} from "./types.js";

export const MACHINE_OUTPUT_SCHEMA_VERSION = 1;

export type OperationCommand = "check" | "update";
export type OperationStatus =
	| "success"
	| "updates-available"
	| "completed-with-warnings"
	| "verification-failed"
	| "no-manifests";

export function exitCodeForResult(
	command: OperationCommand,
	result: OperationResult,
): number {
	if (result.discoveredManifests === 0) return 2;
	if (
		command === "update" &&
		result.verification &&
		!result.verification.success
	)
		return 4;
	if (
		command === "check" &&
		result.manifests.some(
			(manifest) =>
				manifest.minor.length > 0 ||
				manifest.major.length > 0 ||
				manifest.pinned.length > 0,
		)
	)
		return 3;
	return 0;
}

export interface MachineDiagnostic {
	code: string;
	severity: "warning" | "error" | "info";
	message: string;
}

export interface MachineUpdate extends UpdateRecord {
	category: "minor" | "major" | "pinned";
}

export interface MachineSummary {
	manifests: number;
	dependencies: number;
	updates: number;
	majorUpdates: number;
	warnings: number;
	errors: number;
}

export interface MachineReadableResult {
	schemaVersion: number;
	command: OperationCommand;
	status: OperationStatus;
	exitCode: number;
	projectPath: string;
	summary: MachineSummary;
	updates: MachineUpdate[];
	changes: string[];
	skippedDockerUpdates: UpdateRecord[];
	diagnostics: MachineDiagnostic[];
	cooldownExclusions: NonNullable<OperationResult["cooldownExclusions"]>;
	compatibility: CompatibilityIssue[];
	recommendations: CompatibilityRecommendation[];
	verification?: VerificationResult;
	logPath?: string;
}

function warningDiagnostic(message: string): MachineDiagnostic {
	return {
		code: "OPERATION_WARNING",
		severity: "warning",
		message,
	};
}

function sortUpdates(updates: MachineUpdate[]): MachineUpdate[] {
	return updates.sort((left, right) =>
		`${left.manifestPath}:${left.packageName}:${left.category}`.localeCompare(
			`${right.manifestPath}:${right.packageName}:${right.category}`,
		),
	);
}

function statusFor(
	command: OperationCommand,
	result: OperationResult,
): OperationStatus {
	if (result.discoveredManifests === 0) return "no-manifests";
	if (result.verification && !result.verification.success)
		return "verification-failed";
	if (
		command === "check" &&
		result.manifests.some(
			(manifest) =>
				manifest.minor.length > 0 ||
				manifest.major.length > 0 ||
				manifest.pinned.length > 0,
		)
	)
		return "updates-available";
	if (result.warnings.length > 0 || result.compatibility?.length)
		return "completed-with-warnings";
	return "success";
}

export function machineReadableResult(
	command: OperationCommand,
	result: OperationResult,
	exitCode: number,
): MachineReadableResult {
	const updates = sortUpdates(
		result.manifests.flatMap((manifest) => [
			...manifest.minor.map((update) => ({
				...update,
				category: "minor" as const,
			})),
			...manifest.major.map((update) => ({
				...update,
				category: "major" as const,
			})),
			...manifest.pinned.map((update) => ({
				...update,
				category: "pinned" as const,
			})),
		]),
	);
	const diagnostics = result.warnings.map(warningDiagnostic);
	for (const issue of result.compatibility ?? []) {
		diagnostics.push({
			code: "PEER_COMPATIBILITY_CONFLICT",
			severity: "warning",
			message: issue.message,
		});
	}

	return {
		schemaVersion: MACHINE_OUTPUT_SCHEMA_VERSION,
		command,
		status: statusFor(command, result),
		exitCode,
		projectPath: result.projectPath,
		summary: {
			manifests: result.manifests.length,
			dependencies: updates.length,
			updates: updates.filter((update) => update.category !== "pinned").length,
			majorUpdates: result.manifests.reduce(
				(count, manifest) => count + manifest.major.length,
				0,
			),
			warnings: diagnostics.filter((item) => item.severity === "warning")
				.length,
			errors: diagnostics.filter((item) => item.severity === "error").length,
		},
		updates,
		changes: [...result.changes],
		skippedDockerUpdates: [...(result.skippedDockerUpdates ?? [])],
		diagnostics,
		cooldownExclusions: [...(result.cooldownExclusions ?? [])],
		compatibility: [...(result.compatibility ?? [])],
		recommendations: [...(result.recommendations ?? [])],
		verification: result.verification,
		logPath: result.logPath,
	};
}
