/** Native registration names identify the payload schema. An MCP provider may
 * reuse a suffix without implementing the native question contract. */
export const isQuestionTool = (name: string) => name === "ask_user_question";

// Registered pi-subagents tools and supported historical names. Qualified MCP
// names do not acquire these schemas by sharing the final name segment.
const subagentTools = new Set([
  "subagent", "subagents", "subagent_launch", "subagent_command",
  "subagent_supervisor", "subagent_supervision", "subagents_enable",
  "subagent_message", "contact_supervisor",
]);
const fleetTools = new Set(["fleet_status", "mcp__fleet_status"]);
export const isSubagentTool = (name: string) => subagentTools.has(name);
export const isNativeSubagentTool = (name: string) => isSubagentTool(name) || fleetTools.has(name);

/** Only exact, explicitly configured tool/status pairs extend the success contract. */
export function groupableToolStatuses(value: unknown): Map<string, Set<string>> {
  const rules = new Map<string, Set<string>>();
  if (!value || typeof value !== "object" || Array.isArray(value)) return rules;
  for (const [tool, statuses] of Object.entries(value)) {
    if (Array.isArray(statuses) && statuses.every(status => typeof status === "string" && status.trim().length > 0)) {
      rules.set(tool, new Set(statuses));
    }
  }
  return rules;
}

export type ToolStatus = "pending" | "running" | "success" | "failed" | "cancelled" | "unavailable" | "unanswered" | "answered" | "notice";
export const compactLabel = (value: unknown) => String(value ?? "").slice(0, 240).replace(/[\uD800-\uDBFF]$/, "").replace(/[\x00-\x1f\x7f-\x9f]|\p{Cf}/gu, " ").trim();
export const isCompletionStatus = (value: unknown) => value === "success" || value === "ok" || value === "completed";

export function toolStatus(name: string, result: any, partial = false, error = false, grouped?: ReadonlyMap<string, ReadonlySet<string>>): { status: ToolStatus; note?: string } {
  if (error || result?.isError) return { status: "failed" };
  if (isSubagentTool(name) && result?.details?.steering?.state === "failed") return { status: "failed" };
  if (partial) return { status: "running" };
  // CodeContent separately decides if its nested calls are safe to group.
  if (name === "codemode") return { status: "success" };
  const details = result?.details;
  if (isSubagentTool(name) && details?.steering?.state === "partial") return { status: "notice", note: "Partial steering result" };
  if (isQuestionTool(name)) {
    const status = details?.status;
    if (status === "answered") return { status: Array.isArray(details.answers) && details.answers.length ? "answered" : "unanswered" };
    if (["cancelled", "unavailable"].includes(status)) return { status };
    return { status: "unanswered" };
  }
  if (["bash", "powershell"].includes(name) && typeof details?.exitCode === "number" && details.exitCode !== 0) return { status: "failed" };
  const recorded = details?.status;
  if (recorded !== undefined && typeof recorded !== "string") return { status: "notice", note: "Unrecognized status format" };
  if (typeof recorded === "string" && !isCompletionStatus(recorded)) {
    if (grouped?.get(name)?.has(recorded)) return { status: "success", note: compactLabel(recorded) };
    return { status: "notice", note: `Recorded status: ${compactLabel(recorded)}` };
  }
  return { status: "success" };
}
