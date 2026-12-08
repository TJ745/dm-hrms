import { createServer, type Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { log } from "./log";

export type RealtimeServer = { http: HttpServer; io: Server };

/**
 * Socket.IO server (ARCHITECTURE §13). Realtime is a convenience, never the only way to get data.
 *
 * Until session resolution exists (Phase 5), every handshake is refused: the server never
 * accepts a connection it can't attribute to a user and tenant, and clients can't join rooms.
 */
export function createRealtimeServer(allowedOrigin: string): RealtimeServer {
  const http = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok" }));
      return;
    }
    res.writeHead(404).end();
  });

  const io = new Server(http, {
    cors: { origin: allowedOrigin, credentials: true },
    serveClient: false,
  });

  io.use((_socket, next) => {
    next(new Error("unauthorized"));
  });

  io.on("connection", (socket) => {
    // Unreachable until the Phase 5 handshake check replaces the middleware above.
    log("warn", "unexpected connection", { id: socket.id });
    socket.disconnect(true);
  });

  return { http, io };
}
