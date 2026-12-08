"use client";

import { Button } from "@dmhr/ui/components/button";
import { BellIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { io } from "socket.io-client";
import { realtimeTicket } from "@/app/(tenant)/[tenantSlug]/realtime-actions";

/**
 * The notifications bell (DESIGN_SYSTEM §8). Counts come from the server render; realtime only
 * says "something changed" (ADR-0008), and the page re-fetches. Without realtime, counts still
 * update on every navigation, so nothing depends on the socket.
 */
export function NotificationBell({
  slug,
  unread,
  realtimeUrl,
  labels,
}: {
  slug: string;
  unread: number;
  realtimeUrl: string;
  labels: { title: string; unread: string };
}) {
  const router = useRouter();

  useEffect(() => {
    const socket = io(realtimeUrl, {
      transports: ["websocket"],
      withCredentials: false,
      // Called on every (re)connection, so an expired ticket is replaced.
      auth: (cb) => {
        realtimeTicket(slug)
          .then((r) => cb(r ? { ticket: r.ticket } : {}))
          .catch(() => cb({}));
      },
      reconnectionDelayMax: 30_000,
    });
    socket.on("notification:new", () => router.refresh());
    socket.on("counts:update", () => router.refresh());
    // The server decides: a revoked session redirects to sign-in on refresh.
    socket.on("session:revoked", () => router.refresh());
    // After a revocation the server drops every socket of the user (or membership). If this
    // session is still valid, come back with a fresh ticket; if not, the ticket is refused.
    let retry: ReturnType<typeof setTimeout> | undefined;
    socket.on("disconnect", (reason) => {
      if (reason === "io server disconnect") retry = setTimeout(() => socket.connect(), 3_000);
    });
    return () => {
      clearTimeout(retry);
      socket.disconnect();
    };
  }, [realtimeUrl, slug, router]);

  return (
    <Button asChild variant="ghost" size="icon" className="relative">
      <Link href={`/${slug}/notifications`} aria-label={unread > 0 ? labels.unread : labels.title}>
        <BellIcon className="size-5" aria-hidden />
        {unread > 0 ? (
          <span
            aria-hidden
            className="absolute -top-0.5 -end-0.5 min-w-5 rounded-full bg-danger px-1 text-center text-caption leading-5 font-semibold text-white tabular"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Link>
    </Button>
  );
}
