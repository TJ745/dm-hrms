import { NextResponse } from "next/server";
import { receivePaymentWebhook } from "@/server/dal/payments";

/** Payment provider events (D34): signed, idempotent, raw body verified before parsing. */
export async function POST(request: Request, { params }: RouteContext<"/api/webhooks/payments/[provider]">) {
  const { provider } = await params;
  const raw = await request.text();
  if (raw.length > 64_000) return new NextResponse(null, { status: 413 });
  const status = await receivePaymentWebhook(provider, raw, request.headers);
  return new NextResponse(null, { status });
}
