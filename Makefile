SHELL := /bin/bash
.DEFAULT_GOAL := help

REMOTE ?= github
VERSION := $(shell node -p "require('./package.json').version")
TAG := v$(VERSION)

.PHONY: help release
help:
	@echo "make release  Create a version tag and push main and the tag to $(REMOTE)"

release:
	@set -euo pipefail; \
	branch=$$(git branch --show-current); \
	[ "$$branch" = main ] || { echo "Switch to main before releasing."; exit 1; }; \
	[ -z "$$(git status --porcelain)" ] || { echo "Commit all changes before releasing."; exit 1; }; \
	node -e 'if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$$/.test(process.argv[1])) process.exit(1)' "$(VERSION)" \
		|| { echo "package.json must contain a stable x.y.z version."; exit 1; }; \
	git remote get-url "$(REMOTE)" >/dev/null; \
	if git rev-parse -q --verify "refs/tags/$(TAG)" >/dev/null; then \
		[ "$$(git rev-list -n 1 "refs/tags/$(TAG)")" = "$$(git rev-parse HEAD)" ] \
			|| { echo "$(TAG) already points to another commit."; exit 1; }; \
		echo "Reusing $(TAG) on HEAD."; \
	else \
		git tag -a "$(TAG)" -m "Release $(TAG)"; \
	fi; \
	git push "$(REMOTE)" main; \
	git push "$(REMOTE)" "refs/tags/$(TAG)"
