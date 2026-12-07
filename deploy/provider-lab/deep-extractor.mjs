// Extractor profundo para fuentes externas reales (Anime + Manga):
// - Extrae episodios/capítulos reales directamente desde sitios descubiertos o índices GitHub (yuzono/mangayomi/etc.)
// - Desofusca embeds (Voe, MP4Upload, YourUpload, Zilla, OK.ru, StreamWish/FileMoon) hasta obtener .mp4 / .m3u8 real
// - Extrae páginas reales de capítulos de manga (MangaPill, WeebCentral, Olympus, MangaDex, sitios descubiertos)
// Todo flujo extraído pasa luego a ffprobe + capturas ffmpeg + Gemini (marcas de agua).

import { interceptMediaInBrowser } from "./browser-extractor.mjs";
import { probeMangaImage, probeVideo } from "./visual-inspector.mjs";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function baseHeaders(referer = "") {
  return {
    "User-Agent": UA,
    Accept: "text/html,application/json,*/*",
    ...(referer ? { Referer: referer } : {}),
  };
}

/** Desempaqueta scripts eval(function(p,a,c,k,e,d){...}) comunes en StreamWish / FileMoon / VidHide. */
export function unpackPacker(source) {
  const m = String(source || "").match(/eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([^']*)'\.split\('\|'\)/);
  if (!m) return "";
  let [, p, aStr, cStr, dictRaw] = m;
  const a = Number(aStr);
  let c = Number(cStr);
  const k = dictRaw.split("|");
  const encode = (num) => {
    const first = num < a ? "" : encode(Math.floor(num / a));
    const rem = num % a;
    return first + (rem > 35 ? String.fromCharCode(rem + 29) : rem.toString(36));
  };
  const map = new Map();
  while (c--) map.set(encode(c), k[c] || encode(c));
  return p.replace(/\b\w+\b/g, (w) => map.get(w) ?? w);
}

/** Decodifica la carga útil JSON ofuscada usada en embeds modernos de Voe. */
export function decodeVoePayload(html) {
  const tag = String(html || "").match(/<script type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  if (!tag) return null;
  let arr;
  try {
    arr = JSON.parse(tag);
  } catch {
    return null;
  }
  const encoded = Array.isArray(arr) ? arr[0] : null;
  if (typeof encoded !== "string" || !encoded) return null;

  let s = encoded.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= "Z" ? 90 : 122;
    const next = c.charCodeAt(0) + 13;
    return String.fromCharCode(next <= base ? next : next - 26);
  });
  for (const pat of ["@$", "^^", "~@", "%?", "*~", "!!", "#&"]) {
    s = s.split(pat).join("_");
  }
  s = s.replace(/_/g, "");
  try {
    s = Buffer.from(s, "base64").toString("utf8");
    s = [...s].map((ch) => String.fromCharCode(ch.charCodeAt(0) - 3)).join("");
    s = [...s].reverse().join("");
    const jsonStr = Buffer.from(s, "base64").toString("utf8");
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

/** Resuelve una URL de embed (YourUpload, MP4Upload, Voe, OK.ru, Zilla, StreamWish...) a un stream reproducible. */
export async function resolveVideoHost(embedUrl, referer = "") {
  if (!embedUrl) return null;
  const clean = embedUrl.startsWith("//") ? `https:${embedUrl}` : embedUrl;

  if (/\.(m3u8|mp4)(\?|$)/i.test(clean)) {
    return { mediaUrl: clean, headers: { "User-Agent": UA, ...(referer ? { Referer: referer } : {}) }, hostName: new URL(clean).hostname };
  }

  // Zilla Networks
  const zillaId = clean.match(/player\.zilla-networks\.com\/(?:play|m3u8)\/([a-zA-Z0-9_-]+)/i)?.[1];
  if (zillaId) {
    return {
      mediaUrl: `https://player.zilla-networks.com/m3u8/${zillaId}`,
      headers: { "User-Agent": UA, Referer: "https://player.zilla-networks.com/", Origin: "https://player.zilla-networks.com" },
      hostName: "Zilla Networks",
    };
  }

  // YourUpload -> file: 'https://.../video.mp4' -> seguir redirect con Referer
  if (/yourupload\.com/i.test(clean)) {
    const html = await fetch(clean, { headers: baseHeaders(referer || "https://www.yourupload.com/"), signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    const rawFile = html.match(/file:\s*['"]([^'"]+\.mp4[^'"]*)['"]/i)?.[1];
    if (!rawFile) return null;
    const head = await fetch(rawFile, {
      method: "HEAD",
      headers: { "User-Agent": UA, Referer: "https://www.yourupload.com/" },
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    return {
      mediaUrl: head?.url || rawFile,
      headers: { "User-Agent": UA, Referer: "https://www.yourupload.com/" },
      hostName: "YourUpload",
    };
  }

  // MP4Upload -> src: "https://.../video.mp4"
  if (/mp4upload\.com/i.test(clean)) {
    const embedNorm = clean.includes("/embed-") ? clean : clean.replace(/mp4upload\.com\/([a-z0-9]+)/i, "mp4upload.com/embed-$1.html");
    const html = await fetch(embedNorm, { headers: baseHeaders(referer || embedNorm), signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    const direct = html.match(/src:\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i)?.[1];
    if (!direct) return null;
    return { mediaUrl: direct, headers: { "User-Agent": UA, Referer: embedNorm }, hostName: "MP4Upload" };
  }

  // OK.ru -> data-options metadata JSON
  if (/ok\.ru\/video/i.test(clean)) {
    const html = await fetch(clean, { headers: baseHeaders(referer || "https://ok.ru/"), signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    const rawOpts = html.match(/data-options="([^"]+)"/)?.[1];
    if (rawOpts) {
      const unescaped = rawOpts.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
      try {
        const opts = JSON.parse(unescaped);
        const meta = typeof opts?.flashvars?.metadata === "string" ? JSON.parse(opts.flashvars.metadata) : opts?.flashvars?.metadata;
        const hls = meta?.hlsManifestUrl || meta?.ondemandHls || meta?.hlsMasterPlaylistUrl;
        const bestMp4 = Array.isArray(meta?.videos) ? meta.videos.sort((a, b) => (b.name === "full" ? 1 : -1))[0]?.url : null;
        const mediaUrl = hls || bestMp4;
        if (mediaUrl) return { mediaUrl, headers: { "User-Agent": UA, Referer: "https://ok.ru/" }, hostName: "OK.ru" };
      } catch {}
    }
    return null;
  }

  // Voe y sus dominios espejo -> redirect JS -> decodeVoePayload
  if (/voe\.sx|voe\.|caseyseemavoid|reputationsheriff|lauradaydo/i.test(clean)) {
    const html1 = await fetch(clean, { headers: baseHeaders(referer || "https://voe.sx/"), signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    const redir = html1.match(/window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/)?.[1];
    const html2 = redir
      ? await fetch(redir, { headers: baseHeaders(clean), signal: AbortSignal.timeout(10_000) })
          .then((r) => (r.ok ? r.text() : ""))
          .catch(() => "")
      : html1;
    const payload = decodeVoePayload(html2);
    const stream = payload?.source || payload?.direct_access_url || payload?.fallback?.find?.((f) => typeof f === "string" && /^https?:/.test(f));
    if (stream) {
      return { mediaUrl: stream, headers: { "User-Agent": UA, Referer: redir || clean }, hostName: "Voe" };
    }
    const rawHls = html2.match(/https?:\/\/[^"'<>\\]+\.(?:m3u8|mp4)(?:\?[^"'<>\\]*)?/i)?.[0];
    if (rawHls) return { mediaUrl: rawHls, headers: { "User-Agent": UA, Referer: redir || clean }, hostName: "Voe" };
    return null;
  }

  // Embeds genéricos con Packer (StreamWish / FileMoon / VidHide / Bysekoze / SaveFiles)
  if (!/mega\.nz/i.test(clean)) {
    const html = await fetch(clean, { headers: baseHeaders(referer || clean), signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    if (!html || /just a moment|cf-browser-verification/i.test(html)) return null;
    const unpacked = unpackPacker(html);
    const body = `${html}\n${unpacked}`;
    const found =
      body.match(/file\s*:\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/i)?.[1] ||
      body.match(/https?:\/\/[^"'<>\\]+\.(?:m3u8|mp4)(?:\?[^"'<>\\]*)?/i)?.[0];
    if (found) {
      return { mediaUrl: found, headers: { "User-Agent": UA, Referer: clean }, hostName: new URL(clean).hostname };
    }
  }

  return null;
}

function parseEmbedCandidatesFromEpisodeHtml(epHtml, episodeUrl) {
  const rawList = [];

  // 1) TioAnime / AnimeFLV: var videos = [["Host","url",...], ...]
  const varMatch = epHtml.match(/var\s+videos\s*=\s*(\[[\s\S]*?\]);/);
  if (varMatch) {
    try {
      const arr = JSON.parse(varMatch[1]);
      for (const row of arr) {
        if (Array.isArray(row) && typeof row[1] === "string") rawList.push(row[1].replace(/\\\//g, "/"));
      }
    } catch {}
  }

  // 2) MonosChinos / LatAnime: data-player="base64"
  for (const m of epHtml.matchAll(/data-player="([A-Za-z0-9+/=]{12,})"/gi)) {
    try {
      const dec = Buffer.from(m[1], "base64").toString("utf8").trim();
      if (/^https?:\/\//i.test(dec)) rawList.push(dec);
    } catch {}
  }

  // 3) Enlaces e iframes directos de hosts conocidos
  for (const m of epHtml.matchAll(/(?:src|data-video|data-src|href)=["'](https?:\/\/[^"']+(?:zilla-networks|mp4upload|yourupload|ok\.ru\/video|voe\.sx|streamwish|filemoon|vidhide|bysekoze|savefiles|luluvdo)[^"']*)["']/gi)) {
    rawList.push(m[1]);
  }

  // Priorizar hosts directos sin Cloudflare (YourUpload, MP4Upload, Zilla, OK.ru, Voe) antes de otros
  const rankHost = (u) => {
    if (/mp4upload\.com/i.test(u)) return 1;
    if (/yourupload\.com/i.test(u)) return 2;
    if (/ok\.ru/i.test(u)) return 3;
    if (/voe\.sx/i.test(u)) return 4;
    if (/zilla-networks\.com/i.test(u)) return 95;
    if (/mega\.nz/i.test(u)) return 99;
    return 10;
  };
  const deduped = [...new Set(rawList.map((u) => (u.startsWith("http") ? u : new URL(u, episodeUrl).href)))];
  return deduped.sort((a, b) => rankHost(a) - rankHost(b));
}

/** Extrae un episodio + stream real reproducible (.mp4 / .m3u8) de un sitio externo de anime. */
export async function extractExternalAnimeStream({ targetName, baseUrl, preferredHost = "" }) {
  const started = Date.now();
  const res = await fetch(baseUrl, { headers: baseHeaders(), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res) return { ok: false, targetName, sourceUrl: baseUrl, httpStatus: 0, latencyMs: Date.now() - started, reason: "Sin respuesta / Timeout" };
  const html = await res.text().catch(() => "");
  if (!res.ok || /just a moment|cf-browser-verification/i.test(html)) {
    return {
      ok: false,
      targetName,
      sourceUrl: baseUrl,
      httpStatus: res.status,
      latencyMs: Date.now() - started,
      cloudflare: /cloudflare/i.test(res.headers.get("server") || "") || /just a moment/i.test(html),
      reason: `Bloqueado/HTTP ${res.status}`,
    };
  }

  // Caso especial AnimeAV1 (/media/<slug> -> /media/<slug>/1)
  let epUrls = [];
  if (/animeav1\.com/i.test(baseUrl)) {
    const mediaLinks = [...new Set([...html.matchAll(/href="(\/media\/[a-z0-9-]+)"/gi)].map((m) => `https://animeav1.com${m[1]}/1`))];
    epUrls = mediaLinks.slice(0, 4);
  } else if (/latanime\.org/i.test(baseUrl)) {
    const series = [...new Set([...html.matchAll(/href="(https?:\/\/latanime\.org\/anime\/[^"]+)"/gi)].map((m) => m[1]))].slice(0, 3);
    for (const sUrl of series) {
      const sh = await fetch(sUrl, { headers: baseHeaders(baseUrl), signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
      const eps = [...sh.matchAll(/href="(https?:\/\/latanime\.org\/ver\/[^"]+)"/gi)].map((m) => m[1]);
      if (eps.length) epUrls.push(...eps.slice(0, 2));
    }
  } else {
    // TioAnime, MonosChinos, VerAnimes, AnimeFLV, genéricos
    const rawLinks = [...html.matchAll(/href="((?:https?:\/\/[^"]+)?\/(?:ver|watch|episodio)\/[^"#?]+)"/gi)].map((m) =>
      m[1].startsWith("http") ? m[1] : new URL(m[1], baseUrl).href,
    );
    epUrls = [...new Set(rawLinks)].slice(0, 4);
  }

  for (const epUrl of epUrls) {
    const epHtml = await fetch(epUrl, { headers: baseHeaders(baseUrl), signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    if (!epHtml || /just a moment/i.test(epHtml)) continue;

    let embeds = parseEmbedCandidatesFromEpisodeHtml(epHtml, epUrl);
    if (preferredHost) {
      const rx = new RegExp(preferredHost, "i");
      const filtered = embeds.filter((u) => rx.test(u));
      if (filtered.length) embeds = filtered;
    }

    for (const emb of embeds.slice(0, 5)) {
      const resolved = await resolveVideoHost(emb, epUrl).catch(() => null);
      if (resolved?.mediaUrl) {
        return {
          ok: true,
          targetName: preferredHost ? `${targetName} (${resolved.hostName})` : `${targetName} · ${resolved.hostName}`,
          sourceUrl: epUrl,
          mediaUrl: resolved.mediaUrl,
          headers: resolved.headers,
          hostName: resolved.hostName,
          httpStatus: res.status,
          latencyMs: Date.now() - started,
        };
      }
    }
  }

  return {
    ok: false,
    targetName,
    sourceUrl: epUrls[0] || baseUrl,
    httpStatus: res.status,
    latencyMs: Date.now() - started,
    reason: epUrls.length ? `Sin stream MP4/M3U8 extraíble en ${epUrls.length} episodio(s)` : "Sin enlaces de episodio en portada",
  };
}

/** Extrae una página de capítulo real (imagen de alta resolución) desde sitios externos de manga. */
export async function extractExternalMangaChapter({ targetName, baseUrl }) {
  const started = Date.now();
  const res = await fetch(baseUrl, { headers: baseHeaders(), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res) return { ok: false, targetName, sourceUrl: baseUrl, httpStatus: 0, latencyMs: Date.now() - started, reason: "Timeout 10s" };
  const html = await res.text().catch(() => "");
  if (!res.ok || /just a moment|cf-browser-verification/i.test(html)) {
    return { ok: false, targetName, sourceUrl: baseUrl, httpStatus: res.status, latencyMs: Date.now() - started, cloudflare: true, reason: `HTTP ${res.status}` };
  }

  // WeebCentral: /chapters/<ID> -> /chapters/<ID>/images?reading_style=long_strip
  if (/weebcentral\.com/i.test(baseUrl)) {
    const chIds = [...new Set([...html.matchAll(/\/chapters\/([A-Z0-9]+)/g)].map((m) => m[1]))].slice(0, 3);
    for (const id of chIds) {
      const imgFeed = `https://weebcentral.com/chapters/${id}/images?reading_style=long_strip`;
      const chHtml = await fetch(imgFeed, { headers: baseHeaders(`https://weebcentral.com/chapters/${id}`), signal: AbortSignal.timeout(10_000) })
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => "");
      const imgs = [...chHtml.matchAll(/https?:\/\/[^"'<> ]+\.(?:png|jpe?g|webp)(?:\?[^"'<> ]*)?/gi)]
        .map((m) => m[0])
        .filter((u) => !/brand|logo|icon|avatar/i.test(u));
      const pageUrl = imgs[1] || imgs[0];
      if (pageUrl) {
        return {
          ok: true,
          targetName,
          sourceUrl: `https://weebcentral.com/chapters/${id}`,
          imageUrl: pageUrl,
          headers: { "User-Agent": UA, Accept: "image/avif,image/webp,image/png,image/*,*/*", Referer: "https://weebcentral.com/" },
          httpStatus: 200,
          latencyMs: Date.now() - started,
        };
      }
    }
  }

  // Olympus Biblioteca: /capitulo/<id>/...
  if (/olympus/i.test(baseUrl)) {
    const chLinks = [...new Set([...html.matchAll(/\/capitulo\/[^"'<> ]+/gi)].map((m) => new URL(m[0], baseUrl).href))].slice(0, 3);
    for (const chUrl of chLinks) {
      const chHtml = await fetch(chUrl, { headers: baseHeaders(baseUrl), signal: AbortSignal.timeout(10_000) })
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => "");
      const imgs = [...chHtml.matchAll(/https?:\/\/media\.imagesolymp\.[^"'<> ]+\.(?:webp|jpe?g|png)/gi)].map((m) => m[0]);
      const pageUrl = imgs.find((u) => /\/\d+_\d+\.(?:webp|jpe?g|png)$/i.test(u)) || imgs.find((u) => !/\/0\.\d+\.webp$/i.test(u)) || imgs[1] || imgs[0];
      if (pageUrl) {
        return { ok: true, targetName, sourceUrl: chUrl, imageUrl: pageUrl, headers: { "User-Agent": UA, Accept: "image/*", Referer: chUrl }, httpStatus: 200, latencyMs: Date.now() - started };
      }
    }
  }

  // MangaPill y genéricos con enlaces /chapters/ o /capitulo/
  const chLinks = [...new Set([...html.matchAll(/href="((?:https?:\/\/[^"]+)?\/(?:chapters?|capitulo|leer)\/[^"#?]+)"/gi)].map((m) => (m[1].startsWith("http") ? m[1] : new URL(m[1], baseUrl).href)))].slice(0, 4);
  for (const chUrl of chLinks) {
    const chHtml = await fetch(chUrl, { headers: baseHeaders(baseUrl), signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    const pageMatches = [...chHtml.matchAll(/data-src="(https?:\/\/[^"]+\.(?:png|jpe?g|webp)[^"]*)"/gi)].map((m) => m[1]);
    const imgs = (pageMatches.length ? pageMatches : [...chHtml.matchAll(/https?:\/\/[^"'<> ]+\.(?:png|jpe?g|webp)(?:\?[^"'<> ]*)?/gi)].map((m) => m[0]))
      .filter((u) => !/logo|icon|avatar|favicon|badge|banner|cover|thumb|\/covers\//i.test(u));
    const pageUrl = imgs[1] || imgs[0];
    if (pageUrl) {
      return { ok: true, targetName, sourceUrl: chUrl, imageUrl: pageUrl, headers: { "User-Agent": UA, Accept: "image/*", Referer: chUrl }, httpStatus: 200, latencyMs: Date.now() - started };
    }
  }

  return { ok: false, targetName, sourceUrl: baseUrl, httpStatus: res.status, latencyMs: Date.now() - started, reason: "Sin imágenes de capítulo extraíbles" };
}

/** Limpia nombre amigable desde una URL de proveedor externo. */
export function providerLabelFromUrl(rawUrl) {
  try {
    const h = new URL(rawUrl).hostname.replace(/^www\d*\./i, "");
    return h.split(".")[0].replace(/(^\w)/, (c) => c.toUpperCase());
  } catch {
    return rawUrl;
  }
}

export const CURATED_EXTERNAL_ANIME = [
  { targetName: "TioAnime (Externo ES)", baseUrl: "https://tioanime.com/", preferredHost: "yourupload|voe|ok\\.ru" },
  { targetName: "MonosChinos (Externo ES)", baseUrl: "https://monoschinos.st/", preferredHost: "mp4upload|yourupload|ok\\.ru|voe" },
  { targetName: "LatAnime Directo (Externo)", baseUrl: "https://latanime.org/", preferredHost: "mp4upload|ok\\.ru|yourupload|voe" },
  { targetName: "AnimeAV1 Directo · MP4Upload", baseUrl: "https://animeav1.com/", preferredHost: "mp4upload" },
];

export const CURATED_EXTERNAL_MANGA = [
  { targetName: "MangaPill (Externo EN)", baseUrl: "https://mangapill.com/" },
  { targetName: "WeebCentral (Externo EN)", baseUrl: "https://weebcentral.com/" },
  { targetName: "Olympus Biblioteca (Externo ES)", baseUrl: "https://olympusbiblioteca.com/capitulos" },
];

/** Recorre un addon Stremio: manifest.json -> catalog -> stream -> URL reproducible + proxyHeaders. */
export async function probeStremioAddon(manifestUrl, { fetchImpl = fetch } = {}) {
  const started = Date.now();
  const base = manifestUrl.replace(/\/manifest\.json(?:\?.*)?$/i, "");
  const manifestRes = await fetchImpl(manifestUrl, { headers: baseHeaders(), signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!manifestRes?.ok) return { ok: false, reason: `Manifest HTTP ${manifestRes?.status || 0}`, latencyMs: Date.now() - started };

  const manifest = await manifestRes.json().catch(() => null);
  const catalog = (manifest?.catalogs || []).find((c) => /series|anime|movie/i.test(c.type || "")) || manifest?.catalogs?.[0];
  if (!catalog) return { ok: false, reason: "Manifest sin catálogos", latencyMs: Date.now() - started };

  const catUrl = `${base}/catalog/${encodeURIComponent(catalog.type)}/${encodeURIComponent(catalog.id)}.json`;
  const catRes = await fetchImpl(catUrl, { headers: baseHeaders(base), signal: AbortSignal.timeout(8000) }).catch(() => null);
  const catJson = catRes?.ok ? await catRes.json().catch(() => null) : null;
  const meta = (catJson?.metas || [])[0];
  if (!meta?.id) return { ok: false, reason: "Catálogo Stremio vacío", latencyMs: Date.now() - started };

  const streamUrl = `${base}/stream/${encodeURIComponent(meta.type || catalog.type)}/${encodeURIComponent(meta.id)}.json`;
  const stRes = await fetchImpl(streamUrl, { headers: baseHeaders(base), signal: AbortSignal.timeout(8000) }).catch(() => null);
  const stJson = stRes?.ok ? await stRes.json().catch(() => null) : null;
  const stream = (stJson?.streams || []).find((s) => typeof s?.url === "string" && /^https?:\/\//i.test(s.url));
  if (!stream) return { ok: false, reason: "Sin stream HTTP en addon Stremio", latencyMs: Date.now() - started };

  return {
    ok: true,
    targetName: `${manifest.name || providerLabelFromUrl(base)} (Stremio)`,
    sourceUrl: streamUrl,
    mediaUrl: stream.url,
    headers: { "User-Agent": UA, ...(stream.behaviorHints?.proxyHeaders?.request || {}) },
    httpStatus: 200,
    latencyMs: Date.now() - started,
  };
}

/** Prueba APIs REST estilo Consumet / Aniwatch / HiAnime: búsqueda -> episodios -> stream sources. */
export async function probeConsumetOrAniwatchApi(apiBaseUrl, category = "anime", { fetchImpl = fetch } = {}) {
  const started = Date.now();
  const base = apiBaseUrl.replace(/\/+$/, "");

  const candidates =
    category === "manga"
      ? [`${base}/manga/mangadex/one piece`, `${base}/one piece`]
      : [`${base}/naruto`, `${base}/anime/gogoanime/naruto`, `${base}/meta/anilist/naruto`, `${base}/api/v2/hianime/search?q=naruto`];

  for (const searchUrl of candidates) {
    const sRes = await fetchImpl(searchUrl, { headers: baseHeaders(), signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!sRes?.ok) continue;
    const sJson = await sRes.json().catch(() => null);
    const items = sJson?.results || sJson?.data?.animes || sJson?.animes || [];
    const first = items[0];
    if (!first?.id) continue;

    const root = searchUrl.replace(/\/(?:naruto|one piece|\?q=.*)$/i, "").replace(/\/search$/i, "");
    const infoUrl = searchUrl.includes("hianime")
      ? `${root}/anime/${encodeURIComponent(first.id)}`
      : `${root}/info/${encodeURIComponent(first.id)}`;
    const iRes = await fetchImpl(infoUrl, { headers: baseHeaders(), signal: AbortSignal.timeout(8000) }).catch(() => null);
    const iJson = iRes?.ok ? await iRes.json().catch(() => null) : null;
    const ep = (iJson?.episodes || iJson?.data?.episodes || [])[0];
    const epId = ep?.id || ep?.episodeId;
    if (!epId) continue;

    const watchUrl = searchUrl.includes("hianime")
      ? `${root}/episode/sources?animeEpisodeId=${encodeURIComponent(epId)}`
      : `${root}/watch/${encodeURIComponent(epId)}`;
    const wRes = await fetchImpl(watchUrl, { headers: baseHeaders(), signal: AbortSignal.timeout(8000) }).catch(() => null);
    const wJson = wRes?.ok ? await wRes.json().catch(() => null) : null;
    const src = (wJson?.sources || wJson?.data?.sources || []).find((x) => typeof x?.url === "string" && /^https?:\/\//i.test(x.url));
    if (!src) continue;

    return {
      ok: true,
      targetName: `${providerLabelFromUrl(base)} (API)`,
      sourceUrl: watchUrl,
      mediaUrl: src.url,
      headers: { "User-Agent": UA, ...(wJson?.headers || wJson?.data?.headers || {}) },
      httpStatus: 200,
      latencyMs: Date.now() - started,
    };
  }

  return { ok: false, reason: "API sin rutas Consumet/Aniwatch compatibles", latencyMs: Date.now() - started };
}

/** Busca un capítulo alojado en MangaDex (omitir capítulos externos con 0 páginas). */
export async function extractMangaDexSample({ fetchImpl = fetch } = {}) {
  const started = Date.now();
  const feedUrl = "https://api.mangadex.org/manga?limit=8&order[followedCount]=desc&contentRating[]=safe&hasAvailableChapters=true";
  const mRes = await fetchImpl(feedUrl, { headers: { "User-Agent": "Kaze-Provider-Lab/2.0" }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
  const mData = mRes?.ok ? await mRes.json().catch(() => null) : null;
  for (const item of mData?.data || []) {
    const chRes = await fetchImpl(
      `https://api.mangadex.org/chapter?manga=${item.id}&translatedLanguage[]=es-la&translatedLanguage[]=es&translatedLanguage[]=en&limit=15&order[chapter]=desc`,
      { headers: { "User-Agent": "Kaze-Provider-Lab/2.0" }, signal: AbortSignal.timeout(12_000) },
    ).catch(() => null);
    const chData = chRes?.ok ? await chRes.json().catch(() => null) : null;
    const chapter = (chData?.data || []).find((c) => Number(c.attributes?.pages || 0) > 2 && !c.attributes?.externalUrl);
    if (!chapter) continue;

    const atHomeRes = await fetchImpl(`https://api.mangadex.org/at-home/server/${chapter.id}`, {
      headers: { "User-Agent": "Kaze-Provider-Lab/2.0" },
      signal: AbortSignal.timeout(12_000),
    }).catch(() => null);
    const atHome = atHomeRes?.ok ? await atHomeRes.json().catch(() => null) : null;
    const file = atHome?.chapter?.data?.[1] || atHome?.chapter?.data?.[0];
    if (!atHome?.baseUrl || !atHome?.chapter?.hash || !file) continue;

    return {
      ok: true,
      targetName: `MangaDex (${chapter.attributes?.translatedLanguage || "es"})`,
      sourceUrl: `https://mangadex.org/chapter/${chapter.id}`,
      imageUrl: `${atHome.baseUrl}/data/${atHome.chapter.hash}/${file}`,
      headers: { "User-Agent": UA },
      httpStatus: 200,
      latencyMs: Date.now() - started,
    };
  }
  return { ok: false, reason: "MangaDex sin capítulo disponible", httpStatus: mRes?.status || 0, latencyMs: Date.now() - started };
}

/** Verifica un ítem completo de verification_queue: API/Stremio/Extractor -> Fallback Browser -> ffprobe + Capturas + Gemini. */
export async function verifyQueueItem(item, { captureDir, geminiKey, useBrowserFallback = true } = {}) {
  const { category, kind, targetName, url, metadata = {} } = item;

  if (category === "manga") {
    let ex = metadata.adapter === "mangadex" || /mangadex\.org/i.test(url)
      ? await extractMangaDexSample()
      : await extractExternalMangaChapter({ targetName, baseUrl: url });

    if (!ex.ok && useBrowserFallback && !ex.cloudflare) {
      const br = await interceptMediaInBrowser(url, { mode: "manga" });
      if (br.ok && br.imageUrls[0]) {
        ex = { ok: true, targetName: `${targetName} (Browser)`, sourceUrl: br.finalUrl || url, imageUrl: br.imageUrls[0], headers: { "User-Agent": UA, ...br.headers }, httpStatus: 200, latencyMs: 500 };
      }
    }

    if (!ex.ok || !ex.imageUrl) {
      return {
        status: ex.cloudflare ? "blocked" : "failed",
        summary: ex.reason || "Sin páginas de manga extraíbles",
        probe: null,
        check: { endpointUrl: url, repoFullName: item.repoFullName, category, httpStatus: ex.httpStatus || 0, latencyMs: ex.latencyMs || 0, contentType: "", probeKind: ex.cloudflare ? "cf_bloqueado" : "sin_paginas", note: ex.reason || "Sin páginas", isAlive: false, hasCloudflare: Boolean(ex.cloudflare) },
      };
    }

    const probe = await probeMangaImage({ targetName: ex.targetName || targetName, sourceUrl: ex.sourceUrl, imageUrl: ex.imageUrl, headers: ex.headers, captureDir, geminiKey });
    return {
      status: probe.totalScore > 0 ? "verified" : "failed",
      summary: probe.verdict,
      probe,
      check: { endpointUrl: url, repoFullName: item.repoFullName, category, httpStatus: probe.httpStatus || 200, latencyMs: probe.latencyMs || ex.latencyMs, contentType: "image/chapter", probeKind: "manga_extraido", note: probe.verdict, isAlive: probe.totalScore > 0, hasCloudflare: false },
    };
  }

  // Anime: Stremio -> API -> Extractor HTML/Hosts -> Playwright fallback
  let ex = null;
  if (kind === "stremio" || /manifest\.json/i.test(url)) {
    ex = await probeStremioAddon(url);
  } else if (kind === "api") {
    ex = await probeConsumetOrAniwatchApi(url, "anime");
  }
  if (!ex?.ok) {
    ex = await extractExternalAnimeStream({ targetName, baseUrl: url, preferredHost: metadata.preferredHost || "" });
  }
  if (!ex.ok && useBrowserFallback && !ex.cloudflare) {
    const br = await interceptMediaInBrowser(url, { mode: "video" });
    if (br.ok && br.mediaUrls[0]) {
      ex = { ok: true, targetName: `${targetName} (Browser)`, sourceUrl: br.finalUrl || url, mediaUrl: br.mediaUrls[0], headers: { "User-Agent": UA, ...br.headers }, hostName: "Browser", httpStatus: 200, latencyMs: 600 };
    }
  }

  if (!ex.ok || !ex.mediaUrl) {
    return {
      status: ex.cloudflare ? "blocked" : "failed",
      summary: ex.reason || "Sin stream extraíble",
      probe: null,
      check: { endpointUrl: url, repoFullName: item.repoFullName, category, httpStatus: ex.httpStatus || 0, latencyMs: ex.latencyMs || 0, contentType: "", probeKind: ex.cloudflare ? "cf_bloqueado" : "sin_stream", note: ex.reason || "Sin stream", isAlive: Boolean(ex.httpStatus && ex.httpStatus < 400 && !ex.cloudflare), hasCloudflare: Boolean(ex.cloudflare) },
    };
  }

  const probe = await probeVideo({ targetName: ex.targetName || targetName, sourceUrl: ex.sourceUrl, mediaUrl: ex.mediaUrl, headers: ex.headers, captureDir, geminiKey });
  return {
    status: probe.totalScore > 10 ? "verified" : "failed",
    summary: probe.verdict,
    probe,
    check: { endpointUrl: url, repoFullName: item.repoFullName, category, httpStatus: probe.httpStatus || 200, latencyMs: probe.latencyMs || ex.latencyMs, contentType: "video/stream", probeKind: "video_extraido", note: `Extrajo ${ex.hostName || "stream"}: ${probe.verdict}`, isAlive: probe.totalScore > 10, hasCloudflare: false },
  };
}
