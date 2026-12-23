// Tickets automáticos de la web: reportes de reproducción y peticiones de anime.
// La web guarda en Supabase (reports / anime_requests) y este poller abre un canal
// privado de staff por cada fila nueva. La fila se marca para no duplicarla.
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

/** Crea el canal privado de staff con su embed y el botón de cerrar. */
async function openStaffTicket(guild, { name, topic, color, title, description }) {
  const staffCat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && /STAFF/i.test(c.name.normalize("NFKC")));
  const staffAllow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.ManageMessages];
  const channel = await guild.channels.create({
    name,
    type: ChannelType.GuildText,
    parent: staffCat?.id ?? null,
    topic,
    permissionOverwrites: [
      { id: guild.id, deny: [P.ViewChannel] },
      { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.ManageChannels] },
      ...STAFF_ROLES.filter((id) => guild.roles.cache.has(id)).map((id) => ({ id, allow: staffAllow })),
    ],
  });
  const close = new ButtonBuilder().setCustomId("close_ticket").setLabel("Cerrar ticket").setEmoji("🔒").setStyle(ButtonStyle.Danger);
  const pings = STAFF_ROLES.filter((id) => guild.roles.cache.has(id));
  await channel
    .send({
      content: pings.map((id) => `<@&${id}>`).join(" ") || undefined,
      embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(description).setFooter({ text: "Cuando esté resuelto, pulsa 🔒 Cerrar ticket" })],
      components: [new ActionRowBuilder().addComponents(close)],
      allowedMentions: { roles: pings },
    })
    .catch((e) => log("mensaje", e.message));
  return channel;
}

async function pollReports(client, guild) {
  const res = await sb("reports?target_type=eq.playback&status=eq.open&order=created_at.asc&limit=10&select=id,target_id,details,created_at,reporter_id");
  if (!res.ok) return log("supabase reports", res.status);
  for (const row of await res.json()) {
    const short = String(row.id).slice(0, 8);
    const [anime, episode] = String(row.target_id || "").split(":");
    let channel;
    try {
      channel = await openStaffTicket(guild, {
        name: `reporte-${short}`,
        topic: `ticket:${row.reporter_id}:ticket_bug:${Date.parse(row.created_at) || Date.now()} · Reporte de reproducción ${short}`,
        color: 0xef4444,
        title: "🐛 Reporte de reproducción",
        description: `**Anime/ID:** ${anime || "?"} · **Episodio:** ${episode || "?"}\n**Reporte:** \`${short}\` · <@${row.reporter_id}>\n\`\`\`\n${(row.details || "(sin detalle)").slice(0, 1800)}\n\`\`\``,
      });
    } catch (e) {
      log("no se pudo crear el canal", e.message);
      continue;
    }
    await sb(`reports?id=eq.${row.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "reviewing" }) }).catch(() => {});
    log("ticket", channel.name);
  }
}

async function pollRequests(client, guild) {
  const res = await sb("anime_requests?status=eq.open&order=created_at.asc&limit=10&select=id,title,note,created_at,user_id");
  if (!res.ok) return log("supabase requests", res.status);
  for (const row of await res.json()) {
    const short = String(row.id).slice(0, 8);
    let channel;
    try {
      channel = await openStaffTicket(guild, {
        name: `pedido-${short}`,
        topic: `ticket:${row.user_id}:ticket_general:${Date.parse(row.created_at) || Date.now()} · Petición de anime ${short}`,
        color: 0x22c55e,
        title: "📩 Petición de anime",
        description: `**${row.title}**\n**Pedido:** \`${short}\` · <@${row.user_id}>\n${row.note ? `\n${row.note.slice(0, 1500)}` : ""}`,
      });
    } catch (e) {
      log("no se pudo crear el canal", e.message);
      continue;
    }
    await sb(`anime_requests?id=eq.${row.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "seen" }) }).catch(() => {});
    log("pedido", channel.name);
  }
}

/** Arranca el poller cuando el bot está conectado. */
export function startPlaybackReportPoller(client) {
  const run = async () => {
    const guild = client.guilds.cache.first();
    if (!guild) return;
    await pollReports(client, guild).catch((e) => log("error", e.message));
    await pollRequests(client, guild).catch((e) => log("error", e.message));
  };
  client.once(Events.ClientReady, () => {
    run();
    setInterval(run, INTERVAL_MS).unref?.();
  });
}
