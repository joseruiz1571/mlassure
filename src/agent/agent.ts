import type { ControlItem, AssessmentTarget, Judgment, RawEvidence } from "../types.js";
import type { EvidenceProvider } from "../providers/evidence-provider.interface.js";
import type { LlmProvider, LlmToolResultBlock } from "../llm/llm-provider.interface.js";
import { EvidenceStore } from "../store/evidence-store.js";
import { buildToolDefs, SUBMIT_JUDGMENT_TOOL } from "../tools/registry.js";
import { executeCollector, isKnownCollector } from "../tools/executor.js";
import { buildSystemPrompt, buildInitialMessage, DEFAULT_WORDING } from "./prompts.js";
import { validateCitations, UncitedVerdictError } from "../guard/citation-guard.js";
import { parseJudgment } from "../guard/judgment-validator.js";
import { findDeterministicCheck } from "./deterministic-checks.js";

const MAX_ITERATIONS = 10;

export type AssessControlResult = {
  judgment: Judgment;
  store: EvidenceStore;
  iterations: number;
  /** Every collector name actually invoked this run, regardless of what it returned. */
  calledCollectors: Set<string>;
  /** Collector names whose evidence appears in the final judgment's evidenceCited. */
  citedCollectors: Set<string>;
  /**
   * What the LLM provider reported across this control's calls. Present only
   * when the agent loop ran; a code-determined verdict makes no LLM call and
   * carries none.
   */
  llm?: LlmRunRecord;
};

/**
 * Per-control record of what the provider said it served and used. Token
 * counts are sums over the calls that reported usage; `callsReportingUsage`
 * says how many did, so a partial sum is never read as a total.
 */
export type LlmRunRecord = {
  calls: number;
  /** Distinct model ids the provider reported, in first-seen order. */
  servedModels: string[];
  callsReportingUsage: number;
  inputTokens: number;
  outputTokens: number;
};

/**
 * Thrown when a `deterministic`-pattern control has no registered check
 * function. This should be UNREACHABLE in practice — `runAssessment()`'s
 * preflight (`assessment-runner.ts`) walks the whole control set and aborts
 * before any control runs if any deterministic control is missing a check.
 * This throw is a defensive invariant, not a recoverable per-control error:
 * it must never be caught and turned into a judgment/coverage-math result,
 * because a silent LLM fallback here would produce a report claiming
 * code-determination while actually LLM-judged — the exact evidence-integrity
 * defect this project exists to prevent (M3d advisor decision).
 */
export class MissingDeterministicCheckError extends Error {
  constructor(controlId: string) {
    super(
      `No deterministic check registered for control "${controlId}" — see DETERMINISTIC_CHECKS in deterministic-checks.ts. This should have been caught by the preflight in runAssessment().`
    );
    this.name = "MissingDeterministicCheckError";
  }
}

/**
 * Thrown by `runAssessment()`'s preflight (`assessment-runner.ts`) — the
 * reachable-in-practice sibling of `MissingDeterministicCheckError` above.
 * A caller wanting to `instanceof`-branch on "missing deterministic check"
 * should catch THIS type; `MissingDeterministicCheckError` is the defensive,
 * should-be-unreachable in-function guard. Named and exported so both are
 * equally catchable, not just the theoretically-dead one (code-reviewer
 * finding, M3d).
 */
export class MissingDeterministicChecksError extends Error {
  constructor(public readonly controlIds: readonly string[]) {
    super(
      `Missing deterministic check(s) for: ${controlIds.join(", ")}. ` +
        `See DETERMINISTIC_CHECKS in src/agent/deterministic-checks.ts. ` +
        `Aborting before any control is assessed.`
    );
    this.name = "MissingDeterministicChecksError";
  }
}

/**
 * Thrown by `runAssessment()`'s preflight when a control set names a
 * collector the provider does not offer. Collector names are strings (M8a),
 * so this is where a control-set typo or a control set run against the wrong
 * target family is caught — before any control is assessed, with every
 * offending pair listed at once.
 */
export class UnknownCollectorsError extends Error {
  constructor(
    public readonly family: string,
    public readonly unknown: readonly { controlId: string; collector: string }[]
  ) {
    super(
      `Control set names collector(s) the "${family}" provider does not offer: ` +
        unknown.map((u) => `${u.controlId} → ${u.collector}`).join(", ") +
        `. Aborting before any control is assessed.`
    );
    this.name = "UnknownCollectorsError";
  }
}

/**
 * Thrown by `runAssessment()`'s preflight when the provider's own catalog
 * cannot be offered to the model: a collector named like the judgment tool,
 * or a name outside the tool-name grammar.
 */
