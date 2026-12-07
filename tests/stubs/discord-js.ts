/**
 * Stub de resolución para `discord.js` en las pruebas unitarias.
 *
 * Los tests de PanBot ya declaran `vi.mock('discord.js', ...)`, pero Vitest
 * necesita poder resolver el módulo antes de aplicar el mock. En CI solo se
 * instalan las dependencias de la raíz, no las de `deploy/panbot`, así que
 * este archivo evita instalar discord.js (y sus módulos nativos) solo para
 * ejecutar pruebas que no hablan con Discord.
 *
 * Si alguna prueba importa un módulo de PanBot sin mockear discord.js, debe
 * mockearlo: este stub no implementa la API real.
 */

class Builder {
  constructor(..._args: unknown[]) {}
  setName() { return this; }
  setDescription() { return this; }
  setCustomId() { return this; }
  setStyle() { return this; }
  setLabel() { return this; }
  setEmoji() { return this; }
  setURL() { return this; }
  setDisabled() { return this; }
  addComponents(..._args: unknown[]) { return this; }
  addFields(..._args: unknown[]) { return this; }
  addIntegerOption(..._args: unknown[]) { return this; }
  addStringOption(..._args: unknown[]) { return this; }
  addUserOption(..._args: unknown[]) { return this; }
  addBooleanOption(..._args: unknown[]) { return this; }
  setTitle() { return this; }
  setColor() { return this; }
  setImage() { return this; }
  setFooter() { return this; }
  setTimestamp() { return this; }
  setAuthor() { return this; }
  setThumbnail() { return this; }
  setFile() { return this; }
  toJSON() { return {}; }
}

export {
  Builder as ActionRowBuilder,
  Builder as AttachmentBuilder,
  Builder as ButtonBuilder,
  Builder as EmbedBuilder,
  Builder as SlashCommandBuilder,
};

export const Events = {
  ClientReady: 'clientReady',
  MessageCreate: 'messageCreate',
  InteractionCreate: 'interactionCreate',
  GuildMemberAdd: 'guildMemberAdd',
  GuildMemberRemove: 'guildMemberRemove',
  VoiceStateUpdate: 'voiceStateUpdate',
} as const;

export const MessageFlags = { Ephemeral: 64 } as const;
export const ButtonStyle = { Primary: 1, Secondary: 2, Success: 3, Danger: 4, Link: 5 } as const;
export const ChannelType = { GuildText: 0, GuildVoice: 2, GuildCategory: 4 } as const;
export const PermissionFlagsBits = new Proxy({} as Record<string, number>, {
  get: () => 0,
});
export const AuditLogEvent = new Proxy({} as Record<string, number>, {
  get: (_target, prop) => String(prop),
});
