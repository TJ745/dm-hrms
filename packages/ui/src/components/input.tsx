import * as React from "react";
import { cn } from "../lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        // DESIGN_SYSTEM §4/§6: 36 px default height, 6 px radius, focus ring from the base layer.
        "h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 py-1 text-body transition-colors file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-body file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
