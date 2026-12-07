// Extractor headless bajo demanda (Playwright + Chromium) para sitios SPA o reproductores JS dinámicos.
// Abre una sola instancia aislada, intercepta respuestas de red reales (.m3u8, .mp4, imágenes manga >= 20KB) y cierra siempre.
import fs from "node:fs";

const EXECUTABLE_CANDIDATES = [
  process.env.CHROMIUM_PATH,
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].filter(Boolean);

async function loadPlaywright() {
  try {
    return await import("playwright-core");
  } catch {
    try {
      return await import("playwright");
    } catch {
      return null;
    }
  }
}

export async function interceptMediaInBrowser(targetUrl, { mode = "video", timeoutMs = 12_000 } = {}) {
  const pw = await loadPlaywright();
  if (!pw?.chromium) {
    return { ok: false, mediaUrls: [], imageUrls: [], apiEndpoints: [], error: "Playwright no instalado" };
  }

  const executablePath = EXECUTABLE_CANDIDATES.find((p) => fs.existsSync(p));
  let browser;
  try {
    browser = await pw.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--mute-audio"],
    });
    const context = await browser.newContext({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    const mediaUrls = [];
    const imageUrls = [];
    const apiEndpoints = [];

    page.on("response", async (res) => {
      try {
        const u = res.url();
        const ct = (res.headers()["content-type"] || "").toLowerCase();
        if (ct.includes("mpegurl") || ct.startsWith("video/") || /\.(m3u8|mp4)(\?|$)/i.test(u)) {
          if (!mediaUrls.includes(u)) mediaUrls.push(u);
        } else if (mode === "manga" && ct.startsWith("image/") && !/logo|icon|avatar|favicon|badge|thumb|cover/i.test(u)) {
          const len = Number(res.headers()["content-length"] || 0);
          if (len === 0 || len >= 20_000) {
            if (!imageUrls.includes(u)) imageUrls.push(u);
          }
        } else if (ct.includes("application/json") && /episode|chapter|stream|watch|manifest|anime|manga/i.test(u)) {
          if (!apiEndpoints.includes(u)) apiEndpoints.push(u);
        }
      } catch {
        // ignorar errores de cierre de stream
      }
    });

    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs }).catch(() => {});
    await page.waitForTimeout(2500);

    // En modo video, intentar navegar al primer enlace de episodio o pulsar un botón de play si existe
    if (mode === "video" && !mediaUrls.length) {
      const epHref = await page
        .evaluate(() => {
          const a = [...document.querySelectorAll("a[href]")].find((x) => /\/(ver|watch|episodio|episode)\//i.test(x.getAttribute("href") || ""));
          return a ? a.href : "";
        })
        .catch(() => "");
      if (epHref) {
        await page.goto(epHref, { waitUntil: "domcontentloaded", timeout: timeoutMs }).catch(() => {});
        await page.waitForTimeout(3000);
      }
      await page.locator("video, .play-btn, button[aria-label*='Play' i], [data-player]").first().click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(2500);
    }

    if (mode === "manga" && !imageUrls.length) {
      const chHref = await page
        .evaluate(() => {
          const a = [...document.querySelectorAll("a[href]")].find((x) => /\/(chapters?|capitulo|leer)\//i.test(x.getAttribute("href") || ""));
          return a ? a.href : "";
        })
        .catch(() => "");
      if (chHref) {
        await page.goto(chHref, { waitUntil: "domcontentloaded", timeout: timeoutMs }).catch(() => {});
        await page.waitForTimeout(3000);
      }
    }

    return {
      ok: mediaUrls.length > 0 || imageUrls.length > 0,
      mediaUrls,
      imageUrls,
      apiEndpoints,
      headers: { Referer: page.url() || targetUrl },
      finalUrl: page.url() || targetUrl,
    };
  } catch (e) {
    return { ok: false, mediaUrls: [], imageUrls: [], apiEndpoints: [], error: e?.message || String(e) };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
