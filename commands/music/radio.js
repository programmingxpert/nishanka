const { SlashCommandBuilder, EmbedBuilder, escapeMarkdown, PermissionFlagsBits } = require('discord.js');
const { searchStations, getStation, getStreamUrl } = require('../../utils/radioGarden');
const { createMusicConnection } = require('../../utils/musicConnection');

async function run(context, action, query, slash) {
    const reply = payload => slash ? context.editReply(payload) : context.reply(payload);
    if (slash) await context.deferReply();
    if (!query || query.length > 200 || !['play', 'search'].includes(action)) {
        return reply('Use `-radio search <station name>` or `-radio play <name, station ID, or Radio Garden link>`.');
    }
    let createdPlayer;
    try {
        if (action === 'search') {
            const stations = await searchStations(query);
            if (!stations.length) return reply('No radio stations found. Try a different station name.');
            return reply({ embeds: [new EmbedBuilder().setColor('#00A86B').setTitle('Radio Garden stations')
                .setDescription(stations.map(station =>
                    `**[${escapeMarkdown(station.title).slice(0, 100)}](https://radio.garden/listen/station/${station.id})**\n${escapeMarkdown(station.subtitle || '').slice(0, 100)} | ID: \`${station.id}\``
                ).join('\n\n'))], allowedMentions: { parse: [] } });
        }

        const voice = context.member?.voice?.channel;
        if (!voice) return reply('Join a voice channel first.');
        const permissions = voice.permissionsFor(context.guild.members.me);
        if (!permissions?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
            return reply('I need Connect and Speak permissions in your voice channel.');
        }
        const client = context.client;
        let player = client.riffy.players.get(context.guild.id);
        if (player && player.voiceChannel !== voice.id) return reply('Join my current voice channel to add a station.');
        const station = await getStation(query);
        const stream = await getStreamUrl(station.id);
        // Recheck after network requests so concurrent commands share one player.
        player = client.riffy.players.get(context.guild.id);
        if (player && player.voiceChannel !== voice.id) return reply('Join my current voice channel to add a station.');
        if (!player) {
            if (!client.riffy.leastUsedNodes.length) return reply('The music servers are reconnecting. Please try again shortly.');
            player = createMusicConnection(client.riffy, {
                guildId: context.guild.id, voiceChannel: voice.id, textChannel: context.channel.id, deaf: true,
            });
            createdPlayer = player;
        }
        client.activePlayers.set(context.guild.id, player);
        const requester = slash ? context.user : context.author;
        const result = await client.riffy.resolve({ query: stream, requester, node: player.node });
        const track = result.tracks?.[0];
        if (!track?.track) throw new Error('The music server cannot load this station. Try another station.');
        Object.assign(track.info, {
            title: station.title, author: [station.place?.title, station.country?.title].filter(Boolean).join(', ') || 'Radio Garden',
            uri: station.url, stream: true, seekable: false, isRadioGarden: true, requester,
        });
        player.textChannel = context.channel.id;
        player.queue.add(track);
        if (!player.playing && !player.paused) {
            try {
                await player.play();
            } catch (error) {
                const index = player.queue.indexOf(track);
                if (index !== -1) player.queue.splice(index, 1);
                throw error;
            }
        }
        return reply({ embeds: [new EmbedBuilder().setColor('#00A86B').setTitle('Radio station added')
            .setDescription(`[${escapeMarkdown(station.title)}](${station.url})`)
            .addFields({ name: 'Location', value: track.info.author.slice(0, 1024), inline: true },
                { name: 'Broadcast', value: 'LIVE', inline: true })], allowedMentions: { parse: [] } });
    } catch (error) {
        console.error('Radio Garden command failed:', error.message);
        if (createdPlayer && !createdPlayer.playing && !createdPlayer.queue.length) {
            createdPlayer.destroy();
            context.client.activePlayers.delete(context.guild.id);
        }
        return reply({ content: `Could not load radio: ${error.message}`.slice(0, 1800), allowedMentions: { parse: [] } });
    }
}

module.exports = {
    category: 'music', cooldown: 5,
    data: new SlashCommandBuilder().setName('radio').setDescription('Search or play live Radio Garden stations.')
        .addStringOption(option => option.setName('action').setDescription('Search stations or play one').setRequired(true)
            .addChoices({ name: 'Play', value: 'play' }, { name: 'Search', value: 'search' }))
        .addStringOption(option => option.setName('query').setDescription('Station name, station ID, or Radio Garden link').setRequired(true).setMaxLength(200)),
    execute: interaction => run(interaction, interaction.options.getString('action'), interaction.options.getString('query'), true),
    executePrefix(message, args) {
        const explicit = ['search', 'play'].includes(args[0]?.toLowerCase());
        return run(message, explicit ? args[0].toLowerCase() : 'play', args.slice(explicit ? 1 : 0).join(' ').trim(), false);
    },
};
