import { handleMobile } from "@/server/mobile/handle";

// The mobile API (API_AND_SERVER_ACTIONS §5.2). Always dynamic: every answer is per user.
type Params = { params: Promise<{ path: string[] }> };

async function handler(req: Request, { params }: Params): Promise<Response> {
  return handleMobile(req, (await params).path);
}

export { handler as DELETE, handler as GET, handler as POST, handler as PUT };