export class InvalidCollectorCatalogError extends Error {
  constructor(
    public readonly family: string,
    public readonly problems: readonly string[]
  ) {
    super(
      `Provider "${family}" has an unusable collector catalog: ${problems.join("; ")}. Aborting before any control is assessed.`
    );
    this.name = "InvalidCollectorCatalogError";
  }
}

/**
 * Thrown when a deterministic control's registered check was written for a
 * different family than the provider in use. Control ids are not unique
 * across families; without this, one family's rule would run against
 * another family's evidence and report a confident verdict about nothing.
 */
export class DeterministicCheckFamilyError extends Error {
  constructor(
    public readonly mismatches: readonly { controlId: string; checkFamily: string }[],
    public readonly family: string
  ) {
    super(
      `Deterministic check(s) registered for another family than the "${family}" provider: ` +
        mismatches.map((m) => `${m.controlId} (check is for "${m.checkFamily}")`).join(", ") +
        `. Aborting before any control is assessed.`
    );
    this.name = "DeterministicCheckFamilyError";
  }
}

/**
 * Thrown by `runAssessment()`'s preflight when a control set that names its
 * family (M8b) is run against a provider of another family.
 */
export class ControlSetFamilyError extends Error {
  constructor(
    public readonly controlSetFamily: string,
    public readonly family: string
  ) {
    super(
      `Control set is written for the "${controlSetFamily}" family but the target's provider is "${family}". Aborting before any control is assessed.`
    );
    this.name = "ControlSetFamilyError";
  }
}

