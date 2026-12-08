"use client";

import { Button } from "@dmhr/ui/components/button";
import { Dialog as DialogPrimitive } from "radix-ui";
import { MenuIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { NavItem } from "./nav";
import { SidebarNav } from "./sidebar-nav";

/** Below 1024 px the sidebar becomes a drawer (DESIGN_SYSTEM §4). */
export function MobileNav({
  items,
  title,
  labels,
}: {
  items: NavItem[];
  title: string;
  labels: { open: string; close: string; nav: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label={labels.open}>
          <MenuIcon aria-hidden />
        </Button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
        <DialogPrimitive.Content className="fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] flex-col gap-4 bg-sidebar p-4 shadow-overlay">
          <div className="flex items-center justify-between">
            <DialogPrimitive.Title className="truncate font-semibold text-white">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button
                variant="ghost"
                size="icon"
                className="text-white hover:bg-sidebar-accent"
                aria-label={labels.close}
              >
                <XIcon aria-hidden />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Description className="sr-only">{labels.nav}</DialogPrimitive.Description>
          <SidebarNav items={items} label={labels.nav} onNavigate={() => setOpen(false)} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
