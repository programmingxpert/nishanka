const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { applyMusicProfile } = require('../../utils/musicAudio');
const GuildSettings = require('../../models/guildSettingsSchema');

async function run(context, profile, slash) {
    if (slash) await context.deferReply();
    const reply = content => slash ? context.editReply({ content }) : context.reply({ content });
    const player = context.client.activePlayers.get(context.guild.id);
    if (!player) return reply('Start a song or radio station first.');
    if (context.member?.voice?.channelId !== player.voiceChannel) return reply('Join my voice channel to change the sound.');
    const settings = await GuildSettings.findOne({ guildId: context.guild.id });
    if (settings?.music?.djRoleId && !context.member.roles.cache.has(settings.music.djRoleId)) return reply('Only the DJ role can change the sound.');
    try {
        if (profile === 'quality') {
            const channel = context.member.voice.channel;
            if (!context.member.permissions.has(PermissionFlagsBits.ManageChannels)) return reply('You need Manage Channels permission to raise the voice bitrate.');
            if (!channel.permissionsFor(context.guild.members.me)?.has(PermissionFlagsBits.ManageChannels)) return reply('I need Manage Channels permission to raise this voice channel\'s bitrate.');
            const target = context.guild.maximumBitrate;
            if (channel.bitrate < target) await channel.setBitrate(target, 'Music listener requested maximum voice quality');
            return reply(`Voice quality: **${Math.round(channel.bitrate / 1000)} kbps**, the maximum currently available for this server. Your audio profile is unchanged.`);
        }
        await applyMusicProfile(player, profile);
        return reply(profile === 'bass'
            ? 'Audio profile: **bass**. Warmer low end with a lower overall level to avoid overdriving the sound.'
            : `Audio profile: **${profile}**. Original tone, with no added bass boost.`);
    } catch (error) {
        console.error('Audio profile failed:', error.message);
        return reply('Could not change the sound. Choose balanced, bass, flat, or quality and try again.');
    }
}

module.exports = {
    category: 'music', cooldown: 3,
    data: new SlashCommandBuilder().setName('audio').setDescription('Set the music tone.')
        .addStringOption(o => o.setName('profile').setDescription('Audio profile').setRequired(true)
            .addChoices({ name: 'Balanced', value: 'balanced' }, { name: 'Bass', value: 'bass' }, { name: 'Flat', value: 'flat' },
                { name: 'Maximum voice bitrate', value: 'quality' })),
    execute: interaction => run(interaction, interaction.options.getString('profile'), true),
    executePrefix: (message, args) => run(message, (args[0] || 'balanced').toLowerCase(), false),
};
