import { publicOrigin } from "@/lib/public-origin";
import { randomBytes } from "node:crypto";
import { connection, NextResponse, type NextRequest } from "next/server";
import { MAL_AUTHORIZE, newCodeVerifier, oauthConfig, STATE_COOKIE } from "@/lib/mal/oauth";
import { getRequestUser } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  // Siempre en tiempo de petición (ver la ruta equivalente de AniList).
  await connection();
  const cfg = oauthConfig();
  const back = new URL("/settings/integrations", publicOrigin(req));
  if (!cfg) {
    back.searchParams.set("mal", "unconfigured");
    return NextResponse.redirect(back);
  }
  const { user } = await getRequestUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/settings/integrations", publicOrigin(req)));

  // CSRF: estado aleatorio ligado a este navegador y a esta persona.
  // PKCE: MAL exige code_challenge (método plain) y el verifier se guarda aquí.
  const state = randomBytes(24).toString("base64url");
  const verifier = newCodeVerifier();
  const url = new URL(MAL_AUTHORIZE);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", verifier);
  url.searchParams.set("code_challenge_method", "plain");
  const res = NextResponse.redirect(url);
  res.cookies.set(STATE_COOKIE, `${state}.${user.id}.${verifier}`, {
    httpOnly: true,
    secure: publicOrigin(req).startsWith("https://"),
    sameSite: "lax",
    path: "/api/integrations/mal",
    maxAge: 600,
  });
  return res;
}
