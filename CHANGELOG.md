# Changelog

All notable changes to this package. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semver](https://semver.org/) (see STABILITY.md).

## [Unreleased]

### Removed

- **Breaking:** the flag evaluation vectors (`flags-v2-vectors.json`), the flag sections of `conformance.json` and the `mobile.bucket` vectors. Bivrotha no longer serves feature flags; use an OpenFeature provider or another flag service.

## [0.5.0] - 2026-12-22

### Added

- First release: `bivrotha-conformance run` and `list`, the driver protocol, the `server`, `browser` and
  `mobile` sections, `--live` against a sandbox property, text, JSON and JUnit reporters, the fixtures
  (`conformance.json` 1.0.0, its JSON Schema, the envelope and the flag vectors) and ready-made drivers
  for `@bivrotha/node`, `@bivrotha/sdk` and Python.
- The fixtures carry the MK-80 and MK-87 cases: the `firstPartyHandoff` section (a first-party hand-off link and its redeem) and the spatial events with `context.surface` `world`. They are new sections of `conformance.json` 1.0.0, so the case format and the suite version are unchanged. `fixtures/` are copies made by `node scripts/build.mjs fixtures` (and by `tools/sdk-ci/overlay.py` in a mirror, which copies `conformance.json`, `conformance.schema.json`, the envelope and the flag vectors).
- `GET /api/v1/sdk/conformance` serves the same fixtures as one JSON document for clients with no npm, and `bivrotha conformance verify` checks a running client against `mobile.invariants` from the events the edge received.
- `checkServerCase` and `checkStepCase`: the comparison the official SDKs' own conformance tests use.
