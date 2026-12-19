import "server-only";
import { getServerEnv, isDiscordOAuthConfigured, publicEnv, siteUrl } from "@/lib/env";

/** Discord OAuth 2.0 authorization-code grant (https://discord.com/developers/docs/topics/oauth2). */
export const DISCORD_AUTHORIZE = "https://discord.com/oauth2/authorize";
export const DISCORD_TOKEN = "https://discord.com/api/oauth2/token";
export const DISCORD_API = "https://discord.com/api";
export const STATE_COOKIE = "kaze_discord_state";

export function redirectUri() {
  return `${siteUrl}/api/integrations/discord/callback`;
}

export function oauthConfig() {
  if (!isDiscordOAuthConfigured()) return null;
  return {
    clientId: publicEnv.NEXT_PUBLIC_DISCORD_CLIENT_ID!,
    clientSecret: getServerEnv().DISCORD_CLIENT_SECRET!,
    redirectUri: redirectUri(),
  };
}

export async function exchangeCode(code: string) {
  const cfg = oauthConfig();
  if (!cfg) throw new Error("Discord OAuth is not configured");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
  });
  const res = await fetch(DISCORD_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { access_token?: string } | null;
  if (!res.ok || !json?.access_token) throw new Error(`Discord token exchange failed (${res.status})`);
  return { accessToken: json.access_token };
}

export type DiscordUser = { id: string; username: string; global_name?: string | null; avatar?: string | null };

export async function fetchDiscordUser(token: string): Promise<DiscordUser> {
  const res = await fetch(`${DISCORD_API}/users/@me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Discord user fetch failed (${res.status})`);
  return (await res.json()) as DiscordUser;
}

export function discordAvatarUrl(user: Pick<DiscordUser, "id" | "avatar">): string | null {
  return user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : null;
}
