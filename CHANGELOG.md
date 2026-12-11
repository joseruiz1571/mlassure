# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.1] - 2026-12-11

The final release. After it the repository is archived as a completed reference implementation. Two live runs documented, and the bug the first one found fixed. Regression tests and stated limits carried over from the 2026-10-07 adversarial review of PR #9; no verifier behavior changed.

### Added

- 48 regression tests for verifier guards that worked and had no test of their own, taken from the review's regression plan. In `verify-bundle --rekor`: a leaf hash that is not the body's, a recorded root the proof does not recompute to, a body hash that is not the manifest's, and a log id that is not the configured key's are each rejected with every other check kept valid; each absent member and each unusable integer in `rekor.json` is named; a canonical body with a duplicate key, deep nesting, no `kind` or wrongly typed members returns a verdict and never throws; invalid UTF-8 in `rekor.json` is refused. In `verify-bundle`: invalid UTF-8 in `manifest.json` is refused, and a `report.json` whose top-level value is not an object is named. The `--rekor` success output is pinned to its stated limits for the recorded anchor, a coherent fork and a re-signed time.
- `scripts/check-rekor-mutations.ts` now removes eight guards, up from four, and each removal is caught by its isolated test.

### Changed

- README rewritten as a completed reference implementation: a status callout, what the repository shows, and its scope and known limits. The milestone table moved to `IMPLEMENTATION.md`, with its dates, pull request numbers and status notes unchanged. No code changed for this.
- `SECURITY.md` says the repository is archived, that no version is supported, and that no fixes will be released.
- SPEC.md states three limits it did not: a relying party that depends on the time anchor has to require `--rekor` itself (§6.1), a verified bundle is not shown to be the latest run (§1), and nothing bounds the time between a run and its anchor (§6.1). No requirement on a writer or verifier changed, and the format version did not move.
- `fixtures/rekor/README.md` records a second source for the vendored Rekor public key: it is byte-identical to the Sigstore root-signing repository's copy.

### Fixed

- `scripts/check-rekor-mutations.ts` disabled a guard by prefixing its condition with `false &&`, which leaves the right-hand side of an `||` condition live. It now wraps the whole condition. The four original guards have no `||`, so their earlier results stand.

- The report now records the model ID the provider says it served (`llmServedModels`) and the token usage it reports (`llmUsage`), for the run and for each control the model judged. Both are present only when the provider reports them, so a report from a code-determined run or a test double keeps its key set. Token counts are sums over the calls that reported usage, with the number of such calls beside them. No cost is derived. The terminal summary prints both when present. Unit-tested with a scripted model, and seen in one live report (below).

### Verified

- One live `PoC-10.2` run on 2026-12-03 over the clean Proof-of-Control fixture, using the README's full-run command. Verdict `satisfied`; all five cited evidence items were retrieved in that run; `verify-bundle` exited 0. This covers one operator-supplied fixture stream. It is not a conformance claim about any system.
- A second live run the same day, on the fix, over the same fixture. The report and the `PoC-10.2` result carry `llmServedModels` and `llmUsage`; the code-determined controls carry neither. Verdict `satisfied`; `verify-bundle` exited 0. The provider reported serving `claude-sonnet-4-6`, the requested alias itself and not a dated snapshot ID. Same limits as the first run.

### Known issues

- Through 0.6.0 the report does not record the served model ID or the token usage, although the README said it did. Found by the live run; fixed above, unreleased.
- A run that ends in an error (for example the iteration cap) writes no report, so its usage is not recorded anywhere.

## [0.6.0] - 2026-11-22

Releases the work that had been on `main` since October: the generic evidence provider (M8a), the Proof-of-Control control family (M8b), the red-team follow-ups (M8c) and the Rekor time anchor (M9). No code changed between the last merge and this tag. Not yet done: a live `PoC-10.2` run.

### Fixed — adversarial review of M9

- Reject non-object canonical bodies without throwing, unsupported hashedrekord versions, certificate/private-key inputs, noncanonical base64, unsupported log-key algorithms, and timestamps outside the CLI's date range. Decode manifest, report and Rekor JSON as strict UTF-8; the new `invalid-utf8-report` vector retains valid digests and fails V-11 alone.
- Embed the default log key so the built CLI works independently of source-tree paths. Report its full verified fingerprint and whether trust is vendored or custom; the unsigned checkpoint label is not an authenticated log name.
- Add isolated negative tests for the checkpoint signature, signed entry timestamp, artifact signature and identity binding, including CLI failure. Add explicit tests demonstrating the remaining fork/clock trust limitations.
- Withdraw the unsupported Tier 3 placement of CC-4. Document inclusion at one signed checkpoint and log-asserted time, with no later-head consistency, independent monitoring, actor-identity or custody guarantee. Replace broad Cosign identity-regexp examples with exact, independently configured identities.

