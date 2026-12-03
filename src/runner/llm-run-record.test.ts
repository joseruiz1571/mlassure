import { describe, it, expect } from "bun:test";
import { runAssessment } from "./assessment-runner.js";
import { terminalReportLines } from "../cli/summary.js";
import type { LlmProvider, LlmCompletionResult } from "../llm/llm-provider.interface.js";
import { awsSageMakerProvider } from "../providers/aws-sagemaker.js";
import type { ControlItem, ControlSet, AssessmentTarget, RawEvidence } from "../types.js";
import { randomUUID } from "node:crypto";

// The report records what the provider said it served and used. Found
// missing by the live PoC-10.2 run of 2026-12-03: the provider returned both
// and nothing copied them onto the report.

const TARGET: AssessmentTarget = { modelName: "test-model", endpointName: "test-endpoint" };

function raw(source: string, payload: unknown): RawEvidence {
  return { id: randomUUID(), source, retrievedAt: new Date().toISOString(), payload };
}

const provider = awsSageMakerProvider({
  getModelRegistryEntry: async () => null,
  getModelCard: async () => null,
  getEndpointConfig: async () => null,
  getDataCaptureConfig: async () => raw("data-capture", { enabled: true }),
  getModelMonitorSchedules: async () => [],
  getKMSConfig: async () => null,
  getEndpointNetworkConfig: async () => null,
  getEndpointExecutionRole: async () => null,
  getCloudTrailEvents: async () => [],
});

const SYNTHESIS: ControlItem = {
  id: "LLM-1",
  framework: "SP 800-53",
  pattern: "synthesis",
  intent: "Data capture is enabled.",
  collectors: ["getDataCaptureConfig"],
};
const ATTESTATION: ControlItem = {
  id: "ATT-1",
  framework: "SP 800-53",
  pattern: "attestation",
  intent: "A human signs off.",
  collectors: [],
};

type Extra = Pick<LlmCompletionResult, "model" | "usage">;

/** Two calls per control: collect, then cite what came back. `extras[n]` decorates call n. */
function scriptedLlm(extras: Extra[]): LlmProvider {
  let call = 0;
  return {
    async complete(params): Promise<LlmCompletionResult> {
      const extra = extras[call] ?? {};
      call++;
      if (call % 2 === 1) {
        return {
          stopReason: "tool_use",
          content: [{ type: "tool_use", id: `tu-${call}`, name: "getDataCaptureConfig", input: {} }],
          ...extra,
        };
      }
      const last = params.messages[params.messages.length - 1] as { content: { type: string; content: string }[] };
      const ids = last.content
        .filter((b) => b.type === "tool_result")
        .map((b) => JSON.parse(b.content)[0].id as string);
      return {
        stopReason: "tool_use",
        content: [
          {
            type: "tool_use",
            id: `tu-${call}`,
            name: "submit_judgment",
            input: {
              controlId: "LLM-1",
              status: "satisfied",
              confidence: "high",
              rationale: "Data capture is enabled.",
              evidenceCited: ids,
              gaps: [],
            },
          },
        ],
        ...extra,
      };
    },
  };
}

const set = (...controls: ControlItem[]): ControlSet => ({ version: "test-1.0", controls });

describe("report records the served model and token usage", () => {
  it("copies the served model and summed usage onto the control result and the report", async () => {
    const llm = scriptedLlm([
      { model: "claude-sonnet-4-6-20260101", usage: { inputTokens: 1000, outputTokens: 50 } },
      { model: "claude-sonnet-4-6-20260101", usage: { inputTokens: 1400, outputTokens: 210 } },
    ]);
    const report = await runAssessment(set(SYNTHESIS, ATTESTATION), TARGET, provider, llm);

    const judged = report.results[0]!;
    expect(judged.llmServedModels).toEqual(["claude-sonnet-4-6-20260101"]);
    expect(judged.llmUsage).toEqual({ calls: 2, callsReportingUsage: 2, inputTokens: 2400, outputTokens: 260 });

    expect(report.llmServedModels).toEqual(["claude-sonnet-4-6-20260101"]);
    expect(report.llmUsage).toEqual({ calls: 2, callsReportingUsage: 2, inputTokens: 2400, outputTokens: 260 });
  });

  it("a code-determined control carries neither field", async () => {
    const llm = scriptedLlm([
      { model: "m-1", usage: { inputTokens: 1, outputTokens: 1 } },
      { model: "m-1", usage: { inputTokens: 1, outputTokens: 1 } },
    ]);
    const report = await runAssessment(set(SYNTHESIS, ATTESTATION), TARGET, provider, llm);
    const attested = report.results[1]!;
    expect("llmServedModels" in attested).toBe(false);
    expect("llmUsage" in attested).toBe(false);
  });

  it("a provider that reports neither leaves the report's key set unchanged", async () => {
    const report = await runAssessment(set(SYNTHESIS), TARGET, provider, scriptedLlm([]));
    expect("llmServedModels" in report).toBe(false);
    expect("llmUsage" in report).toBe(false);
    expect("llmServedModels" in report.results[0]!).toBe(false);
    expect("llmUsage" in report.results[0]!).toBe(false);
    expect(terminalReportLines(report).some((l) => /Model served|Tokens:/.test(l))).toBe(false);
  });

  it("usage reported by only some calls is a partial sum that says so", async () => {
    const llm = scriptedLlm([{ model: "m-1" }, { model: "m-1", usage: { inputTokens: 700, outputTokens: 30 } }]);
    const report = await runAssessment(set(SYNTHESIS), TARGET, provider, llm);
    expect(report.llmUsage).toEqual({ calls: 2, callsReportingUsage: 1, inputTokens: 700, outputTokens: 30 });
    expect(terminalReportLines(report)).toContain(
      "  Tokens: 700 in, 30 out over 2 LLM calls (reported by 1 of them)"
    );
  });

  it("two different served ids are both kept, in first-seen order, and printed", async () => {
    const llm = scriptedLlm([{ model: "m-b" }, { model: "m-a" }]);
    const report = await runAssessment(set(SYNTHESIS), TARGET, provider, llm);
    expect(report.llmServedModels).toEqual(["m-b", "m-a"]);
    expect("llmUsage" in report).toBe(false);
    expect(terminalReportLines(report)).toContain("\n  Model served: m-b, m-a");
  });
});
