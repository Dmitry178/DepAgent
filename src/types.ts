export type Ecosystem = "npm" | "pypi" | "go" | "crates" | "docker";
export type ConstraintKind = "pinned" | "range";
export type UpdateKind = "minor" | "major";
export type MajorStrategy = "next" | "latest";
export type UpdateStrategy =
	"current-major" | "next" | "latest" | "target-major";
export type MajorUpdatePath = "direct" | "stepped";
export type CompatibilityPolicy = "warn" | "reject";
export type MigrationInfoMode = "none" | "links" | "content";

export interface MigrationHints {
	repositoryUrl?: string;
	homepageUrl?: string;
	releaseUrl?: string;
	changelogUrl?: string;
	migrationGuideUrl?: string;
	releaseNotes?: string;
	changelogExcerpt?: string;
	migrationGuideExcerpt?: string;
	warnings?: string[];
}

export interface UpdateRule {
	manifestPath: string;
	packages?: string[];
	strategy: UpdateStrategy;
	targetMajor?: number;
}

export interface DependencyRecord {
	manifestPath: string;
	ecosystem: Ecosystem;
	packageName: string;
	registryPackageName?: string;
	rangePrefix?: string;
	currentRange: string;
	currentVersion: string;
	constraintKind: ConstraintKind;
	pinned?: boolean;
}

export interface UpdateRecord extends DependencyRecord {
	latestVersion: string;
	kind: UpdateKind;
	majorPath?: MajorUpdatePath;
	majorGap?: number;
	availableStrategies?: MajorStrategy[];
	strategy?: UpdateStrategy;
	targetMajor?: number;
	migrationHints?: MigrationHints;
}

export interface PlannedChange {
	update: UpdateRecord;
	nextRange: string;
}

export interface ManifestReport {
	path: string;
	ecosystem: Ecosystem;
	minor: UpdateRecord[];
	major: UpdateRecord[];
	pinned: UpdateRecord[];
}

export interface OperationResult {
	projectPath: string;
	discoveredManifests: number;
	manifests: ManifestReport[];
	changes: string[];
	warnings: string[];
	skippedDockerUpdates?: UpdateRecord[];
	cooldownExclusions?: CooldownExclusion[];
	compatibility?: CompatibilityIssue[];
	recommendations?: CompatibilityRecommendation[];
	verification?: VerificationResult;
	logPath?: string;
}

export interface OperationProgress {
	stage: "scan" | "cache" | "packages" | "update" | "lockfile" | "install";
	totalFiles: number;
	processedFiles: number;
	manifestPath?: string;
	message?: string;
}

export interface CooldownExclusion {
	manifestPath: string;
	packageName: string;
	version: string;
	publishedAt: string;
}

export interface VerificationResult {
	command: string;
	success: boolean;
	packageName?: string;
	manifestPath?: string;
	exitCode?: number | null;
	stdout?: string;
	stderr?: string;
	rolledBack: boolean;
	snapshotPath?: string;
}

export interface CompatibilityIssue {
	manifestPath: string;
	packageName: string;
	peerPackageName: string;
	requiredRange: string;
	proposedVersion?: string;
	currentVersion?: string;
	message: string;
}

export type CompatibilityRecommendationKind =
	| "add-peer"
	| "hold-current"
	| "current-major"
	| "upgrade-peer"
	| "downgrade-proposed"
	| "manual-review";

export interface CompatibilityRecommendation {
	kind: CompatibilityRecommendationKind;
	manifestPath: string;
	packageName: string;
	peerPackageName: string;
	requiredRange: string;
	currentVersion?: string;
	proposedVersion?: string;
	reason: string;
	commands?: Record<string, string>;
}

export interface DiscoveryOptions {
	maxDepth: number;
	ignorePatterns: string[];
	excludedDirectories?: string[];
}

export interface Adapter {
	ecosystem: Ecosystem;
	canHandle(filePath: string): boolean;
	parse(content: string, manifestPath: string): DependencyRecord[];
	replace(
		content: string,
		dependency: DependencyRecord,
		version: string,
	): string;
	isWorkspaceRoot?(content: string): boolean;
}

export interface RegistryClient {
	getLatest(packageName: string): Promise<string>;
}
