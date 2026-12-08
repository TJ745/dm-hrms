import { redirect } from "next/navigation";
import { getSession } from "@/server/session";

/** The root sends signed-in users to their workspaces and everyone else to sign-in. */
export default async function Home() {
  redirect((await getSession()) ? "/select-tenant" : "/login");
}
