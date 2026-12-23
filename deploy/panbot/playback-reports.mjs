// Tickets automáticos a partir de los reportes de reproducción de la web.
// La web guarda en Supabase (reports, target_type='playback') y este poller abre
// un canal privado de staff por cada reporte nuevo. El estado pasa a 'reviewing'
// tras abrir el ticket para no duplicarlo si el bot se reinicia.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, PermissionFlagsBits as P } from "discord.js";

const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const STAFF_ROLES = (process.env.STAFF_ROLE_IDS || "1573416756972757162,1573416759573356594").split(",").filter(Boolean);
const INTERVAL_MS = 60_000;
const log = (...a) => console.log("[reportes]", ...a);

const sb = (path, init = {}) =>
  fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(15_000),
  });

async function poll(client) {
  if (!SB_URL || !SB_KEY) return;
  const res = await sb("reports?target_type=eq.playback&status=eq.open&order=created_at.asc&limit=10&select=id,target_id,details,created_at,reporter_id");
  if (!res.ok) return log("supabase", res.status);
  const rows = await res.json();
  const guild = client.guilds.cache.first();
  if (!guild) return;
  for (const row of rows) {
    const short = String(row.id).slice(0, 8);
    const staffCat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && /STAFF/i.test(c.name.normalize("NFKC")));
    const staffAllow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.ManageMessages];
    let channel;
    try {
      channel = await guild.channels.create({
        name: `reporte-${short}`,
        type: ChannelType.GuildText,
        parent: staffCat?.id ?? null,
        topic: `ticket:${row.reporter_id}:ticket_bug:${Date.parse(row.created_at) || Date.now()} · Reporte de reproducción ${short}`,
        permissionOverwrites: [
          { id: guild.id, deny: [P.ViewChannel] },
          { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.ManageChannels] },
          ...STAFF_ROLES.filter((id) => guild.roles.cache.has(id)).map((id) => ({ id, allow: staffAllow })),
        ],
      });
    } catch (e) {
      log("no se pudo crear el canal", e.message);
      continue;
    }
    const close = new ButtonBuilder().setCustomId("close_ticket").setLabel("Cerrar ticket").setEmoji("🔒").setStyle(ButtonStyle.Danger);
    const pings = STAFF_ROLES.filter((id) => guild.roles.cache.has(id));
    const [anime, episode] = String(row.target_id || "").split(":");
    await channel
      .send({
        content: pings.map((id) => `<@&${id}>`).join(" ") || undefined,
        embeds: [
          new EmbedBuilder()
            .setColor(0xef4444)
            .setTitle("🐛 Reporte de reproducción")
            .setDescription(
              `**Anime/ID:** ${anime || "?"} · **Episodio:** ${episode || "?"}\n**Reporte:** \`${short}\` · <@${row.reporter_id}>\n\`\`\`\n${(row.details || "(sin detalle)").slice(0, 1800)}\n\`\`\``,
            )
            .setFooter({ text: `Creado ${row.created_at}` }),
        ],
        components: [new ActionRowBuilder().addComponents(close)],
        allowedMentions: { roles: pings },
      })
      .catch((e) => log("mensaje", e.message));
    await sb(`reports?id=eq.${row.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "reviewing" }) }).catch(() => {});
    log("ticket", channel.name);
  }
}

/** Arranca el poller cuando el bot está conectado. */
export function startPlaybackReportPoller(client) {
  const run = () => poll(client).catch((e) => log("error", e.message));
  client.once(Events.ClientReady, () => {
    run();
    setInterval(run, INTERVAL_MS).unref?.();
  });
}
