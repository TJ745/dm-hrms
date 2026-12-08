import { z } from "zod";

/**
 * Workflow definitions (MODULES O, DATABASE.md §3.14). Steps are stored as JSON in
 * `workflow_definition_version.steps` and copied into each instance's snapshot, so a
 * definition change never affects running instances.
 */
export const WORKFLOW_STEPS_SCHEMA_VERSION = 1;

/** Subject attributes that conditions can test: leave days, loan amount, department, grade… */
export type SubjectAttributes = Readonly<Record<string, string | number | boolean | null>>;

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { attr: string; op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte"; value: string | number | boolean | null }
  | { attr: string; op: "in"; value: (string | number)[] };

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionSchema).min(1).max(20) }),
    z.object({ any: z.array(conditionSchema).min(1).max(20) }),
    z.object({ not: conditionSchema }),
    z.object({
      attr: z.string().min(1).max(60),
      op: z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]),
      value: scalar,
    }),
    z.object({
      attr: z.string().min(1).max(60),
      op: z.literal("in"),
      value: z
        .array(z.union([z.string(), z.number()]))
        .min(1)
        .max(100),
    }),
  ]),
);

/**
 * Who approves a step (MODULES O). Manager and department-head resolvers read the org
 * directory (employees and reporting lines, Phase 8); `role` picks holders of a role whose
 * scope contains the subject; `member` names one member.
 */
export const resolverSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("manager"), levels: z.number().int().min(1).max(5).default(1) }),
  z.object({ kind: z.literal("department_head") }),
  z.object({ kind: z.literal("role"), roleId: z.uuid() }),
  z.object({ kind: z.literal("member"), membershipId: z.uuid() }),
]);
export type Resolver = z.infer<typeof resolverSchema>;

/**
 * - single: one decision completes the step (if the resolver finds several people, the
 *   first to act decides and the others' tasks close);
 * - parallel_all: every assignee must approve;
 * - parallel_any: the first approval completes the step.
 * A rejection or a request for changes ends the instance in every mode.
 */
export const STEP_MODES = ["single", "parallel_all", "parallel_any"] as const;
export type StepMode = (typeof STEP_MODES)[number];

export const stepSchema = z.object({
  resolver: resolverSchema,
  mode: z.enum(STEP_MODES).default("single"),
  /** SLA in hours: sets the task due date. Reminders and escalation arrive in Phase 14. */
  slaHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .optional(),
  /** The step is skipped when this holds for the subject. */
  skipIf: conditionSchema.optional(),
  /** Role whose holders get the task when the resolver finds nobody (preset: HR Admin). */
  fallbackRoleId: z.uuid().optional(),
});
export type Step = z.infer<typeof stepSchema>;

export const stepsSchema = z.array(stepSchema).min(1).max(10);

export function evaluate(condition: Condition, attrs: SubjectAttributes): boolean {
  if ("all" in condition) return condition.all.every((c) => evaluate(c, attrs));
  if ("any" in condition) return condition.any.some((c) => evaluate(c, attrs));
  if ("not" in condition) return !evaluate(condition.not, attrs);

  const actual = attrs[condition.attr];
  if (actual === undefined) return false;
  switch (condition.op) {
    case "eq":
      return actual === condition.value;
    case "ne":
      return actual !== condition.value;
    case "in":
      return (typeof actual === "string" || typeof actual === "number") && condition.value.includes(actual);
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (typeof actual !== "number" || typeof condition.value !== "number") return false;
      const v = condition.value;
      return condition.op === "gt"
        ? actual > v
        : condition.op === "gte"
          ? actual >= v
          : condition.op === "lt"
            ? actual < v
            : actual <= v;
    }
  }
}

export type DefinitionCandidate = { id: string; priority: number; condition: Condition | null };

/**
 * Picks the definition for a subject: the highest priority whose condition holds (a definition
 * without a condition always matches). Ties go to the lowest ID, so the choice is stable.
 */
export function selectDefinition<D extends DefinitionCandidate>(
  definitions: readonly D[],
  attrs: SubjectAttributes,
): D | null {
  const matching = definitions.filter((d) => d.condition === null || evaluate(d.condition, attrs));
  matching.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return matching[0] ?? null;
}
