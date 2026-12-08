"use server";

import "server-only";
import { redirect } from "next/navigation";
import { z } from "zod";
import { serverEnv } from "@/env";
import { completeTestCheckout } from "@/server/dal/payments";
import { run } from "@/server/result";
import { getSession } from "@/server/session";

const input = z.object({ ref: z.string().max(40), card: z.string().max(20), returnUrl: z.string().max(500) });

/** Only back into this app: the return address comes from the query string. */
function sameOriginPath(url: string): string {
  try {
    const target = new URL(url);
    const app = new URL(serverEnv().APP_URL);
    return target.origin === app.origin ? `${target.pathname}${target.search}` : "/select-tenant";
  } catch {
    return "/select-tenant";
  }
}

export async function payWithTestCard(ref: string, card: string, returnUrl: string) {
  const s = await getSession();
  if (!s) redirect("/login");
  const result = await run(input, { ref, card, returnUrl }, (d) => completeTestCheckout(d.ref, d.card, s.user.id));
  if (!result.ok) return result;
  redirect(sameOriginPath(returnUrl));
}
