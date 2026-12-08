import { createServer, type Server as HttpServer } from "node:http";
import { verifyTicket, type TicketClaims } from "@dmhr/auth/ticket";
import type { RealtimeSignal } from "@dmhr/notifications/realtime";
import { Server } from "socket.io";
import { log } from "./log";

export type RealtimeServer = { http: HttpServer; io: Server; deliver: (signal: RealtimeSignal) => void };

export type RealtimeOptions = {
  allowedOrigin: string;
  ticketSecret: string;
  /** Whether the database listener is up, for /health/ready. */
  ready?: () => boolean;
  now?: () => number;
};

/** Rooms are assigned here, from the verified ticket; clients can't join or leave rooms. */
export const userRoom = (userId: string) => `u:${userId}`;
export const memberRoom = (userId: string, tenantId: string) => `u:${userId}:t:${tenantId}`;

type SocketData = { claims: TicketClaims };

/** What the browser can receive. It sends nothing. */
export type ServerToClient = {
  "notification:new": (payload: { id: string; category: string }) => void;
  "session:revoked": () => void;
};

/**
 * Socket.IO server (ARCHITECTURE §13, ADR-0008). Realtime is a convenience, never the only way to
 * get data: events carry IDs and categories only, and the client refetches through the web app.
 *
 * The handshake must carry a ticket the web app signed after resolving the session and the
 * membership. Anything else is refused, so every socket belongs to one user in one tenant.
 */
export function createRealtimeServer(opts: RealtimeOptions): RealtimeServer {
  const now = opts.now ?? Date.now;
  const http = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (req.url === "/health/ready") {
      const ok = opts.ready?.() ?? true;
      res
        .writeHead(ok ? 200 : 503, { "content-type": "application/json" })
        .end(JSON.stringify({ status: ok ? "ok" : "unavailable" }));
      return;
    }
    res.writeHead(404).end();
  });

  const io = new Server<Record<string, never>, ServerToClient, Record<string, never>, SocketData>(http, {
    cors: { origin: opts.allowedOrigin, credentials: false },
    serveClient: false,
    // Tickets are small; nothing else is accepted from clients.
    maxHttpBufferSize: 4_096,
  });

  io.use((socket, next) => {
    const auth: unknown = socket.handshake.auth;
    const ticket = typeof auth === "object" && auth !== null ? (auth as { ticket?: unknown }).ticket : undefined;
    const claims = verifyTicket(opts.ticketSecret, ticket, now());
    if (!claims) {
      next(new Error("unauthorized"));
      return;
    }
    socket.data.claims = claims;
    next();
  });

  io.on("connection", (socket) => {
    const { userId, tenantId } = socket.data.claims;
    void socket.join([userRoom(userId), memberRoom(userId, tenantId)]);
    // Clients only listen. Any event they send is ignored.
    socket.onAny(() => undefined);
  });

  const deliver = (signal: RealtimeSignal) => {
    if (signal.kind === "notification") {
      io.to(memberRoom(signal.userId, signal.tenantId)).emit("notification:new", {
        id: signal.notificationId,
        category: signal.category,
      });
      return;
    }
    // Revoked sessions or a suspended membership: tell the page to recheck, then drop the sockets.
    // Sockets whose session is still valid reconnect with a fresh ticket.
    const room = signal.tenantId ? memberRoom(signal.userId, signal.tenantId) : userRoom(signal.userId);
    io.to(room).emit("session:revoked");
    io.in(room).disconnectSockets(true);
    log("info", "sockets dropped after revocation", { scope: signal.tenantId ? "membership" : "user" });
  };

  return { http, io, deliver };
}
