import "server-only";
import { randomBytes } from "node:crypto";
import { getServerEnv, isMalOAuthConfigured, publicEnv, siteUrl } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

/** MyAnimeList OAuth 2.0 (https://myanimelist.net/apiconfig/references/authorization). */
export const MAL_AUTHORIZE = "https://myanimelist.net/v1/oauth2/authorize";
export const MAL_TOKEN = "https://myanimelist.net/v1/oauth2/token";
export const STATE_COOKIE = "kaze_mal_state";

export function redirectUri() {
  return `${siteUrl}/api/integrations/mal/callback`;
}

export function oauthConfig() {
  if (!isMalOAuthConfigured()) return null;
  return { clientId: publicEnv.NEXT_PUBLIC_MAL_CLIENT_ID!, clientSecret: getServerEnv().MAL_CLIENT_SECRET!, redirectUri: redirectUri() };
}

/** PKCE de MAL: solo admite el método `plain`, así que el challenge es el propio verifier. */
export function newCodeVerifier() {
  return randomBytes(32).toString("base64url");
}

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };

async function tokenCall(body: Record<string, string>): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: Date | null }> {
  const cfg = oauthConfig();
  if (!cfg) throw new Error("MAL OAuth is not configured");
  const res = await fetch(MAL_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: cfg.clientId, ...body }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as TokenResponse | null;
  if (!res.ok || !json?.access_token) throw new Error(`MAL token request failed (${res.status})`);
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : null,
  };
}

export function exchangeCode(code: string, codeVerifier: string) {
  const cfg = oauthConfig();
  return tokenCall({ grant_type: "authorization_code", code, redirect_uri: cfg?.redirectUri ?? "", client_secret: cfg?.clientSecret ?? "", code_verifier: codeVerifier });
}

type StoredMalToken = { access_token: string; refresh_token: string | null };

// Un refresh token de MAL es de un solo uso: si dos peticiones refrescan a la vez,
// la segunda usaría el token ya rotado y MAL lo revocaría. Comparten la misma promesa.
const refreshing = new Map<string, ReturnType<typeof tokenCall>>();

function refreshOnce(accountId: string, refreshToken: string) {
  const existing = refreshing.get(accountId);
  if (existing) return existing;
  const p = tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken, client_secret: getServerEnv().MAL_CLIENT_SECRET ?? "" }).finally(() => refreshing.delete(accountId));
  refreshing.set(accountId, p);
  return p;
}

/**
 * Loads the caller's MAL token (service-role read, decrypted). Refreshes it when expired
 * and saves the rotated tokens back. Never returned to the client.
 */
export async function getMalToken(userId: string): Promise<{ token: string; accountId: string; externalUserId: string } | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data: acct } = await admin.from("connected_accounts").select("id, external_user_id").eq("user_id", userId).eq("provider", "mal").maybeSingle();
  if (!acct) return null;
  const { data: secret } = await admin.from("connected_account_secrets").select("encrypted_token, token_expires_at").eq("account_id", acct.id).maybeSingle();
  if (!secret) return null;

  let stored: StoredMalToken;
  try {
    stored = JSON.parse(decryptSecret(secret.encrypted_token)) as StoredMalToken;
  } catch {
    return null;
  }

  const expired = secret.token_expires_at && new Date(secret.token_expires_at).getTime() < Date.now() + 60_000;
  if (expired && stored.refresh_token) {
    try {
      const fresh = await refreshOnce(acct.id, stored.refresh_token);
      stored = { access_token: fresh.accessToken, refresh_token: fresh.refreshToken ?? stored.refresh_token };
      const { error } = await admin.from("connected_account_secrets").update({
        encrypted_token: encryptSecret(JSON.stringify(stored)),
        token_expires_at: fresh.expiresAt?.toISOString() ?? null,
        updated_at: new Date().toISOString(),
      }).eq("account_id", acct.id);
      // Si no se guarda el token rotado, el refresh antiguo queda revocado: avisar sin exponer nada.
      if (error) console.warn("[kaze] MAL rotated token could not be saved");
    } catch {
      await admin.from("connected_accounts").update({ last_sync_status: "error", last_sync_message: "Token de MyAnimeList caducado: vuelve a conectar la cuenta" }).eq("id", acct.id);
      return null;
    }
  } else if (expired) {
    return null;
  }
  return { token: stored.access_token, accountId: acct.id, externalUserId: acct.external_user_id };
}
