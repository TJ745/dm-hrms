"use client";

import { Button } from "@dmhr/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dmhr/ui/components/dropdown-menu";
import { CircleUserIcon } from "lucide-react";
import Link from "next/link";
import { signOut } from "@/app/(public)/actions";

export function UserMenu({
  name,
  email,
  labels,
}: {
  name: string;
  email: string;
  /** `platform` only for platform staff: a link to the console. */
  labels: { menu: string; account: string; switchWorkspace: string; signOut: string; platform?: string };
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={labels.menu}>
          <CircleUserIcon className="size-5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="truncate font-medium text-foreground">{name}</span>
          <bdi className="truncate text-caption font-normal text-muted-foreground">{email}</bdi>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/account">{labels.account}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/select-tenant">{labels.switchWorkspace}</Link>
        </DropdownMenuItem>
        {labels.platform ? (
          <DropdownMenuItem asChild>
            <Link href="/platform">{labels.platform}</Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <form action={signOut}>
          <DropdownMenuItem asChild>
            <button type="submit" className="w-full">
              {labels.signOut}
            </button>
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
