import { type Server, type Socket, createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ScannerUnavailableError, createClamdScanner, parseClamdReply, parseClamdUrl } from "../src";

/**
 * A stand-in clamd that speaks INSTREAM: it reassembles the length-prefixed chunks and answers
 * with `reply(body)`, so the client's framing is checked byte for byte.
 */
async function fakeClamd(reply: (body: Buffer, command: string) => string | null) {
  // Half-open like clamd: the client's end of the stream doesn't close our side.
  const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
    sockets.push(socket);
    let buffer = Buffer.alloc(0);
    socket.on("data", (data: Buffer) => {
      buffer = Buffer.concat([buffer, data]);
      const nul = buffer.indexOf(0);
      if (nul < 0) return;
      const command = buffer.subarray(0, nul).toString();
      const chunks: Buffer[] = [];
      let at = nul + 1;
      while (at + 4 <= buffer.length) {
        const length = buffer.readUInt32BE(at);
        if (length === 0) {
          const answer = reply(Buffer.concat(chunks), command);
          if (answer === null) return; // never answers: the client times out
          socket.end(`${answer}\0`);
          return;
        }
        if (at + 4 + length > buffer.length) return;
        chunks.push(buffer.subarray(at + 4, at + 4 + length));
        at += 4 + length;
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return { host: "127.0.0.1", port: (server.address() as { port: number }).port };
}

const servers: Server[] = [];
const sockets: Socket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

async function* chunks(...parts: string[]) {
  for (const p of parts) yield new TextEncoder().encode(p);
}

const EICAR = [
  // Joined at run time, so desktop antivirus doesn't quarantine this source file.
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR",
  "-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
].join("");

describe("clamd INSTREAM client", () => {
  it("sends the whole object, framed, and reads a clean verdict", async () => {
    let received = "";
    let sentCommand = "";
    const scanner = createClamdScanner(
      await fakeClamd((body, command) => {
        received = body.toString();
        sentCommand = command;
        return "stream: OK";
      }),
    );
    const big = "a".repeat(200_000); // more than one 64 KB frame
    await expect(scanner.scan(chunks("%PDF-1.7 ", big))).resolves.toEqual({ clean: true });
    expect(sentCommand).toBe("zINSTREAM");
    expect(received).toBe(`%PDF-1.7 ${big}`);
  });

  it("reports the signature clamd found", async () => {
    const scanner = createClamdScanner(
      await fakeClamd((body) => (body.toString().includes("EICAR") ? "stream: Eicar-Signature FOUND" : "stream: OK")),
    );
    await expect(scanner.scan(chunks(EICAR))).resolves.toEqual({ clean: false, signature: "Eicar-Signature" });
  });

  it("fails closed when clamd errors, times out or isn't there", async () => {
    const refused = createClamdScanner(await fakeClamd(() => "INSTREAM size limit exceeded. ERROR"));
    await expect(refused.scan(chunks("x"))).rejects.toBeInstanceOf(ScannerUnavailableError);

    const silent = createClamdScanner({ ...(await fakeClamd(() => null)), timeoutMs: 200 });
    await expect(silent.scan(chunks("x"))).rejects.toThrow(/timed out/);

    const { port } = await fakeClamd(() => "stream: OK");
    await new Promise((resolve) => servers.pop()!.close(resolve));
    await expect(createClamdScanner({ host: "127.0.0.1", port }).scan(chunks("x"))).rejects.toBeInstanceOf(
      ScannerUnavailableError,
    );
  });
});

describe("clamd settings and replies", () => {
  it("parses CLAMAV_URL", () => {
    expect(parseClamdUrl("tcp://clamav:3310")).toEqual({ host: "clamav", port: 3310 });
    expect(parseClamdUrl("tcp://localhost")).toEqual({ host: "localhost", port: 3310 });
    expect(() => parseClamdUrl("http://clamav:3310")).toThrow();
  });
  it("only a verdict line is a verdict", () => {
    expect(parseClamdReply("stream: OK\0")).toEqual({ clean: true });
    expect(parseClamdReply("stream: Win.Test.EICAR_HDB-1 FOUND\0")).toEqual({
      clean: false,
      signature: "Win.Test.EICAR_HDB-1",
    });
    expect(parseClamdReply("INSTREAM size limit exceeded. ERROR\0")).toBeNull();
    expect(parseClamdReply("")).toBeNull();
  });
});
