import { publicOrigin } from "@/lib/public-origin";
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { exchangeCode, STATE_COOKIE } from "@/lib/mal/oauth";
import { malRequest } from "@/lib/mal/client";
import { encryptSecret } from "@/lib/crypto";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(req: NextRequest) {
  const back = new URL("/settings/integrations", publicOrigin(req));
  const finish = (result: string) => {
    back.searchParams.set("mal", result);
    const res = NextResponse.redirect(back);
    res.cookies.delete({ name: STATE_COOKIE, path: "/api/integrations/mal" });
    return res;
  };
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const [expectedState, expectedUser, verifier] = (req.cookies.get(STATE_COOKIE)?.value ?? "").split(".");
  if (!code || !state || !expectedState || !verifier || !safeEqual(state, expectedState)) return finish("state");

  const { user } = await getRequestUser();
  if (!user || user.id !== expectedUser) return finish("session");
  const admin = getSupabaseAdmin();
  if (!admin) return finish("unconfigured");

  try {
    const token = await exchangeCode(code, verifier);
    const me = await malRequest<{ id: number; name: string; picture?: string | null }>("/users/@me?fields=id,name,picture", token.accessToken);
    const { data: acct, error } = await admin
      .from("connected_accounts")
      .upsert(
        {
          user_id: user.id,
          provider: "mal",
          external_user_id: String(me.id),
          external_username: me.name,
          external_avatar_url: me.picture ?? null,
          connected_at: new Date().toISOString(),
        },
        { onConflict: "user_id,provider" },
      )
      .select("id")
      .single();
    if (error || !acct) return finish(/external_user_id/.test(error?.message ?? "") ? "in-use" : "save");
    const { error: sErr } = await admin.from("connected_account_secrets").upsert({
      account_id: acct.id,
      encrypted_token: encryptSecret(JSON.stringify({ access_token: token.accessToken, refresh_token: token.refreshToken })),
      token_expires_at: token.expiresAt?.toISOString() ?? null,
      updated_at: new Date().toISOString(),
    });
    if (sErr) {
      // Sin token no hay conexión válida: deshace el upsert para no dejar la cuenta "conectada" a medias.
      await admin.from("connected_accounts").delete().eq("id", acct.id);
      return finish("save");
    }
  } catch (err) {
    // Nunca se registra el token ni el código; solo el estado HTTP.
    console.warn("[kaze] MAL connect failed:", (err as Error).message);
    return finish("exchange");
  }
  return finish("connected");
}
