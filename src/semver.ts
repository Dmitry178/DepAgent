import semver from "semver";
import type {
	ConstraintKind,
	DependencyRecord,
	Ecosystem,
	MajorStrategy,
	MajorUpdatePath,
	UpdateKind,
	UpdateStrategy,
} from "./types.js";

export function extractVersion(value: string): string | null {
	const match = value.match(/(\d+)\.(\d+)\.(\d+(?:[-+][0-9A-Za-z.-]+)?)/);
	return match?.[1] && match[2] && match[3]
		? `${match[1]}.${match[2]}.${match[3]}`
		: null;
}

export function semverSatisfies(version: string, range: string): boolean {
	const parsed = extractVersion(version);
	if (!parsed || !semver.valid(parsed)) return false;
	try {
		return semver.satisfies(parsed, range, { includePrerelease: true });
	} catch {
		return false;
	}
}

export function constraintKind(
	value: string,
	_ecosystem: Ecosystem,
): ConstraintKind {
	const trimmed = value.trim();
	if (/^(?:\^|~|>=|>|<=|<|==|=|v|\*|\^)/.test(trimmed)) {
		return trimmed.startsWith("==") ||
			(trimmed.startsWith("=") && !trimmed.startsWith("=>"))
			? "pinned"
			: "range";
	}
	return extractVersion(trimmed) === trimmed ? "pinned" : "range";
}

export function classifyUpdate(
	current: string,
	latest: string,
	ecosystem?: Ecosystem,
): UpdateKind | null {
	const currentVersion = extractVersion(current);
	const latestVersion = extractVersion(latest);
	if (
		!currentVersion ||
		!latestVersion ||
		!semver.valid(currentVersion) ||
		!semver.valid(latestVersion)
	)
		return null;
	if (!semver.gt(latestVersion, currentVersion)) return null;
	if (
		ecosystem === "go" &&
		semver.major(currentVersion) === 0 &&
		semver.major(latestVersion) === 0
	)
		return semver.minor(latestVersion) === semver.minor(currentVersion)
			? "minor"
			: "major";
	return semver.major(latestVersion) === semver.major(currentVersion)
		? "minor"
		: "major";
}

export function preservePrefix(current: string, latest: string): string {
	const version = extractVersion(latest) ?? latest;
	const match = current.match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
	if (!match || match.index === undefined) return version;
	return `${current.slice(0, match.index)}${version}${current.slice(
		match.index + match[0].length,
	)}`;
}

export function updateDependencyRange(
	dependency: DependencyRecord,
	latest: string,
): string {
	const prefix = dependency.rangePrefix ?? "";
	return (
		prefix +
		preservePrefix(dependency.currentRange.slice(prefix.length), latest)
	);
}

export interface MajorVersionSelection {
	version: string;
	path: MajorUpdatePath;
}

export function majorVersionGap(
	current: string,
	latest: string,
	ecosystem?: Ecosystem,
): number | null {
	const currentVersion = extractVersion(current);
	const latestVersion = extractVersion(latest);
	if (
		!currentVersion ||
		!latestVersion ||
		!semver.valid(currentVersion) ||
		!semver.valid(latestVersion)
	)
		return null;
	if (
		ecosystem === "go" &&
		semver.major(currentVersion) === 0 &&
		semver.major(latestVersion) === 0
	)
		return semver.minor(latestVersion) - semver.minor(currentVersion);
	return semver.major(latestVersion) - semver.major(currentVersion);
}

export function selectMajorVersion(
	current: string,
	latest: string,
	versions: string[],
	strategy: MajorStrategy,
	ecosystem?: Ecosystem,
): MajorVersionSelection | null {
	const currentVersion = extractVersion(current);
	const latestVersion = extractVersion(latest);
	if (
		!currentVersion ||
		!latestVersion ||
		!semver.valid(currentVersion) ||
		!semver.valid(latestVersion)
	)
		return null;
	const goZeroMajor =
		ecosystem === "go" &&
		semver.major(currentVersion) === 0 &&
		semver.major(latestVersion) === 0;
	const currentLevel = goZeroMajor
		? semver.minor(currentVersion)
		: semver.major(currentVersion);
	const latestLevel = goZeroMajor
		? semver.minor(latestVersion)
		: semver.major(latestVersion);
	if (latestLevel - currentLevel <= 1)
		return { version: latest, path: "direct" };
	if (strategy === "latest") return { version: latest, path: "direct" };

	const candidates = versions
		.map((version) => {
			const extracted = extractVersion(version);
			const parsed = extracted ? semver.valid(extracted) : null;
			return parsed && semver.prerelease(parsed) === null
				? { original: version, parsed }
				: null;
		})
		.filter(
			(candidate): candidate is { original: string; parsed: string } =>
				candidate !== null &&
				(goZeroMajor
					? semver.major(candidate.parsed) === 0 &&
						semver.minor(candidate.parsed) === currentLevel + 1
					: semver.major(candidate.parsed) === currentLevel + 1) &&
				semver.gt(candidate.parsed, currentVersion),
		)
		.sort((left, right) => semver.rcompare(left.parsed, right.parsed));
	const selected = candidates[0];
	return selected ? { version: selected.original, path: "stepped" } : null;
}

export function selectVersionForStrategy(
	current: string,
	latest: string,
	versions: string[],
	strategy: UpdateStrategy,
	targetMajor?: number,
	ecosystem?: Ecosystem,
): MajorVersionSelection | null {
	const currentVersion = extractVersion(current);
	const latestVersion = extractVersion(latest);
	if (
		!currentVersion ||
		!latestVersion ||
		!semver.valid(currentVersion) ||
		!semver.valid(latestVersion)
	)
		return null;
	if (strategy === "latest") return { version: latest, path: "direct" };
	if (strategy === "next")
		return selectMajorVersion(current, latest, versions, "next", ecosystem);
	if (strategy === "target-major" && targetMajor === undefined) return null;

	const goZeroMajor = ecosystem === "go" && semver.major(currentVersion) === 0;
	const currentLine = goZeroMajor
		? semver.minor(currentVersion)
		: semver.major(currentVersion);
	const desiredLine = strategy === "target-major" ? targetMajor : currentLine;
	if (desiredLine === undefined) return null;
	const candidates = versions
		.map((version) => {
			const extracted = extractVersion(version);
			const parsed = extracted ? semver.valid(extracted) : null;
			return parsed && semver.prerelease(parsed) === null
				? { original: version, parsed }
				: null;
		})
		.filter(
			(candidate): candidate is { original: string; parsed: string } =>
				candidate !== null &&
				(goZeroMajor && strategy === "current-major"
					? semver.major(candidate.parsed) === 0 &&
						semver.minor(candidate.parsed) === desiredLine
					: semver.major(candidate.parsed) === desiredLine) &&
				semver.gt(candidate.parsed, currentVersion),
		)
		.sort((left, right) => semver.rcompare(left.parsed, right.parsed));
	const selected = candidates[0];
	if (!selected) {
		const currentLineMatches =
			strategy === "current-major" ||
			(strategy === "target-major" &&
				targetMajor ===
					(ecosystem === "go" && semver.major(currentVersion) === 0
						? semver.minor(currentVersion)
						: semver.major(currentVersion)));
		return currentLineMatches ? { version: current, path: "direct" } : null;
	}
	return {
		version: selected.original,
		path:
			semver.major(selected.parsed) === semver.major(currentVersion)
				? "direct"
				: "stepped",
	};
}
