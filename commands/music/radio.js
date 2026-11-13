const { SlashCommandBuilder, EmbedBuilder, escapeMarkdown, PermissionFlagsBits,
    ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { searchStations, getStation, getStreamUrl, findPlaceDirectory } = require('../../utils/radioGarden');
const { createMusicConnection } = require('../../utils/musicConnection');

async function browse(context, directory, reply) {
    let index = 0;
    let busy = false;
    let current;
    const render = async () => {
        current = await directory.page(index);
        const rows = [];
        if (current.stations.length) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId('radio_station').setPlaceholder('Choose a station').addOptions(current.stations.map(s => ({
                label: s.title.slice(0, 100), description: (s.subtitle || 'Radio Garden').slice(0, 100), value: s.id,
            })))));
        rows.push(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('radio_previous').setEmoji('\u25c0').setStyle(ButtonStyle.Secondary).setDisabled(index === 0),
            new ButtonBuilder().setCustomId('radio_next').setEmoji('\u25b6').setStyle(ButtonStyle.Secondary).setDisabled(!current.hasNext)));
        return { embeds: [new EmbedBuilder().setColor('#00A86B').setTitle(`Radio: ${directory.title}`.slice(0, 256))
            .setDescription(current.stations.map(s => `**[${escapeMarkdown(s.title).slice(0, 120)}](https://radio.garden/listen/station/${s.id})**\n${escapeMarkdown(s.subtitle || '').slice(0, 150)}`).join('\n\n') || 'No stations listed here.')
            .setFooter({ text: `Page ${index + 1}${current.total === null ? '' : ` | ${current.total} stations`}` })],
            components: rows, allowedMentions: { parse: [] } };
    };
    const message = await reply(await render());
    const owner = context.user?.id || context.author.id;
    const collector = message.createMessageComponentCollector({ time: 600000 });
    collector.on('collect', async interaction => {
        let acquired = false;
        try {
            if (interaction.user.id !== owner) return await interaction.reply({ content: 'Open your own radio search to choose a station.', ephemeral: true });
            if (busy) return await interaction.reply({ content: 'Still loading stations. Please wait a moment.', ephemeral: true });
            if (interaction.customId === 'radio_station') {
                if (!current.stations.some(s => s.id === interaction.values[0])) return await interaction.deferUpdate();
                busy = true;
                acquired = true;
                await run(interaction, 'play', interaction.values[0], true, true);
            } else {
                busy = true;
                acquired = true;
                await interaction.deferUpdate();
                const previous = index;
                index = Math.max(0, index + (interaction.customId === 'radio_next' ? 1 : -1));
                try { await interaction.editReply(await render()); }
                catch (error) { index = previous; throw error; }
            }
        } catch (error) {
            console.error('Radio browser failed:', error.message);
            await interaction.followUp({ content: 'Could not load stations. Please try again.', ephemeral: true }).catch(() => {});
        } finally { if (acquired) busy = false; }
    });
    collector.on('end', () => message.edit({ components: [] }).catch(() => {}));
}

async function run(context, action, query, slash, selected = false) {
    const reply = payload => slash ? context.editReply(payload) : context.reply(payload);
    if (slash) await context.deferReply();
    if (!query || query.length > 200 || !['play', 'search'].includes(action)) {
        return reply('Use `-radio search <station name>` or `-radio play <name, station ID, or Radio Garden link>`.');
    }
    let createdPlayer;
    try {
        const directory = selected ? null : await findPlaceDirectory(query);
        if (directory) {
            if (action === 'search' || directory.kind !== 'city') return await browse(context, directory, reply);
            const first = (await directory.page(0)).stations[0];
            if (!first) return reply('No stations are currently listed in that city.');
            query = first.id;
        }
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
        .addStringOption(option => option.setName('query').setDescription('City, country, station name, station ID, or Radio Garden link').setRequired(true).setMaxLength(200)),
    execute: interaction => run(interaction, interaction.options.getString('action'), interaction.options.getString('query'), true),
    executePrefix(message, args) {
        const explicit = ['search', 'play'].includes(args[0]?.toLowerCase());
        return run(message, explicit ? args[0].toLowerCase() : 'play', args.slice(explicit ? 1 : 0).join(' ').trim(), false);
    },
};
