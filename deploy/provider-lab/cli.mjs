import path from "node:path";
import { fileURLToPath } from "node:url";
import { getRanking, insertProbe, openLabDb, upsertSeed } from "./db.mjs";
import { runGithubDiscovery } from "./github-discovery.mjs";
import { probeMangaImage, probeVideo } from "./visual-inspector.mjs";
import { buildMarkdownReport, runContinuousDaemon, runCycle, syncSeedsFromFile, writeReports } from "./agent.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.join(DIR, ".env"));
} catch {
  // .env es opcional en pruebas locales
}

const [, , cmd = "help", ...args] = process.argv;

function parseFlag(name) {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

const positional = args.filter((a) => !a.startsWith("--"));

async function main() {
  const db = openLabDb(path.join(DIR, "data", "lab.db"));
  const captureDir = path.join(DIR, "captures");
  const reportDir = path.join(DIR, "reports");
  const geminiKey = process.env.GEMINI_API_KEY || "";

  syncSeedsFromFile(db, path.join(DIR, "seeds.json"));

  if (cmd === "discover") {
    const res = await runGithubDiscovery(db);
    writeReports(db, reportDir);
    console.log("DISCOVER_OK", JSON.stringify(res));
  } else if (cmd === "probe-video") {
    const [mediaUrl, targetName = "Custom Stream"] = positional;
    if (!mediaUrl) throw new Error("Uso: node cli.mjs probe-video <url> [nombre] [--referer=...] [--origin=...]");
    const referer = parseFlag("referer");
    const origin = parseFlag("origin");
    const headers = { ...(referer ? { Referer: referer } : {}), ...(origin ? { Origin: origin } : {}) };
    const result = await probeVideo({ targetName, sourceUrl: mediaUrl, mediaUrl, headers, captureDir, geminiKey });
    insertProbe(db, result);
    writeReports(db, reportDir);
    console.log(JSON.stringify(result, null, 2));
  } else if (cmd === "probe-manga") {
    const [imageUrl, targetName = "Custom Manga Page"] = positional;
    if (!imageUrl) throw new Error("Uso: node cli.mjs probe-manga <imageUrl> [nombre]");
    const result = await probeMangaImage({ targetName, sourceUrl: imageUrl, imageUrl, captureDir, geminiKey });
    insertProbe(db, result);
    writeReports(db, reportDir);
    console.log(JSON.stringify(result, null, 2));
  } else if (cmd === "add-seed") {
    const [category, kind, value, ...labelParts] = positional;
    if (!category || !kind || !value) {
      throw new Error("Uso: node cli.mjs add-seed <anime|manga> <query|repo|url> <valor> [etiqueta]");
    }
    upsertSeed(db, { category, kind, value, label: labelParts.join(" ") });
    console.log("SEED_ADDED", category, kind, value);
  } else if (cmd === "run-cycle") {
    db.close();
    const out = await runCycle(DIR, { researchMs: args.includes("--skip-github") ? 1000 : 45_000 });
    console.log("CYCLE_OK", JSON.stringify({ research: out.researchStats, testedNow: out.phase2Stats.testedNow, reposTotal: out.ranking.repos.length }));
    return;
  } else if (cmd === "daemon") {
    db.close();
    await runContinuousDaemon(DIR);
    return;
  } else if (cmd === "report") {
    const ranking = getRanking(db);
    console.log(buildMarkdownReport(ranking));
  } else {
    console.log("Comandos: discover | probe-video | probe-manga | add-seed | run-cycle | daemon | report");
  }

  db.close();
}

main().catch((err) => {
  console.error("LAB_ERROR", err?.message || err);
  process.exit(1);
});
