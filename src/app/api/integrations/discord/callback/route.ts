import { publicOrigin } from "@/lib/public-origin";
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { discordAvatarUrl, exchangeCode, fetchDiscordUser, STATE_COOKIE } from "@/lib/discord/oauth";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(req: NextRequest) {
  const back = new URL("/settings/integrations", publicOrigin(req));
  const finish = (result: string) => {
    back.searchParams.set("discord", result);
    const res = NextResponse.redirect(back);
    res.cookies.delete({ name: STATE_COOKIE, path: "/api/integrations/discord" });
    return res;
  };
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const [expectedState, expectedUser] = (req.cookies.get(STATE_COOKIE)?.value ?? "").split(".");
  if (!code || !state || !expectedState || !safeEqual(state, expectedState)) return finish("state");

  const { user } = await getRequestUser();
  if (!user || user.id !== expectedUser) return finish("session");
  const admin = getSupabaseAdmin();
  if (!admin) return finish("unconfigured");

  try {
    const { accessToken } = await exchangeCode(code);
    const discord = await fetchDiscordUser(accessToken);
    const { error } = await admin.from("connected_accounts").upsert(
      {
        user_id: user.id,
        provider: "discord",
        external_user_id: discord.id,
        external_username: discord.global_name || discord.username,
        external_avatar_url: discordAvatarUrl(discord),
        connected_at: new Date().toISOString(),
      },
      { onConflict: "user_id,provider" },
    );
    if (error) return finish(/external_user_id/.test(error.message) ? "in-use" : "save");
  } catch (err) {
    // Nunca se registra el token ni el código; el mensaje solo lleva el estado HTTP.
    console.warn("[kaze] Discord connect failed:", (err as Error).message);
    return finish("exchange");
  }
  return finish("connected");
}