### Added — M9 (Rekor time anchor, claim CC-4)

- `rekor.json`, exempt from extra-file detection by exact name, records a Rekor hashedrekord inclusion proof: entry log index, proof index, tree size, audit path, signed entry timestamp, and the checkpoint at that tree size. It is not a manifest member. `bundleFormatVersion` stays `"1"`.
- `verify-bundle --rekor` recomputes the RFC 6962 root and compares it to the checkpoint root. The log index is not the verdict. A later, larger log head is rejected (no consistency proof in this version). The checkpoint signature and the signed entry timestamp are checked under the log key. The default key is the Rekor public key vendored on 2026-10-06; `--rekor-key` and `--rekor-checkpoint` override it.
- The check accepts hashedrekord entries only. The identity is `spki-sha256:` of the key that signed the manifest hash, not an OIDC subject. Keyless Fulcio signing is unchanged and still not performed by this command.
- `fixtures/rekor/`: one public-log entry for the format-1 positive vector's manifest, submitted 2026-10-06, re-verified offline in tests. The signing private key was not kept.
- Per-string tagged digests (`sha-256:<hex>`) were not adopted. That change would be format 2.

### Fixed — BUI-114

- `verify-bundle` reports `report.json cannot be parsed:` when `report.json` cannot be parsed for any reason other than a duplicate key (that case keeps the existing V-2 wording). A matching digest no longer skips the metadata check. Clarification of V-11, not a new numbered check, so the format version is unchanged.
- The strict parser rejects nesting deeper than 256 with `JSON nesting exceeds 256` instead of overflowing the stack.
- Negative vectors `unparseable-report` and `nested-report`.

### Changed — M8c (red-team follow-ups)

