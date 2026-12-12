"use client";

import { Button } from "@dmhr/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { type Condition, STEP_MODES, type Step, type StepMode, type SubjectAttribute } from "@dmhr/workflows";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { TextField } from "@/components/form";
import { ActionForm } from "../employees/form-kit";
import { SelectField } from "../organization/org-ui";
import { saveDefinitionAction } from "./actions";

type Named = { id: string; nameAr: string; nameEn: string };
type Leaf = Extract<Condition, { attr: string }>;
type Rule = { attr: string; op: string; value: string };

type StepDraft = {
  key: number;
  kind: "manager" | "department_head" | "role" | "member";
  levels: string;
  roleId: string;
  membershipId: string;
  mode: StepMode;
  slaHours: string;
  fallbackRoleId: string;
  skip: Rule | null;
  /** A skip rule the editor can't show (set up another way): kept as it was. */
  skipRaw: Condition | null;
};

export type EditorDefinition = {
  id: string | null;
  subjectType: string;
  companyId: string | null;
  nameAr: string;
  nameEn: string;
  priority: number;
  condition: Condition | null;
  steps: Step[];
};

export type EditorOptions = {
  attributes: readonly SubjectAttribute[];
  companies: Named[];
  roles: Named[];
  members: { id: string; name: string }[];
};

const OPS: Record<SubjectAttribute["kind"], readonly string[]> = {
  number: ["gt", "gte", "lt", "lte", "eq", "ne"],
  boolean: ["eq"],
  choice: ["eq", "ne"],
};

const isLeaf = (c: Condition): c is Leaf => "attr" in c;

function toRule(c: Condition): Rule | null {
  if (!isLeaf(c) || c.op === "in") return null;
  return { attr: c.attr, op: c.op, value: c.value === null ? "" : String(c.value) };
}

/** The rules of a condition the editor can show: one rule, or "all of" plain rules. */
function rulesOf(c: Condition | null): Rule[] | null {
  if (c === null) return [];
  const leaves = "all" in c ? c.all : [c];
  const rules = leaves.map(toRule);
  return rules.every((r) => r !== null) ? (rules as Rule[]) : null;
}

function leafOf(rule: Rule, attributes: readonly SubjectAttribute[]): Leaf | null {
  const a = attributes.find((x) => x.key === rule.attr);
  if (!a || rule.value === "") return null;
  const value = a.kind === "number" ? Number(rule.value) : a.kind === "boolean" ? rule.value === "true" : rule.value;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return { attr: rule.attr, op: rule.op as Leaf["op"] & string, value } as Leaf;
}

let nextKey = 1;

function draftOf(step: Step): StepDraft {
  const r = step.resolver;
  const skip = step.skipIf ? toRule(step.skipIf) : null;
  return {
    key: nextKey++,
    kind: r.kind,
    levels: r.kind === "manager" ? String(r.levels) : "1",
    roleId: r.kind === "role" ? r.roleId : "",
    membershipId: r.kind === "member" ? r.membershipId : "",
    mode: step.mode,
    slaHours: step.slaHours ? String(step.slaHours) : "",
    fallbackRoleId: step.fallbackRoleId ?? "",
    skip,
    skipRaw: step.skipIf && !skip ? step.skipIf : null,
  };
}

function stepOf(d: StepDraft, attributes: readonly SubjectAttribute[]): Record<string, unknown> {
  const resolver =
    d.kind === "manager"
      ? { kind: "manager", levels: Number(d.levels) || 1 }
      : d.kind === "role"
        ? { kind: "role", roleId: d.roleId }
        : d.kind === "member"
          ? { kind: "member", membershipId: d.membershipId }
          : { kind: "department_head" };
  const skipIf = d.skipRaw ?? (d.skip ? leafOf(d.skip, attributes) : null);
  return {
    resolver,
    mode: d.mode,
    ...(d.slaHours ? { slaHours: Number(d.slaHours) } : {}),
    ...(d.fallbackRoleId ? { fallbackRoleId: d.fallbackRoleId } : {}),
    ...(skipIf ? { skipIf } : {}),
  };
}

