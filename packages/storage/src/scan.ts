import { once } from "node:events";
import { connect } from "node:net";

/**
 * Malware scanning of uploads (Phase 17, ADR-0011): the object is streamed to a ClamAV daemon
 * (clamd) with its INSTREAM command. The protocol is small enough that no client library is
 * needed: "zINSTREAM\0", then chunks each prefixed by a 4-byte big-endian length, then a
 * zero-length chunk; clamd answers "stream: OK" or "stream: <signature> FOUND".
 */
export type ScanVerdict = { clean: true } | { clean: false; signature: string };

export type Scanner = {
  scan(body: AsyncIterable<Uint8Array>): Promise<ScanVerdict>;
};

/** The scanner couldn't give a verdict (down, timed out, refused the stream). Callers fail closed. */
export class ScannerUnavailableError extends Error {
  override name = "ScannerUnavailableError";
}

/** clamd's default StreamMaxLength is 25 MB; chunks stay well under its 64 KB read buffer. */
const CHUNK_BYTES = 64 * 1024;

/** `tcp://host:port`, the form CLAMAV_URL takes. */
export function parseClamdUrl(url: string): { host: string; port: number } {
  const u = new URL(url);
  if (u.protocol !== "tcp:" || !u.hostname) throw new Error("CLAMAV_URL must look like tcp://host:3310");
  return { host: u.hostname, port: u.port ? Number(u.port) : 3310 };
}

/** Reads clamd's reply. Anything that isn't a verdict (an error line) is null. */
export function parseClamdReply(reply: string): ScanVerdict | null {
  const text = reply.replace(/\0+$/, "").trim();
  if (text === "stream: OK") return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(text);
  return found ? { clean: false, signature: found[1]! } : null;
}

function frame(part: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(part.length, 0);
  return Buffer.concat([length, part]);
}

export function createClamdScanner(opts: { host: string; port: number; timeoutMs?: number }): Scanner {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  return {
    scan(body) {
      return new Promise<ScanVerdict>((resolve, reject) => {
        const socket = connect({ host: opts.host, port: opts.port });
        const replies: Buffer[] = [];
        let settled = false;
        const fail = (error: unknown) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          const message = error instanceof Error ? error.message : String(error);
          reject(new ScannerUnavailableError(`malware scanner: ${message}`, { cause: error }));
        };
        socket.setTimeout(timeoutMs, () => fail(new Error("timed out")));
        socket.on("error", fail);
        socket.on("data", (data: Buffer) => replies.push(data));
        socket.on("close", () => {
          if (settled) return;
          const reply = Buffer.concat(replies).toString("utf8");
          const verdict = parseClamdReply(reply);
          if (!verdict) return fail(new Error(reply.replace(/\0+$/, "").trim() || "closed without a reply"));
          settled = true;
          resolve(verdict);
        });
        socket.once("connect", () => {
          void (async () => {
            try {
              socket.write("zINSTREAM\0");
              for await (const chunk of body) {
                for (let i = 0; i < chunk.length; i += CHUNK_BYTES) {
                  if (settled) return;
                  if (!socket.write(frame(chunk.subarray(i, i + CHUNK_BYTES)))) await once(socket, "drain");
                }
              }
              socket.end(Buffer.alloc(4));
            } catch (error) {
              fail(error);
            }
          })();
        });
      });
    },
  };
}