- **Behavior change, both families:** a judgment of `satisfied` or `partially-satisfied` that cites no evidence is refused (`UncitedVerdictError`, from the shared citation guard). On the model path the refusal goes back to the model as the `submit_judgment` tool result and the loop continues inside the iteration cap, so the model can collect and cite or submit an honest verdict; a model that never recovers ends at the cap with the existing error. On the code path (`finalizeJudgment`) it throws. `not-satisfied`, `not-applicable` and `insufficient-evidence` may still cite nothing. A phantom citation still ends the run with `CitationError`, as before. No prompt changed.
- `PoC-7.6.2` measures continuity per agent from the first index the stream shows (the standard's "sampled window"), no longer from 0, and names the range seen per agent. Records before the first one of a sequence now leave no gap, as records after the last one never did; the control's `intent` and `notAssessed` say so. `fixtures/parity/poc-llm-inputs.json` was regenerated for the changed intent.

### Added — M8c

- A Proof-of-Control report carries its own scope. The family supplies an evidence-scope sentence (`FamilyWording.evidenceScope`), carried as `evidenceScope` on the report and printed once in the narrative and in the terminal summary. Each result carries its `framework` string, and the narrative prints the checked property and the framework under each verdict, before the not-assessed line. Both appear only when the report's family is set and is not `aws-sagemaker`, so SageMaker output keeps its exact shape.
- OSCAL findings whose control has `notAssessed` carry `remarks`: "Satisfied for the evidence assessed only. Not assessed: …" on a satisfied finding, and the not-assessed text after the existing verdict remark otherwise. The OSCAL result itself carries the evidence-scope sentence, appended to its `description` and as `remarks`, so a consumer that reads only the OSCAL file sees it.
- Fixture streams `step-window.jsonl` (steps 5, 6, 7) and `step-window-gap.jsonl` (5, 7).
- The terminal summary is rendered by `src/cli/summary.ts` (`terminalReportLines`), unchanged for a report without `evidenceScope`.

### Added — Proof-of-Control control family (M8b)

- `poc-evidence` provider family (`src/providers/poc-evidence.ts`): the target is a JSONL stream of Proof-of-Control evidence tokens plus an optional trust-assumption disclosure. The target file is a descriptor (`{ family, modelName, endpointName, stream, disclosure }`, paths relative to the descriptor); the provider reads the stream's raw text and parses each record with the strict parser, so a duplicate key is reported with its key, path and record index instead of being resolved last-wins. Signatures are not verified. A descriptor may only name files inside its own directory, checked lexically and after following symlinks, because what it names is sent to the LLM and copied into the custody bundle. Whitespace-only lines are skipped and counted; a UTF-8 byte-order mark is kept in `rawText` and ignored for parsing; each record carries every number's written form.
- `fixtures/controls/poc-c7-subset.yaml`: six controls. `PoC-7.7.1` (schema-valid), `PoC-7.7.3` (algorithm-tagged digests at the right width, `alg` present), `PoC-7.7.5` (no duplicate keys) and `PoC-7.6.2` (per-agent `step_index` gapless from 0) are deterministic checks with no LLM call; `PoC-7.3.2` (key custody) is attestation; `PoC-10.2` (disclosure completeness) is synthesis. Each control's `intent` states the property of the evidence that is checked, and its `notAssessed` quotes the requirement and names what mlassure did not assess.
- `fixtures/schemas/poc-evidence.schema.json`: the standard's evidence-token schema, byte-identical to commit `22c7b62`, sha256 pinned in a test, source and license recorded beside it. Validated with ajv's 2020-12 build.
- `fixtures/targets/poc-evidence/` (beside its descriptor, which may only name files in its own directory): a clean stream, eleven single-fault streams, one stream padded with blank lines and one sampled window, derived from the standard's published vectors (unsigned; derivation in its README and `scripts/make-poc-streams.ts`), a fictional disclosure, and `fixtures/targets/poc-stream-clean.json`.
- `fixtures/parity/poc-llm-inputs.json`: every prompt and tool definition the new family sends to the model, pinned by a test that also asserts no SageMaker vocabulary reaches them.
- A control set may name its `family`; `runAssessment` refuses a provider of another family (`ControlSetFamilyError`). The report records `family`: the control set's when declared, otherwise the provider's when it is not `aws-sagemaker`, otherwise nothing, so report wording follows the provider even when the control file is silent. For a report whose `family` is set and is not `aws-sagemaker`, the narrative labels `endpointName` "Target reference" instead of "Endpoint" and its attestation callout says "automated evidence collection" instead of "automated AWS evidence"; a report without `family` renders exactly as before.
- Controls may carry `notAssessed`, a single-line statement of what the requirement asks that mlassure did not assess. When present it is copied onto the result (`notAssessed` in `report.json`), rendered as a "Not assessed" line in the narrative and a `not-assessed` prop on the OSCAL finding. `note` is unchanged and still never rendered. `nist-subset.yaml` declares no `notAssessed`, so SageMaker report, narrative and OSCAL output gain nothing (test: "M8b adds nothing to a nist-subset run's outputs").

### Changed — M8b

- CLI help: `assess` now reads "Assess a target against a control set" (was "a target model"), since a target is no longer always a model.
- The CLI picks the provider from the target file's `family`; absent means `aws-sagemaker`, so existing target files are unaffected, and an unknown family exits 1 naming it.
- The system prompt, first message and attestation rationale take their target-specific sentences from the provider (`EvidenceProvider.wording`); a provider without wording gets the SageMaker text, which is byte-identical to before (parity test).
- `ajv` moved from `devDependencies` to `dependencies`: `PoC-7.7.1` validates at runtime.
- `tsconfig.json` sets `resolveJsonModule` so the pinned schema is imported (and bundled by `bun build`) rather than read from a path.

### Fixed — M8b

- `PoC-7.7.3` looked only at top-level `poc_claims` keys and one attestation field while its rationale said "every digest-typed claim". It now walks the whole token and checks every claim recognised as a digest by key name (`_hash`, `_digest`, arrays under `_hashes` or `_digests`, the schema's digest claims), naming each violation by full path, and a stream in which it found no digest is `insufficient-evidence`, not a pass.
- Numbers lost information between the raw text and a verdict (`Number()` turns `1e-324` into 0 and `9007199254740993` into …992). `parseJsonStrict` takes an optional `onNumber` hook reporting each number's written form (default behaviour unchanged); `PoC-7.6.2` reads `step_index` from its written form as an exact integer and refuses any other spelling, and `PoC-7.7.1` returns `insufficient-evidence` for a record holding a number that does not convert exactly.
- `parseJsonStrict` dropped a member named `__proto__` (the assignment set the object's prototype instead of an own key); it now keeps it as `JSON.parse` does.

### Changed

- Provider generalization: the agent, runner and tools now depend on a generic `EvidenceProvider` (`family`, a collector catalog, `collect(name, target)`) instead of the SageMaker-shaped `AwsProvider`. SageMaker becomes the first family (`src/providers/aws-sagemaker.ts`), adapted with `awsSageMakerProvider()`; its typed collector methods are unchanged. For a control set that loads and runs, nothing changes: tool definitions, prompts and CLI output are byte-identical. **Breaking for library callers:** `assessControl` and `runAssessment` take an `EvidenceProvider`; `executeCollector` and `DeterministicCheckFn` take an `EvidenceProvider`; `buildToolDefs` and `isKnownCollector` take the provider as a second argument; `src/providers/aws-provider.interface.ts` moved into `aws-sagemaker.ts`.

- **Behavior change, stricter:** `runAssessment` now checks the whole control set against the provider before any control is assessed, and aborts with `UnknownCollectorsError` listing every (control, collector) pair the provider does not offer. This covers `attestation` and `deterministic` controls too. Before, a collector name on those two patterns was never read, so a control set carrying an unknown or misspelled name there produced a report; it now fails until the name is corrected or removed.
- Deterministic checks declare the family they were written for and the collectors they run. A check never runs against another family's provider (`DeterministicCheckFamilyError`), and its collectors are verified in the same preflight. `DETERMINISTIC_CHECKS` entries changed from a function to `{ family, requires, run }`.

### Added

- `defineProvider(family, definitions)`: builds a provider from one table of `{ description, run }`, so a collector's description and its implementation cannot drift apart.
- Collector names are validated as tool names, and `submit_judgment` is reserved; a provider with an unusable catalog aborts the run (`InvalidCollectorCatalogError`).
- `fixtures/parity/sagemaker-llm-inputs.json` and a test pinning every tool definition and prompt the SageMaker family sends to the model.

### Fixed

- Collector lookup used the `in` operator, so a tool call named after an inherited object key (`constructor`, `toString`) was treated as a known collector. Lookup is now own-property only and such a call gets "Unknown tool". The deterministic-check lookup by control id had the same flaw and the same fix.

## [0.5.0] - 2026-09-25

### Added

- `SPEC.md`: the custody bundle format (format `"1"`) as a standalone specification — layout, manifest members, root-hash construction, write-order guarantee, the numbered verification checks V-1…V-12 with their error prefixes, and what the format does not prove.
- `fixtures/schemas/bundle-manifest.schema.json`: machine-readable manifest schema; the writer's own output is validated against it in the test suite.
- `fixtures/bundles/`: conformance vectors — 1 positive bundle and 17 negative bundles, each negative carrying an `EXPECTED.json` naming the single check it exercises and the error pattern a conforming verifier must produce. `src/output/bundle.vectors.test.ts` fails any negative rejected for the wrong reason. Generator: `scripts/make-bundle-vectors.ts` (byte-stable regeneration).
- `docs/proof-of-control.md`: requirement-level crosswalk of the custody bundle against LF Decentralized Trust's Proof-of-Control v1.0 draft (C7, C8.1, C10), with tier placement (Tier 2), a C10.2-shaped trust-assumption disclosure, and the path to a Tier 3 custody claim.
- `verify-bundle` now rejects a `manifest.json` (or `report.json`) containing a duplicate object key at any depth, naming the key and path, instead of resolving last-wins like `JSON.parse` (check V-2; `src/output/strict-json.ts`).
- `verify-bundle` now refuses a manifest whose `algorithm` is absent or not `sha256` (V-5) and a `bundleFormatVersion` it does not implement (V-4), rather than assuming either.
- `writeEvidenceBundle` accepts a `createdAt` override for reproducible fixture generation.
- Verifier: the terminal zero-files check now returns the V-4/V-5 violations found before it instead of discarding them; `files[].bytes` must be a non-negative integer (was: any number).
- Release hygiene: `LICENSE` (Apache-2.0), `SECURITY.md`, GitHub Actions CI (typecheck + test), README badges and maintenance-posture line.

### Changed

- Manifest `files[].sha256` must be lowercase hex; uppercase is a V-7 violation rather than a case-fold. No bundle written by an earlier format-1 writer is affected (the writer always emitted lowercase).
- README: M4 (live AWS provider) marked post-1.0 with the 2026-08-14 reason.

## [0.4.0] - 2026-08-30

### Added

- Settable LLM model and temperature, with `0` accepted as a valid temperature rather than swallowed as falsy (99138d5).
- CLI flags `--report`, `--repeat`, `--model`, and `--temperature`; `--repeat N` writes replicas with `-rNN` output suffixes (99138d5).
- `MLASSURE_MODEL` environment variable is now read, and `ANTHROPIC_WORKSPACE_ID` optionally sets the `anthropic-workspace-id` header for identity-linked keys (99138d5).
- Run metadata on assessment output: control intent per `ControlResult`, plus LLM model, temperature, and replica on `AssessmentReport` (99138d5).
- Provider capture of the dated snapshot ID Anthropic actually served and per-call token usage (99138d5).
- Unit tests covering provider configuration (99138d5).

### Changed

- README documents the 0.4.0 surface: reproducibility flags, run metadata, the two environment variables, the settable model, and the current test count (5ac2410).
- Merged the `feat/assessment-metadata-repro-flags` line of work (d7319f3, e148658).

## [0.3.0] - 2026-08-13

### Added

- M3a: control coverage expanded from five to eight controls, adding `SC-7`, `RA-3`, and `CA-7` by reusing existing collectors and patterns with no code changes (cffefdc). Live end-to-end verification against both fixtures closed the deferred check (e806298).
- M3b: `attestation`-pattern controls bypass the LLM loop entirely and return a code-generated `insufficient-evidence` judgment, so the guarantee is a property of the code rather than a prompt instruction (a80b79f).
- M3c: output-layer pattern and provenance awareness, threading each control's pattern into all three output surfaces so confidence labels distinguish code-determined from model self-reported judgments (8c679cb).
- M3d: `deterministic`-pattern controls dispatch to real TypeScript check functions for `SC-28` and `SC-7`, bypassing the LLM loop while keeping the citation guard in force (93c5ffc).
- M3e: Docker packaging via a multi-stage, non-root Dockerfile (c76a49e). Live build and run verification landed separately (e20a297).
- M3f: tag provenance, an optional authority-controlled chain of directional pattern-migration records validated fail-loud by the control loader and disclosed additively in both output surfaces (2496255).
- M3g: custody chain, producing tamper-evident evidence bundles with a per-file and root-hash manifest, a `verify-bundle` command, and Cosign signing over the manifest (a73e6d2).
- Official-schema conformance for OSCAL Assessment Results output, validated against NIST's own OSCAL assessment-results JSON schema and independently parsed through compliance-trestle (10716ab).

### Changed

- **Breaking for `target-id` consumers:** OSCAL findings now carry the NIST catalog token form of a control ID, for example `si-6.1`, because print-form IDs violate OSCAL's token datatype. The raw print-form ID is preserved on every finding as a `source-control-id` prop (10716ab).
- Version bumped to 0.3.0 (c9cda3a).

## [0.2.0] - 2026-06-26

### Added

- M2a: OSCAL Assessment Results writer with a fail-closed five-value to binary projection, plus CLI integration through `--oscal` (9d52139).
- M2b: Markdown auditor narrative renderer with CLI integration (d20c73a).
- M2c: confidence derived from actual retrieved evidence coverage rather than model self-report (476dd14).
- Shape validation of `submit_judgment` at the agent trust boundary (2d787f2).
- README, demo script, and the 0.1.0 version bump (1d9f0e3).

### Changed

- README implementation ledger synced to M1 completion, with demo recordings added (cdf2b69) and wording clarified (c25fc50).
- README synced to the shipped M2 surface: OSCAL writer, narrative renderer, confidence-as-coverage (ce38fe2).
- ISA closed out for M2b and M2c (fb90fc9, f01fb8f).

## [0.1.0] - 2026-06-10

### Added

- M0 scaffold: CLI, shared types, control loader, fixture provider, and evidence store (9b00bbf).
- M1: Anthropic tool-use loop, fail-closed citation guard, and the assessment runner (b247cdd).

[0.6.1]: https://github.com/joseruiz1571/mlassure/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/joseruiz1571/mlassure/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/joseruiz1571/mlassure/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/joseruiz1571/mlassure/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/joseruiz1571/mlassure/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/joseruiz1571/mlassure/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/joseruiz1571/mlassure/releases/tag/v0.1.0
