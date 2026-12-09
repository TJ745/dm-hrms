"use client";

import { Label } from "@dmhr/ui/components/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@dmhr/ui/components/select";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import type { ScopeChoice } from "./scope-choices";

const GROUPS = ["tenant", "company", "branch", "department"] as const;

/** Where the role applies (PERMISSIONS §1), posted as `scope`. Hidden when only the workspace exists. */
export function ScopeSelect({ choices, errors }: { choices: ScopeChoice[]; errors?: string[] }) {
  const t = useTranslations("members");
  const id = useId();
  const [value, setValue] = useState("tenant");
  if (choices.length <= 1) return <input type="hidden" name="scope" value="tenant" />;
  return (
    <div className="flex min-w-60 flex-col gap-1.5">
      <Label htmlFor={id}>{t("scopeLabel")}</Label>
      <Select name="scope" value={value} onValueChange={setValue}>
        <SelectTrigger id={id} className="w-full" aria-invalid={errors ? true : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {GROUPS.map((group) => {
            const items = choices.filter((c) => c.group === group);
            if (items.length === 0) return null;
            return (
              <SelectGroup key={group}>
                {group === "tenant" ? null : <SelectLabel>{t(`scopeGroups.${group}`)}</SelectLabel>}
                {items.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            );
          })}
        </SelectContent>
      </Select>
      <p className="text-caption text-muted-foreground">{t("scopeHint")}</p>
      {errors ? <p className="text-caption text-danger">{errors.join(" ")}</p> : null}
    </div>
  );
}
