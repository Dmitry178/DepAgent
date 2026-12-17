import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { writeDiagnosticsLog } from "../src/logs.js";

it("preserves both diagnostics when log timestamps collide", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "depagent-logs-"));
	vi.useFakeTimers();
	vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
	try {
		const result = {
			projectPath: root,
			discoveredManifests: 0,
			manifests: [],
			changes: [],
			warnings: ["first warning"],
		};
		const first = await writeDiagnosticsLog(root, "update", result);
		const second = await writeDiagnosticsLog(root, "update", {
			...result,
			warnings: ["second warning"],
		});
		expect(first).toMatch(/-update\.log$/);
		expect(second).toMatch(/-update-1\.log$/);
		expect(await fs.readFile(first ?? "", "utf8")).toContain("first warning");
		expect(await fs.readFile(second ?? "", "utf8")).toContain("second warning");
	} finally {
		vi.useRealTimers();
	}
});