export async function assessControl(
  control: ControlItem,
  target: AssessmentTarget,
  provider: EvidenceProvider,
  llm: LlmProvider
): Promise<AssessControlResult> {
  const wording = provider.wording ?? DEFAULT_WORDING;

  // Attestation is a property of the PATTERN, not of how many collectors happen
  // to be tagged — human sign-off cannot be evidenced by any amount of AWS API
  // data, so this control never invokes the LLM or any collector, regardless of
  // what `control.collectors` contains. Gating on `collectors.length === 0`
  // instead would be wrong: it conflates "genuinely requires human attestation"
  // with "happens to have no collectors configured yet."
  if (control.pattern === "attestation") {
    return {
      judgment: {
        controlId: control.id,
        status: "insufficient-evidence",
        confidence: "high",
        rationale:
          `This control's pattern is "attestation": conformance cannot be determined from ${wording.attestationEvidence} under any circumstance, so no collectors were invoked and no LLM assessment was run.`,
        evidenceCited: [],
        gaps: [
          "Requires human attestation — see the control's intent for the specific sign-off required. This verdict was generated directly from the control's pattern, without an LLM call.",
        ],
      },
      store: new EvidenceStore(),
      iterations: 0,
      calledCollectors: new Set(),
      citedCollectors: new Set(),
    };
  }

  // Deterministic: a code-level check, keyed by control ID (not pattern) since
  // each deterministic control's rule is genuinely different code. Fail-loud,
  // never a silent LLM fallback — see MissingDeterministicCheckError.
  if (control.pattern === "deterministic") {
    const check = findDeterministicCheck(control.id);
    if (!check) {
      throw new MissingDeterministicCheckError(control.id);
    }
    // Same defensive footing as the missing-check throw: the preflight is the
    // reachable guard, this one keeps a direct caller from running one
    // family's rule against another family's provider.
    if (check.family !== provider.family) {
      throw new DeterministicCheckFamilyError([
        { controlId: control.id, checkFamily: check.family },
      ], provider.family);
    }
    return check.run(control, target, provider);
  }

  const store = new EvidenceStore();
  const tools = [...buildToolDefs(control.collectors, provider), SUBMIT_JUDGMENT_TOOL];
  const systemPrompt = buildSystemPrompt(control, wording);
  const calledCollectors = new Set<string>();
  // Collector identity is only known at the point of the tool call (block.name);
  // Evidence.source is a provider-defined free-text string unrelated to the
  // collector function name, so this map is the only reliable way to recover
  // "which collector produced this evidence id" later, at judgment time.
  const evidenceIdToCollector = new Map<string, string>();

  const messages: Array<{
    role: "user" | "assistant";
    content: unknown;
  }> = [{ role: "user", content: buildInitialMessage(target, wording) }];

  const llmRecord: LlmRunRecord = {
    calls: 0,
    servedModels: [],
    callsReportingUsage: 0,
    inputTokens: 0,
    outputTokens: 0,
  };

  for (let iteration = 1; iteration <= MAX_ITERATIONS; iteration++) {
    const response = await llm.complete({
      systemPrompt,
      messages: messages as Parameters<typeof llm.complete>[0]["messages"],
      tools,
    });

    llmRecord.calls += 1;
    if (typeof response.model === "string" && response.model !== "" &&
        !llmRecord.servedModels.includes(response.model)) {
      llmRecord.servedModels.push(response.model);
    }
    if (response.usage !== undefined) {
      llmRecord.callsReportingUsage += 1;
      llmRecord.inputTokens += response.usage.inputTokens;
      llmRecord.outputTokens += response.usage.outputTokens;
    }

    messages.push({ role: "assistant", content: response.content });

    if (response.stopReason === "end_turn") {
      throw new Error(
        `Agent ended without calling submit_judgment (iteration ${iteration})`
      );
    }
    if (response.stopReason === "max_tokens") {
      throw new Error(
        `Agent response was truncated (max_tokens) at iteration ${iteration} — increase maxTokens`
      );
    }

    const toolResults: LlmToolResultBlock[] = [];
    let pendingJudgment: Judgment | null = null;

    // Process collector tool calls first, then submit_judgment
    const sortedBlocks = response.content
      .filter((b) => b.type === "tool_use")
      .sort((a, b) => {
        if (a.name === "submit_judgment") return 1;
        if (b.name === "submit_judgment") return -1;
        return 0;
      });

    for (const block of sortedBlocks) {
      if (block.type !== "tool_use") continue;

      if (block.name === "submit_judgment") {
        const judgment = parseJudgment(block.input, control.id);
        try {
          validateCitations(judgment, store);
        } catch (err) {
          // M8c: an uncited conformance verdict goes back to the model, which
          // can still collect and cite, or submit an honest verdict, inside
          // the iteration cap. Every other guard failure (a phantom id)
          // still ends the run, as before.
          if (!(err instanceof UncitedVerdictError)) throw err;
          toolResults.push({
            type: "tool_result",
            tool_use_id: block.id,
            content: `Judgment refused: ${err.message}`,
          });
          continue;
        }
        pendingJudgment = judgment;
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: "Judgment accepted.",
        });
      } else if (isKnownCollector(block.name, provider)) {
        // isKnownCollector checks the PROVIDER catalog, not control.collectors —
        // it permits executing any collector the provider offers, regardless of
        // whether this control tagged it as relevant. That's fine for execution
        // (out-of-scope evidence is still real evidence), but coverage tracking must
        // stay bounded by the tagged set, or a model deviation calling/citing an
        // untagged collector could push citedCollectors.size past control.collectors
        // .length and produce an evidenceCoverage ratio above 1.0.
        if (control.collectors.includes(block.name)) {
          calledCollectors.add(block.name);
        }
        let resultContent: string;
        try {
          const result = await executeCollector(block.name, provider, target);
          const rawItems: RawEvidence[] = Array.isArray(result)
            ? result
            : result != null
            ? [result]
            : [];

          const storedItems = rawItems.map((r) => store.add(r));
          for (const item of storedItems) {
            evidenceIdToCollector.set(item.id, block.name);
          }

          resultContent =
            storedItems.length > 0
              ? JSON.stringify(
                  storedItems.map((e) => ({
                    id: e.id,
                    source: e.source,
                    payload: e.payload,
                  }))
                )
              : JSON.stringify(null);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // A duplicate evidence id across collectors is a provider/collector
          // defect, not a transient AWS failure — it means real evidence was
          // silently dropped from the store. Must not look identical to "AWS
          // call failed" in the only place this would otherwise be visible.
          if (message.startsWith("Duplicate evidence id:")) {
            console.error(
              `[mlassure] EVIDENCE INTEGRITY ERROR — control ${control.id}, collector "${block.name}": ${message}`
            );
          }
          resultContent = `Error collecting evidence: ${message}`;
          toolResults.push({
            type: "tool_result",
            tool_use_id: block.id,
            content: resultContent,
          });
          continue;
        }

        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: resultContent,
        });
      } else {
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: `Unknown tool: "${block.name}"`,
        });
      }
    }

    messages.push({ role: "user", content: toolResults });

    if (pendingJudgment !== null) {
      const citedCollectors = new Set<string>();
      for (const id of pendingJudgment.evidenceCited) {
        const collector = evidenceIdToCollector.get(id);
        // Same tagged-set bound as calledCollectors above — an untagged collector's
        // evidence can still be cited (citation-guard only checks the id exists in
        // the store), but it must never count toward THIS control's coverage ratio.
        if (collector !== undefined && control.collectors.includes(collector)) {
          citedCollectors.add(collector);
        }
      }
      return {
        judgment: pendingJudgment,
        store,
        iterations: iteration,
        calledCollectors,
        citedCollectors,
        llm: llmRecord,
      };
    }
  }

  throw new Error(
    `Agent exceeded ${MAX_ITERATIONS} iterations without submitting a judgment`
  );
}