function RuleFields({
  rule,
  attributes,
  onChange,
  onRemove,
  legend,
}: {
  rule: Rule;
  attributes: readonly SubjectAttribute[];
  onChange: (rule: Rule) => void;
  onRemove: () => void;
  legend: string;
}) {
  const t = useTranslations("workflows.editor");
  const id = useId();
  const attr = attributes.find((a) => a.key === rule.attr) ?? attributes[0]!;
  return (
    <fieldset className="flex flex-wrap items-end gap-2 rounded-md border p-3">
      <legend className="sr-only">{legend}</legend>
      <label className="flex flex-col gap-1" htmlFor={`${id}-a`}>
        <span className="text-caption text-muted-foreground">{t("attribute")}</span>
        <select
          id={`${id}-a`}
          className="h-9 rounded-md border bg-background px-2"
          value={attr.key}
          onChange={(e) => {
            const next = attributes.find((a) => a.key === e.target.value)!;
            onChange({ attr: next.key, op: OPS[next.kind][0]!, value: "" });
          }}
        >
          {attributes.map((a) => (
            <option key={a.key} value={a.key}>
              {t(`attributes.${a.key}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1" htmlFor={`${id}-o`}>
        <span className="text-caption text-muted-foreground">{t("operator")}</span>
        <select
          id={`${id}-o`}
          className="h-9 rounded-md border bg-background px-2"
          value={rule.op}
          onChange={(e) => onChange({ ...rule, attr: attr.key, op: e.target.value })}
        >
          {OPS[attr.kind].map((op) => (
            <option key={op} value={op}>
              {t(`ops.${op}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1" htmlFor={`${id}-v`}>
        <span className="text-caption text-muted-foreground">{t("value")}</span>
        {attr.kind === "number" ? (
          <input
            id={`${id}-v`}
            type="number"
            dir="ltr"
            className="h-9 w-32 rounded-md border bg-background px-2"
            value={rule.value}
            onChange={(e) => onChange({ ...rule, attr: attr.key, value: e.target.value })}
          />
        ) : (
          <select
            id={`${id}-v`}
            className="h-9 rounded-md border bg-background px-2"
            value={rule.value}
            onChange={(e) => onChange({ ...rule, attr: attr.key, value: e.target.value })}
          >
            <option value="">{t("choose")}</option>
            {(attr.kind === "boolean" ? ["true", "false"] : attr.options).map((o) => (
              <option key={o} value={o}>
                {t(`values.${o}`)}
              </option>
            ))}
          </select>
        )}
      </label>
      <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
        <Trash2Icon aria-hidden />
        {t("removeRule")}
      </Button>
    </fieldset>
  );
}

export function DefinitionEditor({
  slug,
  definition,
  options,
}: {
  slug: string;
  definition: EditorDefinition;
  options: EditorOptions;
}) {
  const t = useTranslations("workflows.editor");
  const ar = useLocale() === "ar";
  const name = (n: Named) => (ar ? n.nameAr : n.nameEn);
  const attributes = options.attributes;
  const initialRules = rulesOf(definition.condition);
  const [rules, setRules] = useState<Rule[]>(initialRules ?? []);
  const rawCondition = initialRules === null ? definition.condition : null;
  const [steps, setSteps] = useState<StepDraft[]>(
    definition.steps.length > 0
      ? definition.steps.map(draftOf)
      : [draftOf({ resolver: { kind: "manager", levels: 1 }, mode: "single" })],
  );
  const update = (key: number, patch: Partial<StepDraft>) =>
    setSteps((all) => all.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (index: number, by: -1 | 1) =>
    setSteps((all) => {
      const next = [...all];
      const [s] = next.splice(index, 1);
      next.splice(index + by, 0, s!);
      return next;
    });

  const leaves = rules.map((r) => leafOf(r, attributes)).filter((l): l is Leaf => l !== null);
  const condition = rawCondition ?? (leaves.length === 0 ? null : leaves.length === 1 ? leaves[0] : { all: leaves });
  const roleOptions = options.roles.map((r) => ({ value: r.id, label: name(r) }));
  const memberOptions = options.members.map((m) => ({ value: m.id, label: m.name }));

  return (
    <ActionForm
      action={saveDefinitionAction.bind(null, slug)}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="definitionId" value={definition.id ?? ""} />
          <input type="hidden" name="subjectType" value={definition.subjectType} />
          <input type="hidden" name="condition" value={JSON.stringify(condition)} />
          <input type="hidden" name="steps" value={JSON.stringify(steps.map((s) => stepOf(s, attributes)))} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="nameAr"
              dir="rtl"
              lang="ar"
              required
              maxLength={100}
              label={t("nameAr")}
              defaultValue={definition.nameAr}
              errors={errors("nameAr")}
            />
            <TextField
              name="nameEn"
              dir="ltr"
              lang="en"
              required
              maxLength={100}
              label={t("nameEn")}
              defaultValue={definition.nameEn}
              errors={errors("nameEn")}
            />
            <SelectField
              name="companyId"
              label={t("company")}
              hint={t("companyHint")}
              noneLabel={t("allCompanies")}
              defaultValue={definition.companyId ?? ""}
              options={options.companies.map((c) => ({ value: c.id, label: name(c) }))}
              errors={errors("companyId")}
            />
            <TextField
              name="priority"
              type="number"
              dir="ltr"
              min={0}
              max={1000}
              label={t("priority")}
              hint={t("priorityHint")}
              defaultValue={String(definition.priority)}
              errors={errors("priority")}
            />
          </div>

          <section className="flex flex-col gap-3" aria-labelledby="wf-when">
            <h2 id="wf-when" className="text-h3 font-semibold">
              {t("when")}
            </h2>
            <p className="text-muted-foreground">{t("whenHint")}</p>
            {rawCondition ? (
              <p className="text-muted-foreground">{t("rawCondition")}</p>
            ) : (
              <>
                {rules.map((rule, i) => (
                  <RuleFields
                    key={i}
                    legend={t("ruleN", { n: i + 1 })}
                    rule={rule}
                    attributes={attributes}
                    onChange={(r) => setRules((all) => all.map((x, j) => (j === i ? r : x)))}
                    onRemove={() => setRules((all) => all.filter((_, j) => j !== i))}
                  />
                ))}
                {attributes.length > 0 && rules.length < 10 ? (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setRules((all) => [
                          ...all,
                          { attr: attributes[0]!.key, op: OPS[attributes[0]!.kind][0]!, value: "" },
                        ])
                      }
                    >
                      <PlusIcon aria-hidden />
                      {t("addRule")}
                    </Button>
                  </div>
                ) : null}
                {attributes.length === 0 ? <p className="text-muted-foreground">{t("noAttributes")}</p> : null}
              </>
            )}
            {errors("condition") ? <p className="text-caption text-danger">{errors("condition")!.join(" ")}</p> : null}
          </section>

          <section className="flex flex-col gap-3" aria-labelledby="wf-steps">
            <h2 id="wf-steps" className="text-h3 font-semibold">
              {t("steps")}
            </h2>
            <ol className="flex flex-col gap-3">
              {steps.map((s, i) => (
                <li key={s.key}>
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between gap-2">
                      <CardTitle>
                        <h3>{t("stepN", { n: i + 1 })}</h3>
                      </CardTitle>
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                          aria-label={t("moveUp", { n: i + 1 })}
                        >
                          <ArrowUpIcon aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={i === steps.length - 1}
                          onClick={() => move(i, 1)}
                          aria-label={t("moveDown", { n: i + 1 })}
                        >
                          <ArrowDownIcon aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={steps.length === 1}
                          onClick={() => setSteps((all) => all.filter((x) => x.key !== s.key))}
                          aria-label={t("removeStep", { n: i + 1 })}
                        >
                          <Trash2Icon aria-hidden />
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="grid gap-4 sm:grid-cols-2">
                      <SelectField
                        name={`step-${s.key}-kind`}
                        label={t("approver")}
                        required
                        defaultValue={s.kind}
                        onChange={(v) => update(s.key, { kind: v as StepDraft["kind"] })}
                        options={(["manager", "department_head", "role", "member"] as const).map((k) => ({
                          value: k,
                          label: t(`resolvers.${k}`),
                        }))}
                      />
                      {s.kind === "manager" ? (
                        <SelectField
                          name={`step-${s.key}-levels`}
                          label={t("levels")}
                          required
                          defaultValue={s.levels}
                          onChange={(v) => update(s.key, { levels: v })}
                          options={["1", "2", "3", "4", "5"].map((n) => ({ value: n, label: t("levelN", { n }) }))}
                        />
                      ) : s.kind === "role" ? (
                        <SelectField
                          name={`step-${s.key}-role`}
                          label={t("role")}
                          required
                          defaultValue={s.roleId}
                          onChange={(v) => update(s.key, { roleId: v })}
                          options={roleOptions}
                        />
                      ) : s.kind === "member" ? (
                        <SelectField
                          name={`step-${s.key}-member`}
                          label={t("member")}
                          required
                          defaultValue={s.membershipId}
                          onChange={(v) => update(s.key, { membershipId: v })}
                          options={memberOptions}
                        />
                      ) : (
                        <div />
                      )}
                      <SelectField
                        name={`step-${s.key}-mode`}
                        label={t("mode")}
                        hint={t(`modeHints.${s.mode}`)}
                        required
                        defaultValue={s.mode}
                        onChange={(v) => update(s.key, { mode: v as StepMode })}
                        options={STEP_MODES.map((m) => ({ value: m, label: t(`modes.${m}`) }))}
                      />
                      <TextField
                        name={`step-${s.key}-sla`}
                        type="number"
                        dir="ltr"
                        min={1}
                        max={720}
                        label={t("sla")}
                        hint={t("slaHint")}
                        defaultValue={s.slaHours}
                        onChange={(e) => update(s.key, { slaHours: e.currentTarget.value })}
                      />
                      <SelectField
                        name={`step-${s.key}-fallback`}
                        label={t("fallback")}
                        hint={t("fallbackHint")}
                        noneLabel={t("fallbackDefault")}
                        defaultValue={s.fallbackRoleId}
                        onChange={(v) => update(s.key, { fallbackRoleId: v })}
                        options={roleOptions}
                      />
                      <div className="sm:col-span-2 flex flex-col gap-2">
                        <span className="font-medium">{t("skip")}</span>
                        {s.skipRaw ? (
                          <p className="text-muted-foreground">{t("rawCondition")}</p>
                        ) : s.skip ? (
                          <RuleFields
                            legend={t("skipN", { n: i + 1 })}
                            rule={s.skip}
                            attributes={attributes}
                            onChange={(r) => update(s.key, { skip: r })}
                            onRemove={() => update(s.key, { skip: null })}
                          />
                        ) : attributes.length > 0 ? (
                          <div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                update(s.key, {
                                  skip: { attr: attributes[0]!.key, op: OPS[attributes[0]!.kind][0]!, value: "" },
                                })
                              }
                            >
                              <PlusIcon aria-hidden />
                              {t("addSkip")}
                            </Button>
                          </div>
                        ) : (
                          <p className="text-muted-foreground">{t("noAttributes")}</p>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ol>
            {steps.length < 10 ? (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setSteps((all) => [...all, draftOf({ resolver: { kind: "manager", levels: 1 }, mode: "single" })])
                  }
                >
                  <PlusIcon aria-hidden />
                  {t("addStep")}
                </Button>
              </div>
            ) : null}
            {errors("steps") ? <p className="text-caption text-danger">{errors("steps")!.join(" ")}</p> : null}
            <p className="text-muted-foreground">{t("versionNote")}</p>
          </section>
        </>
      )}
    </ActionForm>
  );
}
