import { describe, expect, it } from "vitest";
import { adapters } from "../src/adapters.js";

describe("ecosystem adapters", () => {
	it("parses npm aliases without confusing package names and versions", () => {
		const adapter = adapters.find((item) => item.ecosystem === "npm");
		const source = JSON.stringify({
			dependencies: {
				compiler: "npm:typescript@^6.0.3",
				scoped: "npm:@scope/lib1.2.3@~1.0.0",
				pinned: "npm:typescript@6.0.3",
				unsupported: "npm:typescript@latest",
			},
		});
		const records = adapter?.parse(source, "package.json") ?? [];
		expect(records.map((record) => record.registryPackageName)).toEqual([
			"typescript",
			"@scope/lib1.2.3",
			"typescript",
		]);
		expect(records.map((record) => record.currentVersion)).toEqual([
			"6.0.3",
			"1.0.0",
			"6.0.3",
		]);
		expect(records.map((record) => record.constraintKind)).toEqual([
			"range",
			"range",
			"pinned",
		]);
	});

	it("parses npm dependency sections and preserves the range prefix", () => {
		const adapter = adapters.find((item) => item.ecosystem === "npm");
		expect(adapter).toBeDefined();
		const source = JSON.stringify(
			{ dependencies: { alpha: "^1.2.0" }, devDependencies: { beta: "2.0.0" } },
			null,
			2,
		);
		const dependencies = adapter?.parse(source, "package.json") ?? [];
		expect(dependencies.map((item) => item.packageName)).toEqual([
			"alpha",
			"beta",
		]);
		expect(dependencies[0]?.constraintKind).toBe("range");
		expect(dependencies[1]?.constraintKind).toBe("pinned");
		const alpha = dependencies[0];
		expect(alpha).toBeDefined();
		if (adapter && alpha) {
			expect(adapter.replace(source, alpha, "^1.4.0")).toContain(
				'"alpha": "^1.4.0"',
			);
		}
	});

	it("parses Python Poetry dependencies", () => {
		const adapter = adapters.find((item) => item.ecosystem === "pypi");
		const source =
			'[tool.poetry.dependencies]\nrequests = "^2.30.0"\npython = ">=3.11"\n';
		const dependencies = adapter?.parse(source, "pyproject.toml") ?? [];
		expect(dependencies).toHaveLength(1);
		expect(dependencies[0]?.packageName).toBe("requests");
	});

	it("parses PEP 621 dependency arrays", () => {
		const adapter = adapters.find((item) => item.ecosystem === "pypi");
		const source =
			'[project]\ndependencies = [\n  "requests>=2.30.0",\n  "click~=8.1.0",\n]\n';
		const dependencies = adapter?.parse(source, "pyproject.toml") ?? [];
		expect(dependencies.map((item) => item.packageName)).toEqual([
			"requests",
			"click",
		]);
	});

	it("parses Poetry inline dependency tables", () => {
		const adapter = adapters.find((item) => item.ecosystem === "pypi");
		const source =
			'[tool.poetry.dependencies]\nhttpx = { version = "^0.27.0", optional = true }\n';
		const dependencies = adapter?.parse(source, "pyproject.toml") ?? [];
		expect(dependencies[0]?.currentRange).toBe("^0.27.0");
		const httpx = dependencies[0];
		expect(httpx).toBeDefined();
		if (adapter && httpx) {
			expect(adapter.replace(source, httpx, "^0.28.0")).toContain(
				'version = "^0.28.0"',
			);
		}
	});

	it("parses Go module requirements", () => {
		const adapter = adapters.find((item) => item.ecosystem === "go");
		const dependencies =
			adapter?.parse(
				"require (\n\texample.com/alpha v1.2.3 // indirect\n)\n",
				"go.mod",
			) ?? [];
		expect(dependencies[0]?.packageName).toBe("example.com/alpha");
		expect(dependencies[0]?.currentVersion).toBe("1.2.3");
	});

	it("ignores Go directives and locally replaced modules", () => {
		const adapter = adapters.find((item) => item.ecosystem === "go");
		const dependencies =
			adapter?.parse(
				"module example.com/app\n\ngo 1.23.0\nrequire example.com/local v1.2.3\nreplace example.com/local v1.2.3 => ./local\n",
				"go.mod",
			) ?? [];
		expect(dependencies).toEqual([]);
	});

	it("parses Cargo dependency versions", () => {
		const adapter = adapters.find((item) => item.ecosystem === "crates");
		const dependencies =
			adapter?.parse('[dependencies]\nserde = "1.0.0"\n', "Cargo.toml") ?? [];
		expect(dependencies[0]?.packageName).toBe("serde");
		expect(dependencies[0]?.constraintKind).toBe("pinned");
	});

	it("parses Cargo inline tables and detects workspaces", () => {
		const adapter = adapters.find((item) => item.ecosystem === "crates");
		const source =
			'[workspace]\nmembers = ["crates/app"]\n\n[workspace.dependencies]\nserde = { version = "1.0.0", features = ["derive"] }\n';
		const dependencies = adapter?.parse(source, "Cargo.toml") ?? [];
		expect(dependencies[0]?.packageName).toBe("serde");
		expect(adapter?.isWorkspaceRoot?.(source)).toBe(true);
		const serde = dependencies[0];
		expect(serde).toBeDefined();
		if (adapter && serde) {
			expect(adapter.replace(source, serde, "1.1.0")).toContain(
				'version = "1.1.0"',
			);
		}
	});

	it("parses Dockerfile image tags and preserves the image suffix", () => {
		const adapter = adapters.find((item) => item.ecosystem === "docker");
		const source = "FROM --platform=linux/amd64 node:20.11.1-alpine AS app\n";
		const dependencies = adapter?.parse(source, "Dockerfile") ?? [];
		expect(dependencies[0]).toMatchObject({
			packageName: "node",
			currentRange: "20.11.1-alpine",
		});
		const dependency = dependencies[0];
		if (adapter && dependency)
			expect(adapter.replace(source, dependency, "20.12.0")).toContain(
				"node:20.12.0-alpine",
			);
	});

	it("parses Compose image fields and recognizes digest pins", () => {
		const adapter = adapters.find((item) => item.canHandle("compose.yaml"));
		const source =
			"services:\n  web:\n    image: &web ghcr.io/acme/web:1.2.3 # release\n  db:\n    image: postgres@sha256:abc\n";
		const dependencies = adapter?.parse(source, "compose.yaml") ?? [];
		expect(dependencies).toHaveLength(2);
		expect(dependencies[0]?.packageName).toBe("ghcr.io/acme/web");
		expect(dependencies[1]?.pinned).toBe(true);
	});
});
