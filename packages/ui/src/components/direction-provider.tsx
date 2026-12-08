"use client";

import { Direction } from "radix-ui";
import type * as React from "react";

/** Tells Radix primitives (menus, popovers, sliders) the reading direction (DESIGN_SYSTEM §5). */
export function DirectionProvider({ dir, children }: { dir: "ltr" | "rtl"; children: React.ReactNode }) {
  return <Direction.Provider dir={dir}>{children}</Direction.Provider>;
}
