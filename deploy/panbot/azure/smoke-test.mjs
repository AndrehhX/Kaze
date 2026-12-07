// Prueba de humo: carga todos los módulos de PanBot (excepto el servicio, que
// se conecta a Discord) para verificar dependencias nativas y sintaxis.
const mods = [
  "./cards.mjs",
  "./ai.mjs",
  "./levels.mjs",
  "./kaze-features.mjs",
  "./pixel.mjs",
  "./pixel-font.mjs",
  "./orunei-link.mjs",
  "./status.mjs",
  "./panels.mjs",
  "./tickets.mjs",
  "./starboard.mjs",
  "./birthdays.mjs",
  "./follows.mjs",
  "./channel-names.mjs",
  "./server-permissions.mjs",
  "./ui.mjs",
];

let fallos = 0;
for (const m of mods) {
  try {
    await import(m);
    console.log("ok   " + m);
  } catch (e) {
    fallos++;
    console.error("FALLO " + m + ": " + (e && e.message ? e.message : e));
  }
}

// Comprobación explícita del canvas (genera las tarjetas y bienvenidas).
try {
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  const c = createCanvas(64, 64);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#a855f7";
  ctx.fillRect(0, 0, 64, 64);
  const buf = c.toBuffer("image/png");
  console.log("ok   canvas (" + buf.length + " bytes PNG, " + GlobalFonts.families.length + " familias)");
} catch (e) {
  fallos++;
  console.error("FALLO canvas: " + e.message);
}

// Comprobación de voz (opus).
try {
  const opus = await import("@discordjs/opus");
  console.log("ok   opus (" + Object.keys(opus).join(", ") + ")");
} catch (e) {
  fallos++;
  console.error("FALLO opus: " + e.message);
}

console.log(fallos === 0 ? "TODO OK" : fallos + " FALLOS");
process.exit(fallos === 0 ? 0 : 1);
