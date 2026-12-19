import { connection } from "next/server";
import { isDiscordOAuthConfigured } from "@/lib/env";
import { getRequestUser } from "@/lib/supabase/server";
import { json } from "@/lib/api-response";

/** Whether Discord OAuth is configured on this deployment, and the caller's linked account. */
export async function GET() {
  await connection();
  const configured = isDiscordOAuthConfigured();
  const { supabase, user } = await getRequestUser();
  if (!supabase || !user) return json({ configured, account: null });
  const { data } = await supabase
    .from("connected_accounts")
    .select("external_username, external_avatar_url, connected_at")
    .eq("user_id", user.id)
    .eq("provider", "discord")
    .maybeSingle();
  return json({ configured, account: data ?? null });
}
