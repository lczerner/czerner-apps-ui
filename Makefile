# SPDX-License-Identifier: MIT
# Copyright 2026, Lukáš Czerner <lukas@czerner.cz>
# Makefile for czerner-apps-ui. Run "make" or "make help" to list the targets.

SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help install typecheck test check tokens fonts audit outdated

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "; printf "Usage: make <target>\n\nTargets:\n"} \
		/^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install the npm dependencies (npm ci)
	npm ci

typecheck: ## Run the TypeScript type check
	npm run typecheck

test: ## Run the package checks (node --test)
	npm test

check: typecheck test ## Run the checks before each commit

tokens: ## Write css/tokens.css from tokens/tokens.json
	node scripts/tokens.mjs

fonts: ## Write the font subsets and css/fonts.css (needs uv)
	node scripts/fonts.mjs

audit: ## Check npm dependencies for known vulnerabilities
	npm audit --audit-level=moderate

outdated: ## List npm dependencies with newer versions
	-npm outdated
