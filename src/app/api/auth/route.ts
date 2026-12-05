import { cookies } from "next/headers";
import {
  SESSION_COOKIE,
  createSessionToken,
  getPasscode,
  isAuthEnabled,
  verifyPasscode,
  verifySessionToken,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const enabled = isAuthEnabled();
  if (!enabled) {
    return Response.json({ protected: false, authenticated: true });
  }
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const authenticated = await verifySessionToken(token);
  return Response.json({ protected: true, authenticated });
}

export async function POST(req: Request) {
  if (!isAuthEnabled()) {
    return Response.json({ ok: true, protected: false, authenticated: true });
  }

  const body = (await req.json().catch(() => ({}))) as { passcode?: string };
  const passcode = typeof body.passcode === "string" ? body.passcode : "";

  if (!verifyPasscode(passcode)) {
    return Response.json({ error: "Incorrect passcode." }, { status: 401 });
  }

  const token = await createSessionToken(getPasscode());
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });

  return Response.json({ ok: true, protected: true, authenticated: true });
}

export async function DELETE() {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  return Response.json({ ok: true, authenticated: false });
}
