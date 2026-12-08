import { cn } from "../lib/utils";
import { CircleAlertIcon } from "lucide-react";
import type * as React from "react";
import { Label } from "./label";

/**
 * A form field (DESIGN_SYSTEM §6): label above, hint below, errors below with an icon.
 * The control receives `id`, `aria-invalid` and `aria-describedby` through the render prop so
 * screen readers announce the hint and the error with the input.
 */
export function Field({
  id,
  label,
  hint,
  errors,
  required,
  className,
  children,
}: {
  id: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  errors?: readonly string[];
  required?: boolean;
  className?: string;
  children: (control: {
    id: string;
    "aria-invalid"?: true;
    "aria-describedby"?: string;
    required?: boolean;
  }) => React.ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = errors && errors.length > 0 ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span aria-hidden className="text-destructive">
            *
          </span>
        ) : null}
      </Label>
      {children({
        id,
        ...(errorId ? { "aria-invalid": true as const } : {}),
        "aria-describedby": describedBy,
        required,
      })}
      {hint ? (
        <p id={hintId} className="text-caption text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {errorId ? (
        <p id={errorId} className="flex items-start gap-1.5 text-caption text-danger">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{errors!.join(" ")}</span>
        </p>
      ) : null}
    </div>
  );
}
