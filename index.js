/* eslint-disable */
require('dns').setDefaultResultOrder('ipv4first');
require('./utils/logger'); // Start console log interception immediately
require('dotenv').config({ override: true });

// Single-instance lock to prevent duplicate bot processes
const fs = require('fs');
const path = require('path');
const lockFilePath = path.join(__dirname, 'bot.lock');
const readyFilePath = path.join(__dirname, 'bot.ready');

try { fs.unlinkSync(readyFilePath); } catch (e) {
    if (e.code !== 'ENOENT') console.warn('Failed to clear bot.ready file:', e.message);
}

if (fs.existsSync(lockFilePath)) {
    let oldPid;
    try {
        oldPid = parseInt(fs.readFileSync(lockFilePath, 'utf8'), 10);
        if (!isNaN(oldPid)) {
            process.kill(oldPid, 0);
            console.error(`❌ [Error] Another instance of Nishanka is already running (PID: ${oldPid}). Exiting to prevent duplicates.`);
            process.exit(1);
        }
    } catch (e) {
        if (e.code === 'EPERM') {
            console.error(`❌ [Error] Another instance of Nishanka is running (PID: ${oldPid}) but permissions prevent checking. Exiting.`);
            process.exit(1);
        }
        try {
            fs.unlinkSync(lockFilePath);
        } catch (_) {}
    }
}

try {
    fs.writeFileSync(lockFilePath, process.pid.toString(), 'utf8');
} catch (e) {
    console.warn('⚠️ [Warning] Failed to write bot.lock file:', e.message);
}

const cleanLock = () => {
    try {
        if (fs.existsSync(lockFilePath)) {
            const currentPid = parseInt(fs.readFileSync(lockFilePath, 'utf8'), 10);
            if (currentPid === process.pid) {
                fs.unlinkSync(lockFilePath);
            }
        }
    } catch (_) {}
    try { fs.unlinkSync(readyFilePath); } catch (_) {}
};
process.on('SIGINT', () => { cleanLock(); process.exit(0); });
process.on('SIGTERM', () => { cleanLock(); process.exit(0); });
process.on('exit', cleanLock);
const config = require('./config.json');

// Silences deprecated "ephemeral" response options warnings from discord.js
const originalEmitWarning = process.emitWarning;
process.emitWarning = function(warning, ...args) {
    if (typeof warning === 'string' && warning.includes('ephemeral')) return;
    if (warning instanceof Error && warning.message && warning.message.includes('ephemeral')) return;
    return originalEmitWarning.call(process, warning, ...args);
};

// Global process error handlers to prevent unhandled rejection/exception crashes
process.on('unhandledRejection', (reason, promise) => {
    const msg = reason?.message || String(reason);
    if (msg.includes('Node Request') || msg.includes('fetch failed') || reason?.code === 'ETIMEDOUT' || reason?.code === 'ECONNRESET') {
        console.warn(`⚠️ [Network Warning] Unhandled Rejection (Music Node/Network issue): ${msg}`);
    } else {
        console.error('💥 Unhandled Rejection at:', promise, 'reason:', reason);
    }
});
process.on('uncaughtException', (err) => {
    console.error('💥 Uncaught Exception thrown:', err);
});

const { Client, GatewayIntentBits, Partials, Collection, AttachmentBuilder, EmbedBuilder, GatewayDispatchEvents } = require('discord.js');

// Minimal & aesthetic bot branding and custom emojis across all embeds
const originalToJSON = EmbedBuilder.prototype.toJSON;
const { emoji: getCustomEmoji } = require('./utils/customEmojis');

const emojiMapping = {
    '🪙': 'currency.bauble',
    '❌': 'ui.error',
    '✅': 'ui.success',
    '⚠️': 'ui.warning',
    '☕': 'item.coffee',
    '💎': 'currency.premium_gem',
    '💣': 'game.mines_bomb',
    '🦆': 'item.rubber_duck',
    '❤️': 'game.heart',
    '💰': 'game.moneybag'
};

EmbedBuilder.prototype.toJSON = function() {
    const json = originalToJSON.call(this);
    if (!json.color) {
        json.color = 0x7c6cf0; // brand purple
    }
    const avatarURL = global.client?.user?.displayAvatarURL({ extension: 'png', size: 128 }) || null;
    if (json.footer) {
        if (json.footer.text && !json.footer.text.includes('Nishanka')) {
            json.footer.text = `Nishanka • ${json.footer.text}`;
        }
        if (!json.footer.icon_url && avatarURL) {
            json.footer.icon_url = avatarURL;
        }
    } else {
        json.footer = {
            text: 'Nishanka • by Zeyuki'
        };
        if (avatarURL) {
            json.footer.icon_url = avatarURL;
        }
    }

    // Globally replace standard emojis with custom configured emojis in embeds (except in footer)
    const footer = json.footer;
    delete json.footer;

    let str = JSON.stringify(json);
    for (const [standardEmoji, key] of Object.entries(emojiMapping)) {
        const customEmoji = getCustomEmoji(key);
        if (customEmoji && customEmoji !== standardEmoji) {
            const regex = new RegExp(standardEmoji, 'g');
            str = str.replace(regex, customEmoji);
        }
    }
    const finalJson = JSON.parse(str);
    if (footer) {
        finalJson.footer = footer;
    }
    return finalJson;
};
const { Riffy, Player: RiffyPlayer, Node: RiffyNode } = require('riffy');
const { installRiffyPlaybackPatch, installRiffyNodePatch } = require('./utils/riffyPlaybackPatch');
installRiffyPlaybackPatch(RiffyPlayer);
installRiffyNodePatch(RiffyNode);
let Bloom;
(async () => {
    try {
        const musicardModule = await import('musicard');
        Bloom = musicardModule.Bloom;
        if (musicardModule.initializeFonts) {
            await musicardModule.initializeFonts();
        }
    } catch (e) {
        console.error("Failed to initialize musicard fonts", e);
    }
})();
const mongoose   = require('mongoose');

// ─── Create Client ────────────────────────────────────────────────────────────
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

global.client = client;

client.activeScrambleGames = new Map();
client.activeWordbombGames = new Map();
client.activeHangmanGames = new Map();
client.aiResponseIds = new Set();
client.activeGeoguesserGames = new Map();
client.activeGuesstheflagGames = new Map();
client.activeEmojidecodeGames = new Map();

function replaceEmojisRecursive(obj, parentKey = null) {
    if (!obj || typeof obj !== 'object') return obj;

    // Check if it's a plain object or array to avoid breaking classes (e.g. Permission bitfields containing BigInts)
    const proto = Object.getPrototypeOf(obj);
    const isPlainObject = proto === null || proto === Object.prototype;
    const isArray = Array.isArray(obj);

    if (!isPlainObject && !isArray) return obj;

    if (isArray) {
        return obj.map(item => replaceEmojisRecursive(item, parentKey));
    }

    const newObj = {};
    for (const [key, value] of Object.entries(obj)) {
        if (key === 'emoji' && value && typeof value === 'object' && value.name) {
            let resolvedEmoji = value;
            for (const [standardEmoji, emojiKey] of Object.entries(emojiMapping)) {
                if (value.name === standardEmoji) {
                    const customEmoji = getCustomEmoji(emojiKey);
                    if (customEmoji && customEmoji !== standardEmoji) {
                        const match = customEmoji.match(/<(a?):([a-zA-Z0-9_~]+):(\d+)>/);
                        if (match) {
                            resolvedEmoji = {
                                id: match[3],
                                name: match[2],
                                animated: match[1] === 'a'
                            };
                        }
                    }
                }
            }
            newObj[key] = resolvedEmoji;
        } else if (typeof value === 'string' && key !== 'label' && parentKey !== 'footer' && parentKey !== 'author' && key !== 'footer' && key !== 'author') {
            let valStr = value;
            for (const [standardEmoji, emojiKey] of Object.entries(emojiMapping)) {
                const customEmoji = getCustomEmoji(emojiKey);
                if (customEmoji && customEmoji !== standardEmoji) {
                    const regex = new RegExp(standardEmoji, 'g');
                    valStr = valStr.replace(regex, customEmoji);
                }
            }
            newObj[key] = valStr;
        } else {
            newObj[key] = replaceEmojisRecursive(value, key);
        }
    }
    return newObj;
}

// Globally patch REST requests to replace standard emojis in outgoing message payloads
const originalRequest = client.rest.request.bind(client.rest);
client.rest.request = function(options) {
    if (options && options.body) {
        try {
            options.body = replaceEmojisRecursive(options.body);
        } catch (e) {
            // Ignore parse errors
        }
    }
    return originalRequest(options);
};

// ─── Bot collections ─────────────────────────────────────────────────────────
client.commands      = new Collection();
client.cooldowns     = new Collection();
client.activePlayers = new Map();
client.afk           = new Map(); // userId → { reason, time, displayName }
client.spamTracker   = new Collection(); // userId-guildId → timestamps[]
client.spamViolations = new Collection(); // userId-guildId → count
client.autoModSettings = new Collection(); // guildId → settings
client.antispamSettings = new Collection(); // guildId → settings
client.repetitionTracker = new Collection(); // userId-guildId → { content, count, lastTimestamp }
client.censorCache = new Collection(); // guildId → settings

// ─── Load Commands ────────────────────────────────────────────────────────────
const commandsPath = path.join(__dirname, 'commands');
(function loadCommands(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            loadCommands(fullPath);
        } else if (entry.name.endsWith('.js') && !entry.name.endsWith('.example')) {
            try {
                const command = require(fullPath);
                if (command?.data?.name) {
                    const defaultAliasesMap = {
                        bauble: ['bal', 'balance', 'money', 'cash', 'coins'],
                        inventory: ['inv', 'bag', 'items'],
                        leaderboard: ['lb', 'top'],
                        globalleaderboard: ['glb', 'gtop'],
                        daily: ['d'],
                        weekly: ['week'],
                        coinflip: ['cf', 'flip'],
                        slots: ['slot'],
                        gamble: ['g', 'bet'],
                        mines: ['mine', 'm'],
                        buckshot: ['bs', 'shotgun'],
                        scavenge: ['scav', 'sc'],
                        work: ['job'],
                        rob: ['steal', 'mug'],
                        use: ['consume'],
                        profile: ['p', 'prof'],
                        'profile-edit': ['pedit', 'pe'],
                        'profile-reset': ['preset'],
                        family: ['fam'],
                        familytree: ['tree', 'ft'],
                        marry: ['proposal', 'propose'],
                        divorce: ['breakup'],
                        help: ['h', 'cmds', 'commands'],
                        ping: ['latency'],
                        setquoteschannel: ['sqc', 'quoteschannel'],
                        wordbomb: ['wb'],
                        scramble: ['scram'],
                        emojidecode: ['ed', 'emoji'],
                        guesstheflag: ['gtf', 'flag'],
                        deathbattle: ['db'],
                        meme: ['memes'],
                        rep: ['reputation', 'reps'],
                        rank: ['level', 'lvl'],
                        excuse: ['excuses'],
                        ban: ['b'],
                        unban: ['ub'],
                        timeout: ['mute', 'to'],
                        removetimeout: ['unmute', 'unto'],
                        purge: ['clear', 'clean'],
                        defaultpurge: ['setpurge', 'purgeconfig'],
                        warn: ['wn'],
                        warnings: ['warns'],
                        clearwarnings: ['clearwarns', 'cw'],
                        temprole: ['tr'],
                        play: ['pl'],
                        stop: ['leave', 'dc'],
                        pause: ['pausemusic'],
                        resume: ['resumemusic'],
                        queue: ['q'],
                        skip: ['next'],
                        remove: ['rm'],
                        clearmusic: ['clearq', 'cq']
                    };
                    const name = command.data.name;
                    if (defaultAliasesMap[name]) {
                        const existing = command.aliases || [];
                        command.aliases = [...new Set([...existing, ...defaultAliasesMap[name]])];
                    }
                    client.commands.set(name, command);
                } else {
                    console.warn(`[Commands] Skipping ${entry.name}: missing data.name`);
                }
            } catch (err) {
                console.error(`[Commands] Failed to load ${entry.name}:`, err.message);
            }
        }
    }
})(commandsPath);

console.log(`📦 Loaded ${client.commands.size} command(s)`);

// ─── Load Events ──────────────────────────────────────────────────────────────
const eventsPath = path.join(__dirname, 'events');
const eventFiles = fs.readdirSync(eventsPath).filter(f => f.endsWith('.js'));
for (const file of eventFiles) {
    const event = require(path.join(eventsPath, file));
    if (event.once) {
        client.once(event.name, (...args) => event.execute(...args, client));
    } else {
        client.on(event.name, (...args) => event.execute(...args, client));
    }
}

// ─── Lavalink / riffy ─────────────────────────────────────────────────────────
function getLavalinkNodes() {
    const configuredNodes = [{
        host: process.env.LAVALINK_HOST ?? 'lavalink.jirayu.net',
        port: Number(process.env.LAVALINK_PORT ?? 443),
        password: process.env.LAVALINK_PASSWORD ?? 'youshallnotpass',
        secure: process.env.LAVALINK_SECURE !== 'false',
    }];

    // Use every configured node unless backups are explicitly disabled. This
    // lets playback continue when only one of several public nodes is online.
    if (process.env.LAVALINK_ENABLE_BACKUPS !== 'false') {
        for (const suffix of ['_2', '_3']) {
            const host = process.env[`LAVALINK_HOST${suffix}`];
            const password = process.env[`LAVALINK_PASSWORD${suffix}`];
            if (!host || !password) continue;

            configuredNodes.push({
                host,
                port: Number(process.env[`LAVALINK_PORT${suffix}`] ?? 443),
                password,
                secure: process.env[`LAVALINK_SECURE${suffix}`] !== 'false',
            });
        }
    }

    const uniqueNodes = new Map();
    for (const node of configuredNodes) {
        const endpoint = `${node.secure ? 'https' : 'http'}://${node.host}:${node.port}`;
        if (!uniqueNodes.has(endpoint)) uniqueNodes.set(endpoint, node);
    }

    return [...uniqueNodes.values()].map((node, index) => ({
        name: `node-${index + 1}`,
        ...node,
    }));
}

const lavalinkNodes = getLavalinkNodes();

client.riffy = new Riffy(client, lavalinkNodes, {
    send: (payload) => {
        const guild = client.guilds.cache.get(payload.d?.guild_id);
        if (guild) guild.shard.send(payload);
    },
    defaultSearchPlatform: 'ytmsearch',
    restVersion: 'v4',
    // Riffy's default is three attempts, after which it permanently removes the
    // node. Keep retrying so a single-node setup recovers from temporary outages.
    reconnectTries: Number.MAX_SAFE_INTEGER,
    reconnectTimeout: 10_000,
    resumeTimeout: 60,
    migrateOnDisconnect: true,
    migrationStrategyFn: require('./utils/musicConnection').musicMigrationStrategy,
    bypassChecks: {
        nodeFetchInfo: true
    }
});

// Forward Discord voice gateway events to Riffy.
client.on('raw', (data) => {
    if (![GatewayDispatchEvents.VoiceStateUpdate, GatewayDispatchEvents.VoiceServerUpdate].includes(data.t)) return;
    client.riffy.updateVoiceState(data);
});

// Riffy events
client.riffy.on('nodeConnect',    (node)          => console.log(`🎵 Music node "${node.name}" connected`));
client.riffy.on('nodeDisconnect', (node, details) => {
    node.lastMusicFailure = Date.now();
    const code = details?.event ?? 'unknown';
    console.warn(`🎵 Music node "${node.name}" disconnected (code: ${code}); reconnecting...`);
});
client.riffy.on('nodeReconnect',  (node)          => console.log(`🎵 Reconnecting music node "${node.name}"...`));
const lastNodeErrors = new Map();
client.riffy.on('nodeError',      (node, err)     => {
    const lastError = lastNodeErrors.get(node.name);
    const now = Date.now();
    if (!lastError || lastError.message !== err.message || (now - lastError.time) > 5 * 60 * 1000) {
        lastNodeErrors.set(node.name, { message: err.message, time: now });
        console.error(`🎵 Music node "${node.name}" error:`, err.message);
    }
});
const forgetActivePlayer = (player) => {
    if (client.activePlayers.get(player.guildId) === player) {
        client.activePlayers.delete(player.guildId);
    }
};
client.riffy.on('playerDisconnect', forgetActivePlayer);
client.riffy.on('playerDestroy', forgetActivePlayer);

function queuePlaybackFallback(player, track) {
    if (track?.info?.isRadioGarden) return false;
    if (!track || track.nishankaFallbackAttempted || player.nishankaFallbackPending) return false;

    track.nishankaFallbackAttempted = true;
    player.nishankaFallbackPending = true;

    const failedSource = track.info?.sourceName;
    const fallbackSource = failedSource === 'soundcloud' ? 'ytmsearch' : 'scsearch';
    const fallbackQuery = [track.info?.title, track.info?.author].filter(Boolean).join(' ');

    // Riffy immediately advances the queue after an error. Put a lazy track in
    // the queue synchronously so that advance waits for the alternate source.
    player.queue.unshift({
        info: track.info,
        nishankaFallbackAttempted: true,
        async resolve() {
            try {
                const result = await client.riffy.resolve({
                    query: fallbackQuery,
                    source: fallbackSource,
                    requester: track.info?.requester,
                    node: player.node,
                });
                const fallbackTrack = result.tracks?.[0];
                if (!fallbackTrack) throw new Error(`No ${fallbackSource} result found`);

                fallbackTrack.nishankaFallbackAttempted = true;
                return fallbackTrack;
            } catch (error) {
                console.error(`🎵 Playback fallback failed in guild ${player.guildId}:`, error);
                client.channels.cache.get(player.textChannel)
                    ?.send('❌ This track could not be played by the music server. Please try another result.')
                    .catch(() => {});
                throw error;
            } finally {
                player.nishankaFallbackPending = false;
            }
        },
    });

    return true;
}

client.riffy.on('trackError', (player, track, payload) => {
    const exception = payload?.exception?.message || payload?.exception?.cause || 'Unknown playback error';
    console.error(`🎵 Track failed in guild ${player.guildId} on ${player.node?.name}: ${track?.info?.title || 'unknown'} - ${exception}`);

    if (!queuePlaybackFallback(player, track)) {
        client.channels.cache.get(player.textChannel)
            ?.send('❌ This track could not be played by the music server. Please try another result.')
            .catch(() => {});
    }
});
client.riffy.on('trackStuck', (player, track, payload) => {
    console.error(`🎵 Track stuck in guild ${player.guildId}: ${track?.info?.title || 'unknown'} (${payload?.thresholdMs || 0}ms)`);
});
client.riffy.on('playerMigrated', (player, oldNode, node) => {
    console.log(`Music recovered for ${player.guildId}: ${oldNode.name} -> ${node.name}`);
});
client.riffy.on('playerMigrationFailed', (player, error) => {
    console.error(`Music recovery failed for ${player.guildId}: ${error.message}`);
});
client.riffy.on('socketClosed', (player, payload) => {
    console.warn(`🎵 Voice socket closed in guild ${player.guildId} (code: ${payload?.code || 'unknown'})`);
});
function clearMusicPlayer(player) {
    if (!player) return;
    try {
        if (client.riffy?.players?.has(player.guildId)) {
            player.destroy();
        }
    } catch (err) {
        console.error(`Error destroying music player for guild ${player.guildId}:`, err);
    } finally {
        client.activePlayers.delete(player.guildId);
        const { guildTtsQueues } = require('./utils/ttsManager');
        guildTtsQueues.delete(player.guildId);
    }
}

function shouldDisconnectIdlePlayer(player) {
    return player && !player.playing && !player.paused && (player.queue?.size ?? player.queue?.length ?? 0) === 0;
}

client.riffy.on('trackStart', async (player, track) => {
    if (player.migrating) return;
    const isTTS = track?.info?.isTTS || (track?.info?.uri && track.info.uri.includes('translate.google.com/translate_tts'));
    if (isTTS) {
        return; // Don't announce TTS tracks
    }

    if (player.resumePosition && !track?.info?.stream) {
        const resumePos = player.resumePosition;
        player.resumePosition = null;
        setTimeout(() => {
            player.seek(resumePos);
        }, 800); // 800ms delay to let Lavalink start streaming the track first
    }
    if (track?.info?.stream) player.resumePosition = null;

    const channel = client.channels.cache.get(player.textChannel);
    if (!channel) return;
    if (track?.info?.isRadioGarden) {
        await channel.send({ embeds: [new EmbedBuilder().setColor('#00A86B')
            .setTitle('Live Radio').setDescription(`[${require('discord.js').escapeMarkdown(track.info.title)}](${track.info.uri})`)
            .addFields({ name: 'Location', value: track.info.author.slice(0, 1024), inline: true },
                { name: 'Broadcast', value: 'LIVE', inline: true })], allowedMentions: { parse: [] } }).catch(() => {});
        return;
    }
    
    try {
        if (typeof Bloom !== 'function') throw new Error('musicard Bloom renderer is not ready');

        const musicard = await Bloom({
            trackName: track.info.title,
            artistName: track.info.author || 'Unknown',
            albumArt: track.info.artworkUrl || track.info.thumbnail || 'https://i.imgur.com/Mt8W5pJ.png',
            progressBar: 10,
            volumeBar: 100,
        });

        const attachment = new AttachmentBuilder(musicard, { name: 'musicard.png' });

        const embed = new EmbedBuilder()
            .setColor('#FF7A00')
            .setTitle('🎶 Now Playing')
            .setDescription(`**[${track.info.title}](${track.info.uri})**`)
            .addFields(
                { name: '🧑‍🎤 Author', value: track.info.author || 'Unknown', inline: true },
                { name: '⏱ Duration', value: new Date(track.info.length).toISOString().substring(14, 19), inline: true },
                { name: '🙋‍♂️ Requested by', value: track.info.requester ? `<@${track.info.requester.id || track.info.requester}>` : 'Unknown', inline: true },
                { name: '\u200B', value: '**Now playing with vibes 🔥**', inline: false }
            );

        channel.send({ embeds: [embed], files: [attachment] }).catch(() => {});
    } catch (err) {
        console.error("Musicard generation failed:", err);
        channel.send(`▶️ Now playing: **${track.info.title}** — *${track.info.author}*`).catch(() => {});
    }
});
// Helper function to handle TTS lifecycle completion and resumption
async function handleTtsLifecycleEnd(player, track, options = {}) {
    const { startPlayback = false } = options;
    const isTTS = track?.info?.isTTS || (track?.info?.uri && track.info.uri.includes('translate.google.com/translate_tts'));
    if (!isTTS) return false;

    const { guildTtsQueues, processTtsQueue } = require('./utils/ttsManager');
    const guildQueue = guildTtsQueues.get(player.guildId);
    if (guildQueue) {
        guildQueue.playing = false;
    }

    // Process next TTS if any
    if (guildQueue && guildQueue.queue.length > 0) {
        if (startPlayback) {
            await processTtsQueue(client, player.guildId);
        } else {
            setTimeout(() => processTtsQueue(client, player.guildId).catch(err => {
                console.error("Error processing queued TTS after track end:", err);
            }), 250);
        }
        return true;
    }

    // Resume interrupted track
    if (player.interruptedTrack) {
        const interrupted = player.interruptedTrack;
        player.interruptedTrack = null;
        player.queue.unshift(interrupted.track);
        player.resumePosition = interrupted.position;
        if (startPlayback) {
            try {
                await player.play();
            } catch (err) {
                console.error("Error resuming track after TTS:", err);
            }
        }
        return true;
    }

    return true;
}

client.riffy.on('trackEnd',       async (player, track, payload)        => {
    const endReason = payload?.reason?.replace('_', '').toLowerCase();
    if (endReason === 'loadfailed' || endReason === 'cleanup') {
        queuePlaybackFallback(player, track);
    }

    // Check if the track that ended was a TTS track and handle it
    const wasTts = await handleTtsLifecycleEnd(player, track);
    if (wasTts) return;

    if ((player.queue?.size ?? player.queue?.length ?? 0) === 0) {
        setTimeout(async () => {
            if (shouldDisconnectIdlePlayer(player)) {
                const settings = await require('./models/guildSettingsSchema').findOne({ guildId: player.guildId }).lean();
                if (settings?.music?.twentyFourSeven) return; // Prevent bot from leaving

                clearMusicPlayer(player);
            }
        }, 30_000);
    }
});
client.riffy.on('queueEnd',       async (player)        => {
    // Check if queueEnd was triggered by the end of a TTS track
    const endedTrack = player.previous;
    const wasTts = await handleTtsLifecycleEnd(player, endedTrack, { startPlayback: true });
    if (wasTts) return; // Skip normal queue finish/disconnect if TTS handled resumption or next track

    const channel = client.channels.cache.get(player.textChannel);
    const settings = await require('./models/guildSettingsSchema').findOne({ guildId: player.guildId }).lean();
    const is24hr = settings?.music?.twentyFourSeven;

    if (!is24hr) {
        channel?.send('✅ Queue finished. Disconnecting in 30 seconds if no new tracks are added.').catch(() => {});
        setTimeout(() => {
            if (shouldDisconnectIdlePlayer(player)) {
                clearMusicPlayer(player);
            }
        }, 30_000);
    } else {
        channel?.send('✅ Queue finished. 24/7 Mode is active, staying in the voice channel.').catch(() => {});
    }
});

// ─── MongoDB ──────────────────────────────────────────────────────────────────
mongoose
    .connect(process.env.MONGO_URI)
    .then(() => {
        console.log('✅ Connected to MongoDB');
        const cron = require('node-cron');
        const { calculateEconomy, checkCatchUpEconomy } = require('./utils/economyEngine');
        
        // 1. Initial run: Check if we missed a day while the bot was offline
        setTimeout(() => checkCatchUpEconomy(client), 10000);
        
        // 2. Schedule the economy recalculation every day at exactly midnight (server time)
        cron.schedule('0 0 * * *', () => {
            console.log('[Cron] Running scheduled daily economy calculation...');
            calculateEconomy(client);
        });
    })
    .catch(err => {
        console.error('❌ MongoDB connection failed:', err.message);
        process.exit(1);
    });

// ─── Web Server ─────────────────────────────────────────────────────────────────
const express    = require("express");
const session    = require('express-session');
const { MongoStore } = require('connect-mongo');
const https      = require('https');
const app        = express();
const AutoMod       = require('./models/autoModSchema');
const Censor        = require('./models/censorSchema');
const GuildSettings = require('./models/guildSettingsSchema');

// ─── CORS for Vite Dashboard (Vercel & Local) ────────────────────────────────
app.use((req, res, next) => {
  const origin = req.headers.origin;
  // In production, you would add your actual Vercel URL here
  const allowed = [
    'http://localhost:5173', 
    'http://localhost:3000',
    process.env.FRONTEND_URL
  ].filter(Boolean);
  
  const isAllowed = !origin || 
                    allowed.includes(origin) || 
                    origin.endsWith('.zeyuki.app') || 
                    origin === 'https://zeyuki.app';

  if (isAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ─── Session Middleware ───────────────────────────────────────────────────────
const isProd = process.env.NODE_ENV === 'production';
app.use(session({
  secret: process.env.BOT_API_TOKEN || 'nishanka_session_secret',
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({
    mongoUrl: process.env.MONGO_URI,
    collectionName: 'sessions'
  }),
  cookie: { 
    secure: isProd,
    httpOnly: true, 
    maxAge: 7 * 24 * 60 * 60 * 1000,
    sameSite: isProd ? 'none' : 'lax'
  }
}));


// Global Ban check middleware
app.use(async (req, res, next) => {
  if (req.session && req.session.user) {
    try {
      const UserRestriction = require('./models/UserRestriction');
      const restriction = await UserRestriction.findOne({ userId: req.session.user.id });
      if (restriction && restriction.isBanned) {
        req.session.destroy(() => {});
        return res.status(403).json({ error: 'banned', message: restriction.banReason || 'You have been globally banned from using Nishanka.' });
      }
    } catch (e) {
      console.error('Ban check middleware error:', e);
    }
  }
  next();
});

// Maintenance Write block middleware
app.use(async (req, res, next) => {
  const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
  const isSystemRoute = req.path.startsWith('/auth') || req.path.startsWith('/api/system-config') || req.path.startsWith('/api/health');
  if (isWrite && !isSystemRoute) {
    try {
      const SystemConfig = require('./models/SystemConfig');
      const sysConfig = await SystemConfig.findOne();
      if (sysConfig && sysConfig.maintenanceMode) {
        const config = require('./config.json');
        const isDev = req.session && req.session.user && req.session.user.id === config.devId;
        if (!isDev) {
          return res.status(503).json({ error: 'maintenance', message: sysConfig.maintenanceMessage || 'The bot is currently undergoing maintenance. Please try again later.' });
        }
      }
    } catch (e) {
      console.error('Maintenance write block middleware error:', e);
    }
  }
  next();
});

app.get("/", (req, res) => {
  res.send("Nishanka Bot API is running");
});

app.post("/api/interactions", express.raw({ type: '*/*' }), async (req, res) => {
  const signature = req.headers['x-signature-ed25519'];
  const timestamp = req.headers['x-signature-timestamp'];

  if (!signature || !timestamp) {
    return res.status(401).send('Unauthorized: Missing signature headers');
  }

  const PUBLIC_KEY = process.env.DISCORD_PUBLIC_KEY || 'dfcca1f6d8250c20eb096387529143c257d3c905b2cf581c5c5a7b43b8b67b22';

  try {
    const rawBody = req.body;
    if (!rawBody || rawBody.length === 0) {
      return res.status(400).send('Bad Request: Empty body');
    }
    
    const crypto = require('crypto');
    const publicKeyObj = crypto.createPublicKey({
      key: Buffer.concat([
        Buffer.from('302a300506032b6570032100', 'hex'),
        Buffer.from(PUBLIC_KEY, 'hex')
      ]),
      format: 'der',
      type: 'spki'
    });

    const isValid = crypto.verify(
      null,
      Buffer.concat([Buffer.from(timestamp), rawBody]),
      publicKeyObj,
      Buffer.from(signature, 'hex')
    );

    if (!isValid) {
      return res.status(401).send('Unauthorized: Invalid request signature');
    }

    const body = JSON.parse(rawBody.toString('utf8'));

    // Discord PING verification
    if (body.type === 1) {
      return res.json({ type: 1 });
    }

    return res.status(204).end();
  } catch (err) {
    console.error('Error handling interaction in Express:', err);
    return res.status(400).send('Bad Request');
  }
});

app.get("/api/system-config", async (req, res) => {
  try {
    const SystemConfig = require('./models/SystemConfig');
    let sysConfig = await SystemConfig.findOne();
    if (!sysConfig) {
      sysConfig = new SystemConfig();
      await sysConfig.save();
    }
    res.json({
      maintenanceMode: !!sysConfig.maintenanceMode,
      maintenanceMessage: sysConfig.maintenanceMessage,
      maintenanceETA: sysConfig.maintenanceETA,
      announcement: sysConfig.announcement,
      announcementActive: !!sysConfig.announcementActive
    });
  } catch (e) {
    console.error('Error fetching system config:', e);
    res.status(500).json({ error: 'Failed to retrieve system settings.' });
  }
});

// Middleware to restrict access to developer only
const developerOnly = (req, res, next) => {
  if (!req.session.user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  const config = require('./config.json');
  if (req.session.user.id !== config.devId) {
    return res.status(403).json({ error: 'forbidden', message: 'This page is restricted to the bot developer only.' });
  }
  next();
};

// Developer Administration Panel Endpoints
app.get('/api/admin/logs', developerOnly, (req, res) => {
  try {
    const { getLogs } = require('./utils/logger');
    let logs = getLogs();

    const { limit, level, guildId, search, userId } = req.query;

    if (level) {
      logs = logs.filter(l => l.level === level.toUpperCase());
    }
    if (guildId) {
      logs = logs.filter(l => l.guildId === guildId);
    }
    if (userId) {
      logs = logs.filter(l => l.message.includes(userId));
    }
    if (search) {
      const q = search.toLowerCase();
      logs = logs.filter(l => l.message.toLowerCase().includes(q));
    }

    const maxLimit = parseInt(limit) || 200;
    res.json(logs.slice(-maxLimit));
  } catch (e) {
    console.error('Error fetching admin logs:', e);
    res.status(500).json({ error: 'Failed to retrieve logs.' });
  }
});

app.get('/api/admin/guilds', developerOnly, (req, res) => {
  try {
    const guilds = client.guilds.cache.map(g => {
      const owner = g.ownerId;
      return {
        id: g.id,
        name: g.name,
        memberCount: g.memberCount,
        icon: g.iconURL() || null,
        ownerId: owner
      };
    });
    res.json(guilds);
  } catch (e) {
    console.error('Error fetching admin guilds:', e);
    res.status(500).json({ error: 'Failed to retrieve servers.' });
  }
});

app.get('/api/admin/minigames', developerOnly, (req, res) => {
  try {
    const activeMines = [];
    if (client.activeMinesGames) {
      for (const [userId, game] of client.activeMinesGames.entries()) {
        if (game.setup) continue; // skip games still in setup phase
        const discordUser = client.users.cache.get(userId);
        activeMines.push({
          userId,
          username: discordUser ? discordUser.username : `User (${userId})`,
          stake: game.stake,
          minesCount: game.minesCount,
          revealedCount: game.revealedCount,
          grid: game.grid,         // Reveals bomb answers!
          revealed: game.revealed,
          timestamp: game.timestamp
        });
      }
    }

    const activeScramble = [];
    if (client.activeScrambleGames) {
      for (const [channelId, game] of client.activeScrambleGames.entries()) {
        activeScramble.push({
          channelId,
          guildName: game.guildName,
          channelName: game.channelName,
          round: game.round,
          totalRounds: game.totalRounds,
          word: game.word,
          scrambled: game.scrambled,
          allWords: game.allWords,
          timestamp: game.timestamp
        });
      }
    }

    const activeWordbomb = [];
    if (client.activeWordbombGames) {
      for (const [channelId, game] of client.activeWordbombGames.entries()) {
        activeWordbomb.push({
          channelId,
          guildName: game.guildName,
          channelName: game.channelName,
          round: game.round,
          prompt: game.prompt,
          activePlayer: game.activePlayer,
          lives: game.lives,
          timestamp: game.timestamp
        });
      }
    }

    const activeHangman = [];
    if (client.activeHangmanGames) {
      for (const [channelId, game] of client.activeHangmanGames.entries()) {
        activeHangman.push({
          channelId,
          guildName: game.guildName,
          channelName: game.channelName,
          word: game.word,
          guessed: game.guessed,
          mistakes: game.mistakes,
          allWords: game.allWords,
          timestamp: game.timestamp
        });
      }
    }

    const activeGeoguesser = [];
    if (client.activeGeoguesserGames) {
      for (const [channelId, game] of client.activeGeoguesserGames.entries()) {
        activeGeoguesser.push({
          channelId,
          guildName: game.guildName,
          channelName: game.channelName,
          round: game.round,
          totalRounds: game.totalRounds,
          capital: game.capital,
          country: game.country,
          image: game.image,
          hint: game.hint,
          timestamp: game.timestamp
        });
      }
    }

    const activeGuesstheflag = [];
    if (client.activeGuesstheflagGames) {
      for (const [channelId, game] of client.activeGuesstheflagGames.entries()) {
        activeGuesstheflag.push({
          channelId,
          guildName: game.guildName,
          channelName: game.channelName,
          round: game.round,
          totalRounds: game.totalRounds,
          country: game.country,
          flagUrl: game.flagUrl,
          allCountries: game.allCountries,
          timestamp: game.timestamp
        });
      }
    }

    const activeEmojidecode = [];
    if (client.activeEmojidecodeGames) {
      for (const [channelId, game] of client.activeEmojidecodeGames.entries()) {
        activeEmojidecode.push({
          channelId,
          guildName: game.guildName,
          channelName: game.channelName,
          emojis: game.emojis,
          category: game.category,
          answers: game.answers,
          timestamp: game.timestamp
        });
      }
    }

    const activeCoinflip = [];
    const activeSlots = [];
    const activeDuckrace = [];
    const activeBlackjack = [];

    if (client.activeCasinoGames) {
      for (const [key, game] of client.activeCasinoGames.entries()) {
        const discordUser = client.users.cache.get(game.userId);
        const enriched = {
          userId: game.userId,
          username: discordUser ? discordUser.username : game.username || `User (${game.userId})`,
          bet: game.bet,
          timestamp: game.timestamp,
          ...game
        };

        if (game.type === 'coinflip') activeCoinflip.push(enriched);
        else if (game.type === 'slots') activeSlots.push(enriched);
        else if (game.type === 'duckrace') activeDuckrace.push(enriched);
        else if (game.type === 'blackjack') activeBlackjack.push(enriched);
      }
    }

    res.json({
      activeMines,
      activeScramble,
      activeWordbomb,
      activeHangman,
      activeGeoguesser,
      activeGuesstheflag,
      activeEmojidecode,
      activeCoinflip,
      activeSlots,
      activeDuckrace,
      activeBlackjack
    });
  } catch (e) {
    console.error('Error fetching admin minigames:', e);
    res.status(500).json({ error: 'Failed to retrieve active minigames.' });
  }
});

// POST /api/admin/maintenance
app.post('/api/admin/maintenance', developerOnly, express.json(), async (req, res) => {
  try {
    const SystemConfig = require('./models/SystemConfig');
    const { maintenanceMode, maintenanceMessage, maintenanceETA } = req.body;
    
    let sysConfig = await SystemConfig.findOne();
    if (!sysConfig) {
      sysConfig = new SystemConfig();
    }
    
    sysConfig.maintenanceMode = !!maintenanceMode;
    if (maintenanceMessage !== undefined) sysConfig.maintenanceMessage = maintenanceMessage;
    if (maintenanceETA !== undefined) sysConfig.maintenanceETA = maintenanceETA;
    
    await sysConfig.save();
    res.json({ success: true, config: sysConfig });
  } catch (e) {
    console.error('Error updating maintenance status:', e);
    res.status(500).json({ error: 'Failed to update maintenance settings.' });
  }
});

// POST /api/admin/announcement
app.post('/api/admin/announcement', developerOnly, express.json(), async (req, res) => {
  try {
    const SystemConfig = require('./models/SystemConfig');
    const { announcement, announcementActive } = req.body;
    
    let sysConfig = await SystemConfig.findOne();
    if (!sysConfig) {
      sysConfig = new SystemConfig();
    }
    
    if (announcement !== undefined) sysConfig.announcement = announcement;
    sysConfig.announcementActive = !!announcementActive;
    sysConfig.announcementUpdatedAt = new Date();
    
    await sysConfig.save();
    res.json({ success: true, config: sysConfig });
  } catch (e) {
    console.error('Error updating announcement:', e);
    res.status(500).json({ error: 'Failed to update announcement.' });
  }
});

// POST /api/admin/ban
app.post('/api/admin/ban', developerOnly, express.json(), async (req, res) => {
  try {
    const UserRestriction = require('./models/UserRestriction');
    const { userId, isBanned, banReason } = req.body;
    
    if (!userId) {
      return res.status(400).json({ error: 'Missing userId' });
    }
    
    let restriction = await UserRestriction.findOne({ userId });
    if (!restriction) {
      restriction = new UserRestriction({ userId });
    }
    
    restriction.isBanned = !!isBanned;
    restriction.banReason = isBanned ? (banReason || 'Banned by developer') : null;
    restriction.bannedAt = isBanned ? new Date() : null;
    restriction.bannedBy = isBanned ? req.session.user.id : null;
    
    await restriction.save();
    res.json({ success: true, restriction });
  } catch (e) {
    console.error('Error updating ban status:', e);
    res.status(500).json({ error: 'Failed to update ban status.' });
  }
});

// GET /api/admin/restrictions
app.get('/api/admin/restrictions', developerOnly, async (req, res) => {
  try {
    const UserRestriction = require('./models/UserRestriction');
    const restrictions = await UserRestriction.find({ isBanned: true }).lean();
    res.json(restrictions);
  } catch (e) {
    console.error('Error fetching restrictions:', e);
    res.status(500).json({ error: 'Failed to retrieve restricted users.' });
  }
});

// POST /api/admin/bot-status — update the bot's Discord presence live
app.post('/api/admin/bot-status', developerOnly, express.json(), async (req, res) => {
  try {
    const { ActivityType } = require('discord.js');
    const { activityText, activityType, status, customState } = req.body;

    const typeMap = {
      Playing:   ActivityType.Playing,
      Watching:  ActivityType.Watching,
      Listening: ActivityType.Listening,
      Competing: ActivityType.Competing,
      Streaming: ActivityType.Streaming,
      Custom:    ActivityType.Custom,
    };

    const resolvedType = typeMap[activityType] ?? ActivityType.Playing;

    const activities = [];
    if (activityText && activityText.trim()) {
      const activityObj = { name: activityText.trim(), type: resolvedType };
      if (resolvedType === ActivityType.Custom && customState && customState.trim()) {
        activityObj.state = customState.trim();
      }
      activities.push(activityObj);
    }

    const validStatuses = ['online', 'idle', 'dnd', 'invisible'];
    const resolvedStatus = validStatuses.includes(status) ? status : 'online';

    client.user.setPresence({ activities, status: resolvedStatus });

    res.json({ success: true, applied: { activityText, activityType, status: resolvedStatus } });
  } catch (e) {
    console.error('Error updating bot status:', e);
    res.status(500).json({ error: 'Failed to update bot status.' });
  }
});

// GET /api/admin/bot-status — read the bot's current presence
app.get('/api/admin/bot-status', developerOnly, async (req, res) => {
  try {
    const { ActivityType } = require('discord.js');
    const presence = client.user.presence;
    const activity = presence?.activities?.[0] || null;

    const typeNameMap = {
      [ActivityType.Playing]:   'Playing',
      [ActivityType.Watching]:  'Watching',
      [ActivityType.Listening]: 'Listening',
      [ActivityType.Competing]: 'Competing',
      [ActivityType.Streaming]: 'Streaming',
      [ActivityType.Custom]:    'Custom',
    };

    res.json({
      status: presence?.status || 'online',
      activityText: activity?.name || '',
      activityType: typeNameMap[activity?.type] || 'Playing',
      customState: activity?.state || '',
    });
  } catch (e) {
    console.error('Error reading bot status:', e);
    res.status(500).json({ error: 'Failed to read bot status.' });
  }
});

app.get("/api/health", (req, res) => {
  const uptimeSeconds = Math.floor(process.uptime());
  const hours = Math.floor(uptimeSeconds / 3600);
  const minutes = Math.floor((uptimeSeconds % 3600) / 60);
  
  const musicServers = client.riffy ? Array.from(client.riffy.nodeMap.values()).map((n, idx) => ({
    name: n.name || `Music Server ${idx + 1}`,
    connected: !!n.connected
  })) : [];

  res.json({
    status: 'online',
    discord_ready: client.isReady(),
    uptime: `${hours}h ${minutes}m`,
    guilds: client.guilds.cache.size,
    commands: client.commands.size,
    musicServers
  });
});

// Internal API to refresh bot caches when dashboard updates settings
app.post("/api/internal/refresh-cache", express.json(), async (req, res) => {
  const token = req.headers['authorization'];
  if (token !== `Bearer ${process.env.BOT_API_TOKEN}`) {
    return res.status(401).send("Unauthorized");
  }

  const { guildId, module } = req.body;
  if (!guildId) return res.status(400).send("Missing guildId");

  try {
    if (module === 'automod') {
      const settings = await AutoMod.findOne({ guildId });
      if (settings) {
        client.autoModSettings.set(guildId, settings.toObject());
        console.log(`[Cache] Refreshed AutoMod settings for ${guildId}`);
      }
    }
    // Add other modules here as needed
    
    res.send({ success: true });
  } catch (err) {
    console.error(`[Cache] Refresh failed for ${guildId}:`, err);
    res.status(500).send({ error: err.message });
  }
});

// Internal API to get list of guilds the bot is in
app.get("/api/internal/guilds", (req, res) => {
  const token = req.headers['authorization'];
  if (token !== `Bearer ${process.env.BOT_API_TOKEN}`) {
    return res.status(401).send("Unauthorized");
  }
  const guildIds = client.guilds.cache.map(g => g.id);
  res.send(guildIds);
});

// ─── Discord OAuth2 Auth Routes ───────────────────────────────────────────────
// ─── Discord OAuth2 Auth Routes ───────────────────────────────────────────────
const DISCORD_CLIENT_ID     = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const REDIRECT_URI          = process.env.DISCORD_REDIRECT_URI || 'http://localhost:4000/auth/callback';
const FRONTEND_URL          = process.env.FRONTEND_URL || 'http://localhost:5173';

app.get('/invite', (req, res) => {
  res.redirect(`https://discord.com/api/oauth2/authorize?client_id=${DISCORD_CLIENT_ID || '1357752347643609198'}&permissions=8&scope=bot%20applications.commands`);
});

// Step 1: Redirect user to Discord OAuth
app.get('/auth/discord', (req, res) => {
  const params = new URLSearchParams({
    client_id:     DISCORD_CLIENT_ID,
    redirect_uri:  REDIRECT_URI,
    response_type: 'code',
    scope:         'identify guilds',
  });
  res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
});

// Step 2: Exchange code for token, store in session
app.get('/auth/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) return res.redirect(`${FRONTEND_URL}/error?error=no_code`);

  try {
    // Exchange code for access token
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id:     DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type:    'authorization_code',
        code,
        redirect_uri:  REDIRECT_URI,
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      console.error('[Auth] Discord Error Response:', tokenData);
      throw new Error('No access token received');
    }

    // Fetch Discord user info
    const userRes = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const user = await userRes.json();

    // Store in session
    req.session.user        = { id: user.id, username: user.username, global_name: user.global_name, avatar: user.avatar };
    req.session.accessToken = tokenData.access_token;

    res.redirect(`${FRONTEND_URL}/dashboard`);
  } catch (err) {
    console.error('[Auth] OAuth callback error:', err.message);
    res.redirect(`${FRONTEND_URL}/error?error=auth_failed`);
  }
});

// Get current session user
app.get('/api/me', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const u = req.session.user;
  const config = require('./config.json');
  res.json({
    id:       u.id,
    username: u.username,
    name:     u.global_name || u.username,
    avatar:   u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png` : null,
    isDeveloper: u.id === config.devId
  });
});

// Item Leaderboard (Public)
app.get('/api/public/items/:itemId/leaderboard', async (req, res) => {
  try {
    const { itemId } = req.params;
    const Bauble = require('./models/baubleSchema');
    
    // Find all users who have this item in their inventory, sorted by quantity
    const owners = await Bauble.aggregate([
      { $unwind: "$inventory" },
      { $match: { "inventory.itemId": itemId, "inventory.quantity": { $gt: 0 } } },
      { $sort: { "inventory.quantity": -1 } },
      { $limit: 10 },
      { $project: { _id: 0, userId: 1, quantity: "$inventory.quantity" } }
    ]);
    
    const enriched = await Promise.all(owners.map(async (entry, index) => {
      let username = 'Unknown User';
      let displayName = entry.userId;
      let avatarUrl = '';
      try {
        const user = await client.users.fetch(entry.userId);
        username = user.username;
        displayName = user.displayName || user.globalName || user.username;
        avatarUrl = user.displayAvatarURL({ dynamic: true, size: 128 });
      } catch (e) {
        // ignore
      }
      return {
        rank: index + 1,
        userId: entry.userId,
        username,
        displayName,
        avatarUrl,
        quantity: entry.quantity
      };
    }));

    res.json(enriched);
  } catch (err) {
    console.error('[API] Error fetching item leaderboard:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Achievements List with global counts (Public)
app.get('/api/public/achievements', async (req, res) => {
  try {
    const { ACHIEVEMENTS } = require('./utils/achievements');
    const Achievement = require('./models/achievementSchema');
    
    // Group achievements to count global unlocks
    const counts = await Achievement.aggregate([
      { $group: { _id: "$achievementId", count: { $sum: 1 } } }
    ]);
    
    const countMap = {};
    counts.forEach(c => {
      countMap[c._id] = c.count;
    });

    const enriched = ACHIEVEMENTS.map(ach => ({
      ...ach,
      collectedCount: countMap[ach.id] || 0
    }));

    res.json(enriched);
  } catch (err) {
    console.error('[API] Error fetching achievements list:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Achievement Leaderboard (Public)
app.get('/api/public/achievements/:achievementId/leaderboard', async (req, res) => {
  try {
    const { achievementId } = req.params;
    const Achievement = require('./models/achievementSchema');
    
    // Find unlocks for this achievement, sort by unlockedAt ascending (earliest first)
    const unlocks = await Achievement.find({ achievementId })
      .sort({ unlockedAt: 1 })
      .limit(10)
      .exec();
      
    const enriched = await Promise.all(unlocks.map(async (entry, index) => {
      let username = 'Unknown User';
      let displayName = entry.userId;
      let avatarUrl = '';
      try {
        const user = await client.users.fetch(entry.userId);
        username = user.username;
        displayName = user.displayName || user.globalName || user.username;
        avatarUrl = user.displayAvatarURL({ dynamic: true, size: 128 });
      } catch (e) {
        // ignore
      }
      return {
        rank: index + 1,
        userId: entry.userId,
        username,
        displayName,
        avatarUrl,
        unlockedAt: entry.unlockedAt
      };
    }));
    
    res.json(enriched);
  } catch (err) {
    console.error('[API] Error fetching achievement leaderboard:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Items stats (Public)
app.get('/api/public/items/stats', async (req, res) => {
  try {
    const Bauble = require('./models/baubleSchema');
    const stats = await Bauble.aggregate([
      { $unwind: "$inventory" },
      { $group: {
          _id: "$inventory.itemId",
          totalCollected: { $sum: "$inventory.quantity" },
          uniqueOwners: { $sum: 1 }
        }
      }
    ]);
    res.json(stats);
  } catch (err) {
    console.error('[API] Error fetching items stats:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Premium Status API
app.get('/api/premium/status', async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { isUserPremium, getUserPremiumTier } = require('./utils/premiumPromo');
    const userIsPremium = isUserPremium(req.session.user.id);
    const tier = getUserPremiumTier(req.session.user.id);

    if (userIsPremium) {
      try {
        const { checkAndAwardAchievement } = require('./utils/achievements');
        const newlyUnlocked = await checkAndAwardAchievement(client, req.session.user.id, 'premium_supporter');
        if (newlyUnlocked) {
          const Bauble = require('./models/baubleSchema');
          const baubleData = await Bauble.findOneAndUpdate(
            { userId: req.session.user.id },
            { $inc: { baubles: 5000 } },
            { upsert: true, new: true }
          );
          const { addItemToInventory } = require('./utils/items');
          addItemToInventory(baubleData, 'mystery_box', 3);
          addItemToInventory(baubleData, 'clover', 2);
          addItemToInventory(baubleData, 'rubber_duck', 1);
          await baubleData.save();
        }
      } catch (achErr) {
        console.error('Failed to award premium supporter achievement:', achErr);
      }
    }
    
    let premiumGuilds = [];
    let maxPremiumGuilds = 0;
    let planActivatedAt = null;
    let planExpiresAt = null;
    let lifetimeBaublesClaimed = 0;

    if (userIsPremium) {
      const config = require('./config.json');
      if (req.session.user.id === config.devId) {
        maxPremiumGuilds = 100;
      } else {
        const PREMIUM_SLOTS_BY_TIER = { lite: 1, pro: 3, network: 10, lifetime: 1, free: 0 };
        maxPremiumGuilds = PREMIUM_SLOTS_BY_TIER[tier] || 0;
      }

      try {
        const PremiumUser = require('./models/premiumUserSchema');
        const premUser = await PremiumUser.findOne({ userId: req.session.user.id }).lean();
        if (premUser) {
          planActivatedAt = premUser.activatedAt || null;
          planExpiresAt = premUser.expiresAt || null;
          lifetimeBaublesClaimed = premUser.lifetimeBaublesClaimed || 0;
          premiumGuilds = premUser.premiumGuilds || [];
        }
      } catch (e) {}
    }

    let userGuilds = req.session.guilds;
    if (!userGuilds) {
      const discordRes = await fetch('https://discord.com/api/users/@me/guilds', {
        headers: { Authorization: `Bearer ${req.session.accessToken}` },
      });
      if (discordRes.ok) {
        userGuilds = await discordRes.json();
        req.session.guilds = userGuilds;
        req.session.save();
      } else {
        userGuilds = [];
      }
    }
    
    const premiumGuildsList = (process.env.PREMIUM_GUILDS || "").split(",").map(id => id.trim());
    
    const enrichedGuilds = await Promise.all(userGuilds.map(async (g) => {
      const isOwner = g.owner === true;
      const hasAdmin = (BigInt(g.permissions) & 0x20n) === 0x20n;
      
      // A guild is premium if it's in the whitelisted guilds list OR if the owner is premium and selected it
      let isPrem = premiumGuildsList.includes(g.id);
      if (!isPrem && isOwner && userIsPremium) {
        const config = require('./config.json');
        if (req.session.user.id === config.devId) {
          isPrem = true;
        } else {
          isPrem = premiumGuilds.includes(g.id);
        }
      }
      
      // Fallback: check database flag
      if (!isPrem) {
        const GuildSettings = require('./models/guildSettingsSchema');
        const guildConfig = await GuildSettings.findOne({ guildId: g.id }).lean();
        if (guildConfig && guildConfig.isPremium) isPrem = true;
      }

      return {
        id: g.id,
        name: g.name,
        icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128` : null,
        isPremium: isPrem,
        hasAdmin,
        isOwner,
        botInGuild: client.guilds.cache.has(g.id)
      };
    }));

    const { getUserAPU, TIER_APU_LIMITS } = require('./utils/aiManager');
    const apuBalance = await getUserAPU(req.session.user.id);
    const maxApu = TIER_APU_LIMITS[tier] || TIER_APU_LIMITS.free;

    const DAILY_BAUBLES_BY_TIER = { lite: 1000, pro: 2500, network: 5000, lifetime: 0, free: 0 };

    res.json({
      userIsPremium,
      apuBalance,
      apuMax: maxApu,
      apuTier: tier,
      planActivatedAt,
      planExpiresAt,
      planDailyBaubles: DAILY_BAUBLES_BY_TIER[tier] || 0,
      lifetimeBaublesClaimed,
      guilds: enrichedGuilds,
      premiumGuilds,
      maxPremiumGuilds
    });
  } catch (err) {
    console.error('Failed to fetch premium status:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/premium/select-guilds', express.json(), async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  
  const { guildIds } = req.body;
  if (!Array.isArray(guildIds)) {
    return res.status(400).json({ error: 'guildIds must be an array' });
  }

  try {
    const { isUserPremium, getUserPremiumTier } = require('./utils/premiumPromo');
    const userIsPremium = isUserPremium(req.session.user.id);
    if (!userIsPremium) {
      return res.status(403).json({ error: 'You do not have active premium status' });
    }

    const tier = getUserPremiumTier(req.session.user.id);
    const config = require('./config.json');
    let maxPremiumGuilds = 0;
    if (req.session.user.id === config.devId) {
      maxPremiumGuilds = 100;
    } else {
      const PREMIUM_SLOTS_BY_TIER = { lite: 1, pro: 3, network: 10, lifetime: 1, free: 0 };
      maxPremiumGuilds = PREMIUM_SLOTS_BY_TIER[tier] || 0;
    }

    if (guildIds.length > maxPremiumGuilds) {
      return res.status(400).json({ error: `You can only select up to ${maxPremiumGuilds} premium servers` });
    }

    // Verify they actually own or have admin permission in the selected guilds to prevent exploit
    let userGuilds = req.session.guilds;
    if (!userGuilds) {
      const discordRes = await fetch('https://discord.com/api/users/@me/guilds', {
        headers: { Authorization: `Bearer ${req.session.accessToken}` },
      });
      if (discordRes.ok) {
        userGuilds = await discordRes.json();
        req.session.guilds = userGuilds;
        req.session.save();
      } else {
        userGuilds = [];
      }
    }

    const allowedGuildIds = userGuilds
      .filter(g => g.owner === true || (BigInt(g.permissions) & 0x20n) === 0x20n)
      .map(g => g.id);

    const invalidGuilds = guildIds.filter(id => !allowedGuildIds.includes(id));
    if (invalidGuilds.length > 0) {
      return res.status(400).json({ error: 'You can only select premium status for servers you own or manage (Admin).' });
    }

    const PremiumUser = require('./models/premiumUserSchema');
    await PremiumUser.findOneAndUpdate(
      { userId: req.session.user.id },
      { 
        $set: { 
          premiumGuilds: guildIds
        } 
      },
      { upsert: true, new: true }
    );

    res.json({ success: true, premiumGuilds: guildIds });
  } catch (err) {
    console.error('Failed to update premium guilds:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/premium/create-order', express.json(), async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  
  const { tier, currency, gateway = 'razorpay' } = req.body;
  if (!tier || !currency) {
    return res.status(400).json({ error: 'Tier and currency are required' });
  }

  // Tier pricing rules matching dashboard-v2 UI
  const PRICES = {
    USD: { lite: 1.99, pro: 3.99, network: 8.99, lifetime: 99.99 },
    INR: { lite: 99, pro: 199, network: 499, lifetime: 4999 },
    EUR: { lite: 1.89, pro: 3.69, network: 8.49, lifetime: 89.99 }
  };

  const selectedCurrency = PRICES[currency] ? currency : 'USD';
  const tierPrice = PRICES[selectedCurrency][tier.toLowerCase()];
  if (!tierPrice) {
    return res.status(400).json({ error: 'Invalid tier specified' });
  }

  if (gateway === 'paypal') {
    try {
      const { createPayPalOrder } = require('./utils/paypal');
      const orderData = await createPayPalOrder(tierPrice, selectedCurrency);
      return res.json({
        orderId: orderData.id,
        amount: tierPrice,
        currency: selectedCurrency
      });
    } catch (err) {
      console.error('Failed to create PayPal order:', err);
      return res.status(500).json({ error: err.message || 'Internal server error during PayPal order creation.' });
    }
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const isSecretConfigured = keySecret && keySecret !== 'your_razorpay_key_secret_here';

  if (!keyId) {
    return res.status(500).json({ error: 'Razorpay billing credentials (RAZORPAY_KEY_ID) not configured on server.' });
  }

  const amountInPaise = Math.round(tierPrice * 100);

  // If secret key is not configured, fall back to direct checkout parameters
  if (!isSecretConfigured) {
    console.log(`[Razorpay] Key Secret is not configured. Returning direct checkout parameters.`);
    return res.json({
      orderId: null,
      amount: amountInPaise,
      currency: selectedCurrency,
      keyId: keyId
    });
  }

  try {
    const orderResponse = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64')
      },
      body: JSON.stringify({
        amount: amountInPaise,
        currency: selectedCurrency,
        receipt: `receipt_${req.session.user.id}_${Date.now()}`
      })
    });

    if (!orderResponse.ok) {
      const errText = await orderResponse.text();
      console.error('[Razorpay Order Error] Raw response:', errText);
      return res.status(500).json({ error: 'Failed to create order with Razorpay.' });
    }

    const orderData = await orderResponse.json();
    res.json({
      orderId: orderData.id,
      amount: orderData.amount,
      currency: orderData.currency,
      keyId: keyId
    });
  } catch (err) {
    console.error('Failed to create Razorpay order:', err);
    res.status(500).json({ error: 'Internal server error during order creation.' });
  }
});

app.post('/api/premium/verify-payment', express.json(), async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });

  const { gateway = 'razorpay', tier } = req.body;
  if (!tier) {
    return res.status(400).json({ error: 'Missing tier for verification' });
  }

  let orderId = '';
  let paymentId = '';

  if (gateway === 'paypal') {
    const { paypal_order_id } = req.body;
    if (!paypal_order_id) {
      return res.status(400).json({ error: 'Missing PayPal order ID' });
    }
    try {
      const { capturePayPalOrder } = require('./utils/paypal');
      const captureData = await capturePayPalOrder(paypal_order_id);
      if (captureData.status !== 'COMPLETED') {
        return res.status(400).json({ error: `PayPal payment is not completed. Status: ${captureData.status}` });
      }
      orderId = paypal_order_id;
      paymentId = captureData.purchase_units[0].payments.captures[0].id;
    } catch (err) {
      console.error('Failed to capture PayPal payment:', err);
      return res.status(500).json({ error: err.message || 'PayPal payment capture failed.' });
    }
  } else {
    // Razorpay verification
    const { razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;
    if (!razorpay_payment_id) {
      return res.status(400).json({ error: 'Missing payment details for verification' });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    const isSecretConfigured = keySecret && keySecret !== 'your_razorpay_key_secret_here';

    if (isSecretConfigured && razorpay_order_id && razorpay_signature) {
      const crypto = require('crypto');
      const generated_signature = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      if (generated_signature !== razorpay_signature) {
        return res.status(400).json({ error: 'Invalid payment signature. Verification failed.' });
      }
    }
    orderId = razorpay_order_id || '';
    paymentId = razorpay_payment_id;
  }

  try {
    // Purchase is verified! Save to MongoDB
    const PremiumUser = require('./models/premiumUserSchema');
    const expiresAt = tier.toLowerCase() === 'lifetime'
      ? null
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 Days expiry

    await PremiumUser.findOneAndUpdate(
      { userId: req.session.user.id },
      {
        tier: tier.toLowerCase(),
        expiresAt: expiresAt,
        activatedAt: new Date(),
        orderId: orderId,
        paymentId: paymentId
      },
      { upsert: true, new: true }
    );

    // Update in-memory cache immediately
    const { dbPremiumUsersCache } = require('./utils/premiumPromo');
    dbPremiumUsersCache.set(req.session.user.id, { tier: tier.toLowerCase(), expiresAt });

    // Send DM to user notifying their premium activated
    try {
      const discordUser = await client.users.fetch(req.session.user.id).catch(() => null);
      if (discordUser) {
        await discordUser.send({
          content: `✨ **nishanka premium activated!**\n\noh my god... you actually supported me? thank you so, so much for keeping this bot alive! it genuinely means the world to both me and yuki :')) 💜\n\nyour **${tier.toUpperCase()}** status is now active! head over to the dashboard to activate it for your server: https://nishanka.zeyuki.app/premium`
        }).catch(dmErr => console.warn(`Failed to send premium-activation DM to user ${req.session.user.id}:`, dmErr));
      }
    } catch (dmErr) {
      console.error('Error sending DM on premium purchase:', dmErr);
    }

    // Grant premium achievements and starter rewards if first time
    try {
      const { checkAndAwardAchievement } = require('./utils/achievements');
      const newlyUnlocked = await checkAndAwardAchievement(client, req.session.user.id, 'premium_supporter');
      if (newlyUnlocked) {
        const Bauble = require('./models/baubleSchema');
        const baubleData = await Bauble.findOneAndUpdate(
          { userId: req.session.user.id },
          { $inc: { baubles: 5000 } },
          { upsert: true, new: true }
        );
        const { addItemToInventory } = require('./utils/items');
        addItemToInventory(baubleData, 'mystery_box', 3);
        addItemToInventory(baubleData, 'clover', 2);
        addItemToInventory(baubleData, 'rubber_duck', 1);
        await baubleData.save();
      }
    } catch (achErr) {
      console.error('Failed to process post-payment rewards:', achErr);
    }

    try {
      const { sendPaymentAlert } = require('./utils/webhookDispatcher');
      sendPaymentAlert({
        client,
        userId: req.session.user.id,
        gateway,
        paymentId,
        orderId,
        tier,
        isSupport: false
      }).catch(err => console.error('[Webhook Alert Error]', err));
    } catch (hookErr) {
      console.error('Failed to trigger webhook payment alert:', hookErr);
    }

    res.json({ success: true, tier: tier.toLowerCase() });
  } catch (err) {
    console.error('Failed to verify Razorpay payment:', err);
    res.status(500).json({ error: 'Internal server error during verification.' });
  }
});


// Logout
app.post('/auth/logout', (req, res) => {
  req.session.destroy();
  res.json({ ok: true });
});

// Get admin guilds for the logged-in user
app.get('/api/guilds', async (req, res) => {
  if (!req.session.accessToken) return res.status(401).json({ error: 'Not authenticated' });

  try {
    let allGuilds = req.session.guilds;
    if (!allGuilds) {
      let discordRes;
      let attempts = 0;
      let lastErrorText = '';
      while (attempts < 3) {
        try {
          discordRes = await fetch('https://discord.com/api/users/@me/guilds', {
            headers: { Authorization: `Bearer ${req.session.accessToken}` },
          });
          if (discordRes.ok) break;
          lastErrorText = `${discordRes.statusText} (${discordRes.status})`;
        } catch (e) {
          lastErrorText = e.message;
        }
        attempts++;
        if (attempts < 3) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
      if (!discordRes || !discordRes.ok) {
        throw new Error(`Discord API error: ${lastErrorText || 'Failed to fetch guilds from Discord'}`);
      }
      allGuilds = await discordRes.json();
      req.session.guilds = allGuilds;
      req.session.save();
    }

    const adminGuilds = allGuilds.filter(g => (BigInt(g.permissions) & 0x20n) === 0x20n);
    const botGuildIds = client.guilds.cache.map(g => g.id);

    const enriched = adminGuilds.map(g => ({
      id:     g.id,
      name:   g.name,
      icon:   g.icon,
      hasBot: botGuildIds.includes(g.id),
    }));

    res.json(enriched);
  } catch (err) {
    console.error('[Auth] Guild fetch error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Guild Settings API ─────────────────────────────────────────────────────────

// Authenticate helper for guild endpoints
const checkGuildAccess = async (req, guildId) => {
  if (!client.guilds.cache.has(guildId)) return false;
  if (req.session.user && req.session.user.id === config.devId) return true;
  if (!req.session.accessToken) return false;

  try {
    let allGuilds = req.session.guilds;
    
    // If we don't have the guilds cached in the session, fetch them
    if (!allGuilds) {
      let discordRes;
      let attempts = 0;
      while (attempts < 3) {
        try {
          discordRes = await fetch('https://discord.com/api/users/@me/guilds', {
            headers: { Authorization: `Bearer ${req.session.accessToken}` },
          });
          if (discordRes.ok) break;
        } catch (e) {}
        attempts++;
        if (attempts < 3) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
      if (!discordRes || !discordRes.ok) return false;
      allGuilds = await discordRes.json();
      req.session.guilds = allGuilds; // Cache for the session duration
      req.session.save(); // Ensure it saves immediately
    }

    const target = allGuilds.find(g => g.id === guildId);
    if (!target) return false;
    return (BigInt(target.permissions) & 0x20n) === 0x20n; // Check administrator logic or manage server
  } catch (err) {
    return false;
  }
};

const isPremium = async (guildId) => {
  // 1. Check if guild ID is directly whitelisted in env
  const premiumGuilds = (process.env.PREMIUM_GUILDS || "").split(",").map(id => id.trim());
  if (premiumGuilds.includes(guildId)) return true;

  // 2. Check if guild owner is whitelisted in env
  const premiumUsers = (process.env.PREMIUM_USERS || "").split(",").map(id => id.trim());
  try {
    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (guild && premiumUsers.includes(guild.ownerId)) return true;
  } catch (e) {}

  // 3. Or check database premium status
  const GuildSettings = require('./models/guildSettingsSchema');
  const guildConfig = await GuildSettings.findOne({ guildId }).lean();
  if (guildConfig && guildConfig.isPremium) return true;

  return false;
};

const checkPermission = async (req, guildId, tab) => {
  if (req.session.user && req.session.user.id === config.devId) return true;
  if (!req.session.user) return false;
  
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return false;

  const isOwner = guild.ownerId === req.session.user.id;
  if (isOwner) return true;

  let isAdmin = false;
  let userRoles = [];
  try {
    const member = await guild.members.fetch(req.session.user.id);
    isAdmin = member.permissions.has('Administrator');
    userRoles = member.roles.cache.map(r => r.id);
  } catch (err) {
    console.error(`[Dashboard] Failed to fetch member permissions for ${req.session.user.id} in ${guildId}:`, err.message);
    return false;
  }

  if (isAdmin) return true;

  const guildConfig = await GuildSettings.findOne({ guildId }).lean();
  const dbPerms = guildConfig?.dashboardPermissions || {};
  const allowedRoles = dbPerms[tab] || [];
  if (allowedRoles.length === 0) return true; // Default fallback
  return allowedRoles.some(r => userRoles.includes(r));
};

app.get('/api/guilds/:guildId/discord-data', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: 'Bot is not in this guild' });

  try {
    const channels = guild.channels.cache.map(c => ({ id: c.id, name: c.name, type: c.type }));
    const roles = guild.roles.cache.map(r => ({ id: r.id, name: r.name, color: r.hexColor }));
    
    const bot = {
      username: client.user.username,
      nickname: guild.members.me.nickname || client.user.username,
      avatarURL: client.user.displayAvatarURL({ extension: 'png', size: 128 })
    };

    res.json({ channels, roles, bot });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/guilds/:guildId', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const [autoMod, censor, guildConfig] = await Promise.all([
      AutoMod.findOne({ guildId }).lean(),
      Censor.findOne({ guildId }).lean(),
      GuildSettings.findOne({ guildId }).lean()
    ]);

    const guild = client.guilds.cache.get(guildId);
    let isOwner = false;
    let isAdmin = false;
    let userRoles = [];
    let guildName = 'Unknown Server';
    let guildIcon = null;

    if (guild) {
      isOwner = guild.ownerId === req.session.user.id;
      guildName = guild.name;
      guildIcon = guild.iconURL({ extension: 'png', size: 128 });
      try {
        const member = await guild.members.fetch(req.session.user.id);
        isAdmin = member.permissions.has('Administrator') || isOwner;
        userRoles = member.roles.cache.map(r => r.id);
      } catch (err) {
        console.error(`[Dashboard] Failed to fetch member info for ${req.session.user.id}:`, err.message);
      }
    }

    if (req.session.guilds) {
      const sessionGuild = req.session.guilds.find(g => g.id === guildId);
      if (sessionGuild) {
        if (!guild) {
          isOwner = sessionGuild.owner === true;
          isAdmin = (BigInt(sessionGuild.permissions) & 8n) === 8n || isOwner;
        }
        if (guildName === 'Unknown Server') {
          guildName = sessionGuild.name;
          if (sessionGuild.icon) {
            guildIcon = `https://cdn.discordapp.com/icons/${guildId}/${sessionGuild.icon}.png?size=128`;
          }
        }
      }
    }

    if (req.session.user && req.session.user.id === config.devId) {
      isOwner = true;
      isAdmin = true;
    }

    const dbPerms = guildConfig?.dashboardPermissions || {};
    const canEdit = (tab) => {
      if (isOwner || isAdmin) return true;
      const allowedRoles = dbPerms[tab] || [];
      if (allowedRoles.length === 0) return true; // Default fallback
      return allowedRoles.some(r => userRoles.includes(r));
    };

    const userPermissions = {
      isOwner,
      isAdmin,
      roles: userRoles,
      canEdit: {
        bot: canEdit('bot'),
        giveaways: canEdit('giveaways'),
        embed: canEdit('embed'),
        triggers: canEdit('triggers'),
        mediaonly: canEdit('mediaonly'),
        automod: canEdit('automod'),
        censor: canEdit('censor'),
        music: canEdit('music'),
        tickets: isOwner || isAdmin,
        permissions: isOwner || isAdmin
      },
      dashboardPermissions: {
        bot: dbPerms.bot || [],
        giveaways: dbPerms.giveaways || [],
        embed: dbPerms.embed || [],
        triggers: dbPerms.triggers || [],
        mediaonly: dbPerms.mediaonly || [],
        automod: dbPerms.automod || [],
        censor: dbPerms.censor || [],
        music: dbPerms.music || []
      }
    };

    res.json({
      autoMod: autoMod || {},
      censor: censor || {},
      economy: guildConfig?.economy || {},
      music: guildConfig?.music || {},
      bot: guildConfig?.bot || {},
      tickets: guildConfig?.tickets || {
        enabled: false,
        categoryId: null,
        staffRoleId: null,
        logChannelId: null,
        panelChannelId: null,
        panelMessageId: null,
        lastTicketNumber: 0
      },
      leveling: guildConfig?.leveling || {
        enabled: true,
        votingXpBoostEnabled: true,
        levelUpChannelId: null,
        announceLevelUps: true,
        roleRewards: [],
        baublesMultiplier: 100
      },
      welcome: guildConfig?.welcome || {
        enabled: false,
        channelId: null,
        joinMessage: 'Welcome {user.mention} to {server.name}! You are our {server.memberCount}th member! 🎉',
        leaveMessage: '{user.name} has left the server. 😢'
      },
      autoRole: guildConfig?.autoRole || {
        enabled: false,
        roleId: null
      },
      logging: guildConfig?.logging || {
        enabled: false,
        channelId: null,
        messageDelete: true,
        messageUpdate: true,
        memberJoin: true,
        memberLeave: true
      },
      intro: guildConfig?.intro || {
        enabled: false,
        channelId: null,
        format: ''
      },
      ownerApu: await (async () => {
        if (!guild) return null;
        const ownerId = guild.ownerId;
        const { getUserPremiumTier } = require('./utils/premiumPromo');
        const { getOrCreateUsage, TIER_APU_LIMITS } = require('./utils/aiManager');
        const usage = await getOrCreateUsage(ownerId);
        const tier = ownerId === config.devId ? 'lifetime' : getUserPremiumTier(ownerId);
        const maxApu = TIER_APU_LIMITS[tier] || 20;
        return {
          ownerId,
          tier,
          maxApu,
          usedToday: usage.usedToday,
          remaining: Math.max(0, maxApu - usage.usedToday)
        };
      })(),
      dashboardPermissions: dbPerms,
      userPermissions,
      guildName,
      guildIcon,
      isPremium: await isPremium(guildId),
      premiumTier: await (async () => {
        const { getGuildPremiumTier } = require('./utils/premiumPromo');
        return await getGuildPremiumTier(guildId);
      })()
    });
  } catch (err) {
    console.error('Fetch settings error:', err);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

app.post('/api/guilds/:guildId', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const { autoMod, censor, economy, music, bot, leveling, welcome, autoRole, logging, dashboardPermissions, tickets, intro } = req.body;

  try {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(404).json({ error: 'Bot is not in this guild' });

    let isOwner = guild.ownerId === req.session.user.id;
    let isAdmin = false;
    let userRoles = [];
    try {
      const member = await guild.members.fetch(req.session.user.id);
      isAdmin = member.permissions.has('Administrator') || isOwner;
      userRoles = member.roles.cache.map(r => r.id);
    } catch (err) {}

    if (req.session.user && req.session.user.id === config.devId) {
      isOwner = true;
      isAdmin = true;
    }

    const currentConfig = await GuildSettings.findOne({ guildId }).lean();
    const dbPerms = currentConfig?.dashboardPermissions || {};

    const canEdit = (tab) => {
      if (isOwner || isAdmin) return true;
      const allowedRoles = dbPerms[tab] || [];
      if (allowedRoles.length === 0) return true; // Default fallback
      return allowedRoles.some(r => userRoles.includes(r));
    };

    const settingsUpdates = {};

    if (bot) {
      if (!canEdit('bot')) {
        return res.status(403).json({ error: 'You do not have permission to modify Bot Identity settings.' });
      }
      settingsUpdates.bot = bot;

      // Check nickname update
      if (bot.nickname !== undefined) {
        try {
          const currentNickname = guild.members.me.nickname || '';
          if (bot.nickname !== currentNickname) {
            await guild.members.me.setNickname(bot.nickname || null);
          }
        } catch (e) {
          console.error(`Failed to update nickname in guild ${guildId}:`, e);
        }
      }
    }

    if (leveling) {
      if (!canEdit('bot')) {
        return res.status(403).json({ error: 'You do not have permission to modify Leveling settings.' });
      }
      const isPrem = await isPremium(guildId);
      const rewards = Array.isArray(leveling.roleRewards)
        ? leveling.roleRewards.map(r => ({ level: Number(r.level), roleId: String(r.roleId) }))
        : [];
      if (!isPrem && rewards.length > 10) {
        return res.status(403).json({ error: 'Free servers are limited to 10 leveling role rewards. Supporting yuki with premium helps unlock unlimited slots! 💜' });
      }
      settingsUpdates.leveling = {
        enabled: leveling.enabled !== false,
        votingXpBoostEnabled: leveling.votingXpBoostEnabled !== false,
        announceLevelUps: leveling.announceLevelUps !== false,
        levelUpChannelId: leveling.levelUpChannelId || null,
        baublesMultiplier: typeof leveling.baublesMultiplier === 'number' ? leveling.baublesMultiplier : 100,
        roleRewards: rewards
      };
    }

    if (welcome) {
      if (!canEdit('bot')) {
        return res.status(403).json({ error: 'You do not have permission to modify Welcome settings.' });
      }
      settingsUpdates.welcome = welcome;
    }

    if (autoRole) {
      if (!canEdit('bot')) {
        return res.status(403).json({ error: 'You do not have permission to modify Auto-Role settings.' });
      }
      settingsUpdates.autoRole = autoRole;
    }

    if (logging) {
      if (!canEdit('bot')) {
        return res.status(403).json({ error: 'You do not have permission to modify Logging settings.' });
      }
      settingsUpdates.logging = logging;
    }

    if (music) {
      if (!canEdit('music')) {
        return res.status(403).json({ error: 'You do not have permission to modify Music settings.' });
      }
      const isPrem = await isPremium(guildId);
      if (music.twentyFourSeven === true && !isPrem) {
        return res.status(403).json({ error: '24/7 Playback requires Nishanka Premium.' });
      }
      settingsUpdates.music = music;
    }

    if (economy) {
      settingsUpdates.economy = economy;
    }

    if (dashboardPermissions) {
      if (!isOwner && !isAdmin) {
        return res.status(403).json({ error: 'Only server Owners or Administrators can modify Dashboard Permissions.' });
      }
      settingsUpdates.dashboardPermissions = dashboardPermissions;
    }

    if (tickets) {
      if (!isOwner && !isAdmin) {
        return res.status(403).json({ error: 'Only server Owners or Administrators can modify Ticket settings.' });
      }
      settingsUpdates.tickets = tickets;
    }

    if (intro) {
      if (!canEdit('bot')) {
        return res.status(403).json({ error: 'You do not have permission to modify Intro settings.' });
      }
      settingsUpdates.intro = {
        enabled: intro.enabled !== false,
        channelId: intro.channelId || null,
        format: intro.format || ''
      };
    }

    // Save GuildSettings
    if (Object.keys(settingsUpdates).length > 0) {
      await GuildSettings.findOneAndUpdate({ guildId }, { $set: settingsUpdates }, { upsert: true, new: true });
      try {
        const { logServerEvent } = require('./utils/serverLogger');
        await logServerEvent(
          guildId,
          'SETTINGS_UPDATE',
          `Guild settings updated via Web Dashboard`,
          req.session.user,
          null,
          { changes: Object.keys(settingsUpdates) }
        );
      } catch (err) {
        console.error('Failed to log settings update in DB:', err);
      }
    }

    // Save AutoMod
    if (autoMod) {
      if (!canEdit('automod')) {
        return res.status(403).json({ error: 'You do not have permission to modify AutoMod settings.' });
      }
      await AutoMod.findOneAndUpdate({ guildId }, { ...autoMod }, { upsert: true, new: true });
      if (client.autoModSettings) client.autoModSettings.delete(guildId);
    }

    // Save Censor
    if (censor) {
      if (!canEdit('censor')) {
        return res.status(403).json({ error: 'You do not have permission to modify Censor settings.' });
      }
      const { getGuildPremiumTier } = require('./utils/premiumPromo');
      const guildTier = await getGuildPremiumTier(guildId);
      const totalWords = (censor.hardcoreWords || []).length + (censor.restrictedWords || []).length;
      
      let censorLimit = 30;
      if (guildTier === 'lite') censorLimit = 100;
      else if (guildTier === 'pro') censorLimit = 300;
      else if (guildTier === 'network' || guildTier === 'lifetime') censorLimit = Infinity;

      if (totalWords > censorLimit) {
        return res.status(403).json({ error: `Your server's tier (${guildTier.toUpperCase()}) is limited to ${censorLimit} censored words. Supporting yuki with premium helps unlock higher limits! 💜` });
      }
      await Censor.findOneAndUpdate({ guildId }, { ...censor }, { upsert: true, new: true });
      if (client.censorCache) client.censorCache.delete(guildId);
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('Save settings error:', err);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// ─── Guild Tickets API ──────────────────────────────────────────────────────
app.get('/api/guilds/:guildId/tickets', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const Ticket = require('./models/ticketSchema');
    const tickets = await Ticket.find({ guildId })
      .select('-transcript') // omit transcript for list view to save bandwidth
      .sort({ createdAt: -1 })
      .lean();
    res.json(tickets);
  } catch (err) {
    console.error('Fetch tickets error:', err);
    res.status(500).json({ error: 'Failed to fetch tickets' });
  }
});

app.get('/api/guilds/:guildId/tickets/:id', async (req, res) => {
  const { guildId, id } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const Ticket = require('./models/ticketSchema');
    const ticket = await Ticket.findOne({ guildId, _id: id }).lean();
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    res.json(ticket);
  } catch (err) {
    console.error('Fetch ticket details error:', err);
    res.status(500).json({ error: 'Failed to fetch ticket details' });
  }
});

app.post('/api/guilds/:guildId/tickets/:id/close', async (req, res) => {
  const { guildId, id } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const Ticket = require('./models/ticketSchema');
    const ticket = await Ticket.findOne({ guildId, _id: id, status: 'open' });
    if (!ticket) return res.status(404).json({ error: 'Open ticket not found' });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(404).json({ error: 'Server not found' });

    const channel = guild.channels.cache.get(ticket.channelId);
    if (!channel) {
      // Channel was manually deleted, mark status as closed in DB
      ticket.status = 'closed';
      ticket.closedAt = new Date();
      ticket.closedBy = req.session.user.id;
      await ticket.save();
      return res.json({ ok: true, message: 'Ticket closed in database (channel was already deleted).' });
    }

    // Use our utility function to close the ticket
    const { closeTicket } = require('./utils/ticketEngine');
    const user = await client.users.fetch(req.session.user.id).catch(() => null);
    const member = await guild.members.fetch(req.session.user.id).catch(() => null);

    if (!member || !user) {
      return res.status(403).json({ error: 'Unable to resolve your user info on Discord.' });
    }

    // Call closeTicket
    let repliedText = '';
    await closeTicket({
      guild,
      channel,
      member,
      user,
      client,
      replyFn: async (msg) => {
        repliedText = msg;
      }
    });

    res.json({ ok: true, message: repliedText });
  } catch (err) {
    console.error('Close ticket API error:', err);
    res.status(500).json({ error: 'Failed to close ticket' });
  }
});

app.post('/api/guilds/:guildId/tickets/send-panel', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(404).json({ error: 'Server not found' });

    const settings = await GuildSettings.findOne({ guildId }) || new GuildSettings({ guildId });
    const panelChannelId = settings.tickets?.panelChannelId;
    if (!panelChannelId) {
      return res.status(400).json({ error: 'Panel channel is not configured in settings.' });
    }

    const targetChannel = guild.channels.cache.get(panelChannelId);
    if (!targetChannel) {
      return res.status(404).json({ error: 'Configured panel channel was not found in Discord.' });
    }

    const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

    const setupEmbed = new EmbedBuilder()
      .setColor(0x7c6cf0)
      .setTitle('🎫 Support Tickets')
      .setDescription('Need help? Click the button below to open a private support ticket. Our staff will assist you as soon as possible!')
      .setTimestamp()
      .setFooter({ text: 'Nishanka Support System' });

    const createBtn = new ButtonBuilder()
      .setCustomId('ticket_create')
      .setLabel('Create Ticket')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🎫');

    const row = new ActionRowBuilder().addComponents(createBtn);

    const panelMessage = await targetChannel.send({ embeds: [setupEmbed], components: [row] });
    
    settings.tickets.panelMessageId = panelMessage.id;
    settings.tickets.enabled = true;
    await settings.save();

    res.json({ ok: true, message: 'Ticket panel successfully deployed to channel!' });
  } catch (err) {
    console.error('Send ticket panel error:', err);
    res.status(500).json({ error: 'Failed to send ticket panel: ' + err.message });
  }
});

// ─── Guild Server Logs API ──────────────────────────────────────────────────
app.get('/api/guilds/:guildId/logs', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const { getGuildPremiumTier } = require('./utils/premiumPromo');
  const guildTier = await getGuildPremiumTier(guildId);

  // Retention restrictions
  let daysLimit = 30;
  if (guildTier === 'lite') daysLimit = 60;
  else if (guildTier === 'pro') daysLimit = 90;
  else if (guildTier === 'network' || guildTier === 'lifetime') daysLimit = 365;

  const sinceDate = new Date(Date.now() - daysLimit * 24 * 60 * 60 * 1000);

  try {
    const ServerLog = require('./models/serverLogSchema');
    const { search, action, page = 1, limit = 50 } = req.query;

    const filter = {
      guildId,
      timestamp: { $gte: sinceDate }
    };

    if (action && action !== 'ALL') {
      filter.action = action;
    }

    if (search) {
      filter.$or = [
        { details: { $regex: search, $options: 'i' } },
        { executorTag: { $regex: search, $options: 'i' } },
        { targetTag: { $regex: search, $options: 'i' } }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const total = await ServerLog.countDocuments(filter);
    const logs = await ServerLog.find(filter)
      .sort({ timestamp: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    res.json({
      logs,
      total,
      page: parseInt(page),
      limit: parseInt(limit),
      premiumTier: guildTier,
      daysLimit
    });
  } catch (err) {
    console.error('Fetch server logs error:', err);
    res.status(500).json({ error: 'Failed to retrieve server logs.' });
  }
});

// ─── Guild Reaction Roles API ──────────────────────────────────────────────
app.get('/api/guilds/:guildId/reaction-roles', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const ReactionRole = require('./models/reactionRoleSchema');
    const list = await ReactionRole.find({ guildId }).lean();
    // Group by messageId so the dashboard can render panels
    const grouped = {};
    for (const item of list) {
      if (!grouped[item.messageId]) {
        grouped[item.messageId] = {
          messageId: item.messageId,
          channelId: item.channelId,
          guildId: item.guildId,
          mappings: []
        };
      }
      grouped[item.messageId].mappings.push({ emoji: item.emoji, roleId: item.roleId });
    }
    res.json(Object.values(grouped));
  } catch (err) {
    console.error('Fetch reaction roles error:', err);
    res.status(500).json({ error: 'Failed to fetch reaction roles' });
  }
});

// Batch-create a full reaction role panel with multiple emoji→role pairs
app.post('/api/guilds/:guildId/reaction-roles/batch', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const { channelId, messageId, mappings, embedTitle, embedDesc, embedColor } = req.body;

  if (!channelId || !mappings || !Array.isArray(mappings) || mappings.length === 0) {
    return res.status(400).json({ error: 'Channel and at least one emoji→role mapping are required.' });
  }

  const parseEmoji = (str) => {
    if (!str) return null;
    const match = str.match(/<a?:\w+:(\d+)>/);
    if (match) return match[1];
    return str.trim();
  };

  try {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(404).json({ error: 'Bot is not in this server.' });

    const channel = guild.channels.cache.get(channelId);
    if (!channel) return res.status(400).json({ error: 'Channel not found.' });

    const botMember = guild.members.me;
    if (!botMember.permissions.has('ManageRoles')) {
      return res.status(400).json({ error: 'Bot lacks Manage Roles permission.' });
    }

    // Validate all roles upfront
    const resolvedMappings = [];
    for (const m of mappings) {
      if (!m.emoji || !m.roleId) continue;
      const role = guild.roles.cache.get(m.roleId);
      if (!role) return res.status(400).json({ error: `Role ${m.roleId} not found.` });
      if (role.position >= botMember.roles.highest.position) {
        return res.status(400).json({ error: `Role @${role.name} is higher than my highest role. Please move my role above it.` });
      }
      resolvedMappings.push({ ...m, role, emojiKey: parseEmoji(m.emoji) });
    }

    if (resolvedMappings.length === 0) {
      return res.status(400).json({ error: 'No valid emoji→role mappings provided.' });
    }

    const ReactionRole = require('./models/reactionRoleSchema');
    let msg;

    if (messageId) {
      // Append to existing message
      msg = await channel.messages.fetch(messageId).catch(() => null);
      if (!msg) return res.status(404).json({ error: 'Message not found in that channel.' });

      // Try to update the bot's embed to include new mappings
      if (msg.author.id === client.user.id && msg.embeds.length > 0) {
        const existing = await ReactionRole.find({ guildId, messageId: msg.id }).lean();
        const allMappings = [
          ...existing.map(e => ({ emoji: e.emoji, roleId: e.roleId })),
          ...resolvedMappings.map(m => ({ emoji: m.emojiKey, roleId: m.roleId }))
        ];
        const seen = new Set();
        const dedupedAll = [];
        for (const m of allMappings) {
          const key = `${m.emoji}:${m.roleId}`;
          if (!seen.has(key)) { seen.add(key); dedupedAll.push(m); }
        }
        const roleLines = dedupedAll.map(m => {
          const r = guild.roles.cache.get(m.roleId);
          const emojiDisplay = isNaN(m.emoji) ? m.emoji : `<:emoji:${m.emoji}>`;
          return `${emojiDisplay} ➜ ${r ? `<@&${r.id}>` : `<@&${m.roleId}>`}`;
        }).join('\n');
        const oldEmbed = msg.embeds[0];
        const updatedEmbed = new EmbedBuilder()
          .setColor(oldEmbed.color || 0x7c6cf0)
          .setTitle(oldEmbed.title || '🎭 Reaction Roles')
          .setDescription(oldEmbed.description || 'React to claim your roles!')
          .addFields({ name: 'Roles List', value: roleLines || '*None*' })
          .setTimestamp();
        await msg.edit({ embeds: [updatedEmbed] }).catch(() => {});
      }
    } else {
      // Create new panel embed
      const roleLines = resolvedMappings.map(m => {
        const emojiDisplay = isNaN(m.emojiKey) ? m.emoji : `<:emoji:${m.emojiKey}>`;
        return `${emojiDisplay} ➜ <@&${m.roleId}>`;
      }).join('\n');

      const panelEmbed = new EmbedBuilder()
        .setColor(embedColor ? parseInt(embedColor.replace('#', ''), 16) : 0x7c6cf0)
        .setTitle(`🎭 ${embedTitle || 'Reaction Roles'}`)
        .setDescription(embedDesc || 'React below to claim your roles!')
        .addFields({ name: 'Roles List', value: roleLines })
        .setTimestamp();

      msg = await channel.send({ embeds: [panelEmbed] });
    }

    // Save all mappings and react
    const { logServerEvent } = require('./utils/serverLogger');
    for (const m of resolvedMappings) {
      await ReactionRole.findOneAndUpdate(
        { guildId, messageId: msg.id, emoji: m.emojiKey },
        { channelId, roleId: m.roleId },
        { upsert: true, new: true }
      );
      await msg.react(m.emoji).catch(() => {});
      await logServerEvent(
        guildId, 'REACTION_ROLE_CREATE',
        `Reaction role batch-created on message ${msg.id} for @${m.role.name} with emoji ${m.emoji}`,
        req.session?.user, m.role,
        { channelId, messageId: msg.id, emoji: m.emoji, roleId: m.roleId }
      );
    }

    res.json({ success: true, messageId: msg.id, messageUrl: msg.url });
  } catch (err) {
    console.error('Batch reaction role error:', err);
    res.status(500).json({ error: err.message || 'Failed to create reaction role panel.' });
  }
});

// Delete all reaction role mappings for an entire panel (message)
app.delete('/api/guilds/:guildId/reaction-roles/panel/:messageId', async (req, res) => {
  const { guildId, messageId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const ReactionRole = require('./models/reactionRoleSchema');
    const mappings = await ReactionRole.find({ guildId, messageId }).lean();
    if (mappings.length === 0) return res.status(404).json({ error: 'No mappings found for this message.' });

    await ReactionRole.deleteMany({ guildId, messageId });

    // Remove all bot reactions from the message
    const guild = client.guilds.cache.get(guildId);
    if (guild && mappings[0]?.channelId) {
      const channel = guild.channels.cache.get(mappings[0].channelId);
      if (channel) {
        const msg = await channel.messages.fetch(messageId).catch(() => null);
        if (msg) {
          for (const mapping of mappings) {
            const reaction = msg.reactions.cache.get(mapping.emoji);
            if (reaction) await reaction.users.remove(guild.members.me.id).catch(() => {});
          }
        }
      }
    }

    const { logServerEvent } = require('./utils/serverLogger');
    await logServerEvent(
      guildId, 'REACTION_ROLE_DELETE',
      `Entire reaction role panel deleted for message ${messageId} via Web Dashboard`,
      req.session?.user, null,
      { messageId, count: mappings.length }
    );

    res.json({ success: true, deleted: mappings.length });
  } catch (err) {
    console.error('Delete reaction role panel error:', err);
    res.status(500).json({ error: 'Failed to delete reaction role panel.' });
  }
});

// Delete single emoji→role mapping from a panel
app.delete('/api/guilds/:guildId/reaction-roles', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const { messageId, emoji } = req.body;

  if (!messageId || !emoji) {
    return res.status(400).json({ error: 'Message ID and Emoji are required.' });
  }

  try {
    const ReactionRole = require('./models/reactionRoleSchema');
    const mapping = await ReactionRole.findOneAndDelete({ guildId, messageId, emoji });
    if (!mapping) return res.status(404).json({ error: 'Reaction role mapping not found.' });

    // Try to remove bot reaction
    const guild = client.guilds.cache.get(guildId);
    if (guild) {
      const channel = guild.channels.cache.get(mapping.channelId);
      if (channel) {
        const msg = await channel.messages.fetch(messageId).catch(() => null);
        if (msg) {
          const reaction = msg.reactions.cache.get(emoji);
          if (reaction) {
            await reaction.users.remove(guild.members.me.id).catch(() => {});
          }
        }
      }
    }

    const role = guild?.roles.cache.get(mapping.roleId);

    // Log setting update
    const { logServerEvent } = require('./utils/serverLogger');
    await logServerEvent(
      guildId,
      'REACTION_ROLE_DELETE',
      `Reaction role mapping deleted on message ${messageId} via Web Dashboard`,
      req.session.user,
      role,
      { messageId, emoji, roleId: mapping.roleId }
    );

    res.json({ success: true });
  } catch (err) {
    console.error('Delete reaction role error:', err);
    res.status(500).json({ error: 'Failed to delete reaction role' });
  }
});

// --- Giveaways API Helper ---
async function endAndAnnounceGiveaway(giveaway, earlyEndedBy = null) {
  if (giveaway.ended) return;
  giveaway.ended = true;
  await giveaway.save();

  const guild = client.guilds.cache.get(giveaway.guildId);
  if (!guild) return;

  const channel = guild.channels.cache.get(giveaway.channelId);
  if (!channel) return;

  const winnerMessage = await channel.messages.fetch(giveaway.messageId).catch(() => null);
  if (!winnerMessage) return;

  const reaction = winnerMessage.reactions.cache.get('🎉');
  if (!reaction) {
    const noWinnerEmbed = new EmbedBuilder()
      .setColor(0x2f3136)
      .setTitle('🎉 Giveaway Ended! 🎉')
      .setDescription(`Prize: **${giveaway.prize}**\nNo winner(s) - Not enough participants.`)
      .setTimestamp()
      .setFooter({ text: 'Giveaway ended' });
    await winnerMessage.edit({ embeds: [noWinnerEmbed] }).catch(() => {});
    channel.send(`Giveaway for **${giveaway.prize}** ended${earlyEndedBy ? ' early via dashboard' : ''}, but no participants reacted.`).catch(() => {});
    return;
  }

  const users = await reaction.users.fetch();
  const nonBotUsers = users.filter(user => !user.bot && user.id !== giveaway.hostId);

  const MemberStats = require('./models/MemberStats');
  
  // Filter nonBotUsers by requirements
  let validUsers = new Map();
  for (const [id, user] of nonBotUsers) {
    let member;
    try {
      member = await guild.members.fetch(id);
    } catch (err) {
      continue; // Member left the server
    }

    if (giveaway.requirements?.reqRoleId && !member.roles.cache.has(giveaway.requirements.reqRoleId)) {
      continue;
    }

    let meetsMsgReq = true;
    let meetsInvReq = true;

    if (giveaway.requirements?.minMessages > 0 || giveaway.requirements?.minInvites > 0) {
      const stats = await MemberStats.findOne({ guildId: guild.id, userId: id });
      if (giveaway.requirements.minMessages > 0 && (!stats || stats.messagesCount < giveaway.requirements.minMessages)) {
        meetsMsgReq = false;
      }
      if (giveaway.requirements.minInvites > 0 && (!stats || stats.invitesCount < giveaway.requirements.minInvites)) {
        meetsInvReq = false;
      }
    }

    if (meetsMsgReq && meetsInvReq) {
      validUsers.set(id, user);
    }
  }

  if (validUsers.size === 0) {
    const noWinnerEmbed = new EmbedBuilder()
      .setColor(0x2f3136)
      .setTitle('🎉 Giveaway Ended! 🎉')
      .setDescription(`Prize: **${giveaway.prize}**\nNo winner(s) - Not enough participants.`)
      .setTimestamp()
      .setFooter({ text: 'Giveaway ended' });
    await winnerMessage.edit({ embeds: [noWinnerEmbed] }).catch(() => {});
    channel.send(`Giveaway for **${giveaway.prize}** ended${earlyEndedBy ? ' early via dashboard' : ''}, but no valid participants met the requirements.`).catch(() => {});
    return;
  }

  const validUsersArray = Array.from(validUsers.values());
  const winners = [];
  const countToPick = Math.min(giveaway.winnerCount, validUsersArray.length);
  for (let i = 0; i < countToPick; i++) {
    const randIndex = Math.floor(Math.random() * validUsersArray.length);
    winners.push(validUsersArray[randIndex]);
    validUsersArray.splice(randIndex, 1);
  }

  const winnersMentions = winners.map(user => `<@${user.id}>`).join(', ');
  const endEmbed = new EmbedBuilder()
    .setColor(0x2f3136)
    .setTitle('🎉 Giveaway Ended! 🎉')
    .setDescription(`Prize: **${giveaway.prize}**\nWinner(s): ${winnersMentions}`)
    .setTimestamp()
    .setFooter({ text: 'Giveaway ended' });

  await winnerMessage.edit({ embeds: [endEmbed] }).catch(() => {});
  channel.send(`🎉 Congratulations ${winnersMentions}! You won **${giveaway.prize}**!${earlyEndedBy ? ' (Ended early via dashboard)' : ''}`).catch(() => {});
}

// --- Giveaways API ---
app.get('/api/guilds/:guildId/giveaways', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const Giveaway = require('./models/Giveaway');
    const giveaways = await Giveaway.find({ guildId }).lean();
    res.json(giveaways);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch giveaways' });
  }
});

app.post('/api/guilds/:guildId/giveaways', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'giveaways');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Giveaways.' });

  const { channelId, prize, duration, winners, reqMessages, reqInvites, reqRole } = req.body;
  const ms = require('ms');
  const msValue = ms(duration);
  if (!msValue) return res.status(400).json({ error: 'Invalid duration' });

  try {
    const { getGuildPremiumTier } = require('./utils/premiumPromo');
    const guildTier = await getGuildPremiumTier(guildId);
    const Giveaway = require('./models/Giveaway');
    const activeCount = await Giveaway.countDocuments({ guildId, ended: false });
    
    let giveawayLimit = 1;
    if (guildTier === 'lite') giveawayLimit = 5;
    else if (guildTier === 'pro') giveawayLimit = 15;
    else if (guildTier === 'network' || guildTier === 'lifetime') giveawayLimit = Infinity;

    if (activeCount >= giveawayLimit) {
      return res.status(403).json({ error: `Your server's tier (${guildTier.toUpperCase()}) is limited to ${giveawayLimit} active giveaways. Supporting yuki with premium helps unlock higher limits! 💜` });
    }

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(400).json({ error: 'Guild not found' });
    const channel = guild.channels.cache.get(channelId);
    if (!channel || !channel.isTextBased()) return res.status(400).json({ error: 'Invalid channel' });

    let reqText = '';
    if (reqMessages > 0) reqText += `\n💬 Messages: **${reqMessages}**`;
    if (reqInvites > 0) reqText += `\n✉️ Invites: **${reqInvites}**`;
    if (reqRole) reqText += `\n🛡️ Role: <@&${reqRole}>`;

    const hostDisplay = req.session.user ? `<@${req.session.user.id}>` : 'Dashboard';

    const { EmbedBuilder } = require('discord.js');
    const embed = new EmbedBuilder()
        .setColor(0x2f3136)
        .setTitle('🎉 New Giveaway! 🎉')
        .setDescription(`Prize: **${prize}**\nReact with 🎉 to enter!${reqText ? '\n\n**Requirements:**' + reqText : ''}`)
        .addFields(
            { name: 'Duration:', value: duration, inline: true },
            { name: 'Hosted By:', value: hostDisplay, inline: true },
            { name: 'Winners:', value: `${winners}`, inline: true }
        )
        .setTimestamp(Date.now() + msValue)
        .setFooter({ text: 'Giveaway ends at' });

    const m = await channel.send({ embeds: [embed] });
    await m.react('🎉');

    const giveaway = new Giveaway({
        messageId: m.id,
        channelId: channel.id,
        guildId: guild.id,
        prize: prize,
        winnerCount: winners,
        endTime: new Date(Date.now() + msValue),
        hostId: req.session.user?.id || client.user.id,
        requirements: {
            minMessages: reqMessages || 0,
            minInvites: reqInvites || 0,
            reqRoleId: reqRole || null
        }
    });

    await giveaway.save();
    
    setTimeout(async () => {
        const g = await Giveaway.findOne({ messageId: m.id });
        if (g && !g.ended) {
            await endAndAnnounceGiveaway(g);
        }
    }, msValue);

    res.json(giveaway);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create giveaway' });
  }
});

app.put('/api/guilds/:guildId/giveaways/:messageId', express.json(), async (req, res) => {
  const { guildId, messageId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'giveaways');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Giveaways.' });

  const { prize, winners, reqMessages, reqInvites, reqRole } = req.body;

  try {
    const Giveaway = require('./models/Giveaway');
    const giveaway = await Giveaway.findOne({ messageId, guildId });
    if (!giveaway) return res.status(404).json({ error: 'Giveaway not found' });
    if (giveaway.ended) return res.status(400).json({ error: 'Giveaway already ended' });

    giveaway.prize = prize || giveaway.prize;
    giveaway.winnerCount = winners !== undefined ? parseInt(winners) || giveaway.winnerCount : giveaway.winnerCount;
    if (!giveaway.requirements) giveaway.requirements = {};
    giveaway.requirements.minMessages = reqMessages !== undefined ? parseInt(reqMessages) || 0 : giveaway.requirements.minMessages;
    giveaway.requirements.minInvites = reqInvites !== undefined ? parseInt(reqInvites) || 0 : giveaway.requirements.minInvites;
    giveaway.requirements.reqRoleId = reqRole !== undefined ? reqRole || null : giveaway.requirements.reqRoleId;

    await giveaway.save();

    // Now edit the Discord message embed
    const guild = client.guilds.cache.get(guildId);
    if (guild) {
        const channel = guild.channels.cache.get(giveaway.channelId);
        if (channel) {
            const m = await channel.messages.fetch(messageId).catch(() => null);
            if (m && m.embeds && m.embeds[0]) {
                const oldEmbed = m.embeds[0];
                let reqText = '';
                if (giveaway.requirements.minMessages > 0) reqText += `\n💬 Messages: **${giveaway.requirements.minMessages}**`;
                if (giveaway.requirements.minInvites > 0) reqText += `\n✉️ Invites: **${giveaway.requirements.minInvites}**`;
                if (giveaway.requirements.reqRoleId) reqText += `\n🛡️ Role: <@&${giveaway.requirements.reqRoleId}>`;

                const hostedByField = oldEmbed.fields.find(f => f.name === 'Hosted By:');
                const durationField = oldEmbed.fields.find(f => f.name === 'Duration:');

                const newEmbed = EmbedBuilder.from(oldEmbed)
                    .setTitle('🎉 New Giveaway! 🎉')
                    .setDescription(`Prize: **${giveaway.prize}**\nReact with 🎉 to enter!${reqText ? '\n\n**Requirements:**' + reqText : ''}`)
                    .setFields([
                        { name: 'Duration:', value: durationField ? durationField.value : 'Active', inline: true },
                        { name: 'Hosted By:', value: hostedByField ? hostedByField.value : 'Dashboard', inline: true },
                        { name: 'Winners:', value: `${giveaway.winnerCount}`, inline: true }
                    ]);
                await m.edit({ embeds: [newEmbed] }).catch(() => {});
            }
        }
    }

    res.json(giveaway);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update giveaway' });
  }
});

app.post('/api/guilds/:guildId/embed', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'embed');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to create embeds.' });

  const { channelId, title, description, color, author, footer, textPing } = req.body;

  try {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(400).json({ error: 'Guild not found' });
    const channel = guild.channels.cache.get(channelId);
    if (!channel || !channel.isTextBased()) return res.status(400).json({ error: 'Invalid channel' });

    const { EmbedBuilder } = require('discord.js');
    const embed = new EmbedBuilder();
    
    if (title) embed.setTitle(title);
    if (description) embed.setDescription(description);
    if (color) embed.setColor(color);
    if (author) embed.setAuthor({ name: author });
    if (footer) embed.setFooter({ text: footer });

    // Validate that the embed isn't completely empty
    if (!title && !description && !author && !footer) {
      return res.status(400).json({ error: 'Embed must have at least a title, description, author, or footer.' });
    }

    const payload = { embeds: [embed] };
    if (textPing) payload.content = textPing;

    await channel.send(payload);
    res.json({ ok: true });
  } catch (err) {
    console.error('Failed to send embed:', err);
    res.status(500).json({ error: 'Failed to send embed' });
  }
});

// --- Triggers ---
app.get('/api/guilds/:guildId/triggers', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const Trigger = require('./models/triggerSchema');
    const triggers = await Trigger.find({ guildId });
    res.json(triggers);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch triggers' });
  }
});

app.post('/api/guilds/:guildId/triggers', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'triggers');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Triggers.' });

  try {
    const { triggerWord, matchType, response } = req.body;
    if (!triggerWord) return res.status(400).json({ error: 'triggerWord required' });

    const Trigger = require('./models/triggerSchema');

    // Check limit if adding new
    const existing = await Trigger.findOne({ guildId, triggerWord: triggerWord.toLowerCase() });
    if (!existing) {
      const { getGuildPremiumTier } = require('./utils/premiumPromo');
      const guildTier = await getGuildPremiumTier(guildId);
      const count = await Trigger.countDocuments({ guildId });

      let triggerLimit = 3;
      if (guildTier === 'lite') triggerLimit = 20;
      else if (guildTier === 'pro') triggerLimit = 50;
      else if (guildTier === 'network' || guildTier === 'lifetime') triggerLimit = Infinity;

      if (count >= triggerLimit) {
        return res.status(403).json({ error: `Your server's tier (${guildTier.toUpperCase()}) is limited to ${triggerLimit} custom triggers. Supporting yuki with premium helps unlock higher limits! 💜` });
      }
    }

    const trigger = await Trigger.findOneAndUpdate(
        { guildId, triggerWord: triggerWord.toLowerCase() },
        { matchType, response },
        { upsert: true, new: true }
    );
    
    if (client.triggerCache) client.triggerCache.delete(guildId);
    
    res.json(trigger);
  } catch (err) {
    res.status(500).json({ error: 'Failed to save trigger' });
  }
});

app.put('/api/guilds/:guildId/triggers/:id', express.json(), async (req, res) => {
  const { guildId, id } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'triggers');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Triggers.' });

  try {
    const { triggerWord, matchType, response } = req.body;
    if (!triggerWord) return res.status(400).json({ error: 'triggerWord required' });

    const Trigger = require('./models/triggerSchema');
    const trigger = await Trigger.findOneAndUpdate(
        { _id: id, guildId },
        { triggerWord: triggerWord.toLowerCase(), matchType, response },
        { new: true }
    );
    if (!trigger) return res.status(404).json({ error: 'Trigger not found' });
    
    if (client.triggerCache) client.triggerCache.delete(guildId);
    
    res.json(trigger);
  } catch (err) {
    res.status(500).json({ error: 'Failed to save trigger' });
  }
});

app.delete('/api/guilds/:guildId/triggers/:id', async (req, res) => {
  const { guildId, id } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'triggers');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Triggers.' });

  try {
    const Trigger = require('./models/triggerSchema');
    await Trigger.findByIdAndDelete(id);
    if (client.triggerCache) client.triggerCache.delete(guildId);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete trigger' });
  }
});

app.delete('/api/guilds/:guildId/giveaways/:messageId', async (req, res) => {
  const { guildId, messageId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'giveaways');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Giveaways.' });

  try {
    const Giveaway = require('./models/Giveaway');
    const g = await Giveaway.findOneAndDelete({ messageId, guildId });
    if (!g) return res.status(404).json({ error: 'Giveaway not found' });
    
    const guild = client.guilds.cache.get(guildId);
    if (guild) {
        const channel = guild.channels.cache.get(g.channelId);
        if (channel) {
            const m = await channel.messages.fetch(messageId).catch(()=>null);
            if (m) await m.delete().catch(()=>null);
        }
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete giveaway' });
  }
});

app.post('/api/guilds/:guildId/giveaways/:messageId/end', async (req, res) => {
  const { guildId, messageId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'giveaways');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Giveaways.' });

  try {
    const Giveaway = require('./models/Giveaway');
    const giveaway = await Giveaway.findOne({ messageId, guildId });
    if (!giveaway) return res.status(404).json({ error: 'Giveaway not found' });
    if (giveaway.ended) return res.status(400).json({ error: 'Already ended' });

    // Pick winners immediately and announce
    await endAndAnnounceGiveaway(giveaway, true);
    res.json(giveaway);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to end giveaway' });
  }
});

// --- Media Only Channels ---
app.get('/api/guilds/:guildId/media-only-channels', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const MediaOnly = require('./models/mediaOnlySchema');
    const channels = await MediaOnly.find({ guildId }).lean();
    res.json(channels);
  } catch (err) {
    console.error('Failed to fetch media-only channels:', err);
    res.status(500).json({ error: 'Failed to fetch media-only channels' });
  }
});

app.post('/api/guilds/:guildId/media-only-channels', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'mediaonly');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Media Only channels.' });

  try {
    const { channelId, enabled, customWarning, createThread, applyToEveryone } = req.body;
    if (!channelId) return res.status(400).json({ error: 'channelId required' });

    const isPrem = await isPremium(guildId);
    const MediaOnly = require('./models/mediaOnlySchema');
    
    // Check limit if adding new
    const existing = await MediaOnly.findOne({ guildId, channelId });
    if (!existing) {
      const count = await MediaOnly.countDocuments({ guildId });
      if (count >= 1 && !isPrem) {
        return res.status(403).json({ error: 'Free servers are limited to 1 media-only channel. Supporting yuki with premium helps unlock unlimited slots! 💜' });
      }
    }
    
    const updateData = {};
    if (enabled !== undefined) updateData.enabled = (enabled !== false);
    if (customWarning !== undefined) updateData.customWarning = customWarning;
    if (createThread !== undefined) updateData.createThread = (createThread !== false);
    if (applyToEveryone !== undefined) updateData.applyToEveryone = (applyToEveryone === true);

    const mediaChannel = await MediaOnly.findOneAndUpdate(
      { guildId, channelId },
      { $set: updateData },
      { upsert: true, new: true }
    );
    res.json(mediaChannel);
  } catch (err) {
    console.error('Failed to save media-only channel:', err);
    res.status(500).json({ error: 'Failed to save media-only channel' });
  }
});

app.delete('/api/guilds/:guildId/media-only-channels/:channelId', async (req, res) => {
  const { guildId, channelId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const canEdit = await checkPermission(req, guildId, 'mediaonly');
  if (!canEdit) return res.status(403).json({ error: 'You do not have permission to modify Media Only channels.' });

  try {
    const MediaOnly = require('./models/mediaOnlySchema');
    const result = await MediaOnly.deleteOne({ guildId, channelId });
    res.json({ ok: result.deletedCount > 0 });
  } catch (err) {
    console.error('Failed to delete media-only channel:', err);
    res.status(500).json({ error: 'Failed to delete media-only channel' });
  }
});

// --- Reputation System Dashboard API ---
app.get('/api/guilds/:guildId/reputation', async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  try {
    const MemberStats = require('./models/MemberStats');
    const guild = client.guilds.cache.get(guildId);
    const stats = await MemberStats.find({ guildId }).sort({ reputation: -1 }).lean();

    const leaderboard = [];
    for (const entry of stats) {
      if (!entry.reputation) continue; // skip zero rep members
      let username = entry.userId;
      let displayName = '';
      let avatarUrl = '';
      if (guild) {
        try {
          const member = await guild.members.fetch(entry.userId).catch(() => null);
          if (member) {
            username = member.user.username;
            displayName = member.displayName;
            avatarUrl = member.user.displayAvatarURL({ extension: 'png', size: 64 }) || '';
          } else {
            const user = await client.users.fetch(entry.userId).catch(() => null);
            if (user) {
              username = user.username;
              avatarUrl = user.displayAvatarURL({ extension: 'png', size: 64 }) || '';
            }
          }
        } catch (err) {}
      }
      leaderboard.push({
        userId: entry.userId,
        reputation: entry.reputation,
        lastRepGivenAt: entry.lastRepGivenAt,
        username,
        displayName,
        avatarUrl
      });
    }
    res.json(leaderboard);
  } catch (err) {
    console.error('Failed to fetch reputation leaderboard:', err);
    res.status(500).json({ error: 'Failed to fetch reputation leaderboard' });
  }
});

app.post('/api/guilds/:guildId/reputation/reset', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: 'Bot is not in this guild' });
  
  let isOwner = guild.ownerId === req.session.user.id;
  let isAdmin = false;
  try {
    const member = await guild.members.fetch(req.session.user.id);
    isAdmin = member.permissions.has('Administrator') || isOwner;
  } catch (err) {}

  if (!isAdmin) {
    return res.status(403).json({ error: 'Only server administrators can reset reputation.' });
  }

  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });

    const MemberStats = require('./models/MemberStats');
    await MemberStats.findOneAndUpdate(
      { guildId, userId },
      { $set: { reputation: 0 } }
    );
    res.json({ ok: true, userId });
  } catch (err) {
    console.error('Failed to reset user reputation:', err);
    res.status(500).json({ error: 'Failed to reset user reputation' });
  }
});

app.post('/api/guilds/:guildId/reputation/reset-all', express.json(), async (req, res) => {
  const { guildId } = req.params;
  const hasAccess = await checkGuildAccess(req, guildId);
  if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: 'Bot is not in this guild' });
  
  let isOwner = guild.ownerId === req.session.user.id;
  let isAdmin = false;
  try {
    const member = await guild.members.fetch(req.session.user.id);
    isAdmin = member.permissions.has('Administrator') || isOwner;
  } catch (err) {}

  if (!isAdmin) {
    return res.status(403).json({ error: 'Only server administrators can reset reputation.' });
  }

  try {
    const MemberStats = require('./models/MemberStats');
    await MemberStats.updateMany({ guildId }, { $set: { reputation: 0 } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Failed to reset all reputation:', err);
    res.status(500).json({ error: 'Failed to reset all reputation' });
  }
});

// ─── User Profile & Personal Economy Dashboard API ──────────────────────────────

function webIsToday(date) {
    if (!date) return false;
    const now = new Date();
    return date.getFullYear() === now.getFullYear() &&
           date.getMonth() === now.getMonth() &&
           date.getDate() === now.getDate();
}

function webFormatTimeRemaining(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    
    const parts = [];
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    parts.push(`${seconds}s`);
    return parts.join(' ');
}

function getWebDailyRarity(amount) {
    if (amount <= 1100) return { tier: 'Common', name: 'Mildly Disappointing Pocket Lint' };
    if (amount <= 1350) return { tier: 'Uncommon', name: 'Slightly Spicy Loose Change' };
    if (amount <= 1600) return { tier: 'Rare', name: 'Glow-in-the-Dark Jackpot' };
    if (amount <= 1750) return { tier: 'Epic', name: 'Hypnotic Glitter Explosion' };
    return { tier: 'Legendary', name: 'Deity-Tier Shiny Sparkler' };
}

app.get('/api/user/profile', async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const userId = req.session.user.id;

  try {
    const Profile = require('./models/profileSchema');
    const Bauble = require('./models/baubleSchema');

    let profile = await Profile.findOne({ userId }).lean();
    if (!profile) {
      profile = {
        userId,
        bio: 'This is my bio!',
        bannerColor: '#7289DA',
        customDisplayName: '',
        pfpUrl: '',
        bannerUrl: '',
        private: false,
        showBaubles: true,
        dmOnRobbed: true
      };
    }

    let baublesData = await Bauble.findOne({ userId }).lean();
    if (!baublesData) {
      baublesData = {
        userId,
        baubles: 0,
        inventory: [],
        dailyStreak: 0,
        dailyMaxStreak: 0,
        dailyLastClaimed: null,
        weeklyLastClaimed: null,
        coffeeExpiresAt: null,
        luckExpiresAt: null,
        passiveMode: false,
        dailyWorkLastCompleted: null,
        dailyGameLastCompleted: null,
        dailyGambleLastCompleted: null,
        dailyTasksClaimedAt: null
      };
    }

    const hasPaintbrush = baublesData.inventory ? baublesData.inventory.some(item => item.itemId === 'paintbrush' && item.quantity > 0) : false;

    // Calculate tasks checklist details
    const checklistStatus = {
      daily: webIsToday(baublesData.dailyLastClaimed),
      work: webIsToday(baublesData.dailyWorkLastCompleted),
      game: webIsToday(baublesData.dailyGameLastCompleted),
      gamble: webIsToday(baublesData.dailyGambleLastCompleted),
      claimed: webIsToday(baublesData.dailyTasksClaimedAt),
    };
    let completedCount = 0;
    if (checklistStatus.daily) completedCount++;
    if (checklistStatus.work) completedCount++;
    if (checklistStatus.game) completedCount++;
    if (checklistStatus.gamble) completedCount++;
    checklistStatus.completedCount = completedCount;
    checklistStatus.allCompleted = completedCount === 4;

    const { getUserAchievements, ACHIEVEMENTS } = require('./utils/achievements');
    const userAchievements = await getUserAchievements(userId);

    res.json({
      profile,
      baubles: baublesData,
      hasPaintbrush,
      checklist: checklistStatus,
      user: req.session.user,
      achievements: userAchievements,
      allAchievements: ACHIEVEMENTS
    });
  } catch (err) {
    console.error('Failed to fetch user profile via web:', err);
    res.status(500).json({ error: 'Failed to fetch user profile' });
  }
});

app.post('/api/user/profile', express.json(), async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const userId = req.session.user.id;
  const { bio, bannerColor, customDisplayName, bannerUrl, private: isPrivate, showBaubles, dmOnRobbed } = req.body;

  try {
    const Profile = require('./models/profileSchema');
    const Bauble = require('./models/baubleSchema');

    // Check Paintbrush requirement if bannerColor or bannerUrl is changing
    let currentProfile = await Profile.findOne({ userId }).lean();
    const isBannerColorChanging = bannerColor && (!currentProfile || currentProfile.bannerColor !== bannerColor);
    const isBannerUrlChanging = bannerUrl !== undefined && (!currentProfile || currentProfile.bannerUrl !== bannerUrl);

    if (isBannerColorChanging || isBannerUrlChanging) {
      const baublesData = await Bauble.findOne({ userId }).lean();
      const hasPaintbrush = baublesData?.inventory ? baublesData.inventory.some(item => item.itemId === 'paintbrush' && item.quantity > 0) : false;
      if (!hasPaintbrush) {
        return res.status(403).json({ error: 'You need a Profile Paintbrush in your inventory to customize your profile banner!' });
      }
    }

    const updateData = {};
    if (bio !== undefined) updateData.bio = bio;
    if (bannerColor !== undefined) updateData.bannerColor = bannerColor;
    if (customDisplayName !== undefined) updateData.customDisplayName = customDisplayName;
    if (bannerUrl !== undefined) updateData.bannerUrl = bannerUrl;
    if (isPrivate !== undefined) updateData.private = isPrivate;
    if (showBaubles !== undefined) updateData.showBaubles = showBaubles;
    if (dmOnRobbed !== undefined) updateData.dmOnRobbed = dmOnRobbed;

    const profile = await Profile.findOneAndUpdate(
      { userId },
      { $set: updateData },
      { upsert: true, new: true }
    );

    res.json({
      success: true,
      profile
    });
  } catch (err) {
    console.error('Failed to save user profile via web:', err);
    res.status(500).json({ error: 'Failed to save user profile' });
  }
});

app.post('/api/user/daily', async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const userId = req.session.user.id;

  try {
    const Bauble = require('./models/baubleSchema');
    let baubleData = await Bauble.findOne({ userId });
    if (!baubleData) {
      baubleData = new Bauble({ userId, baubles: 0 });
      await baubleData.save();
    }

    const now = new Date();
    const lastClaimed = baubleData.dailyLastClaimed;
    const cooldownMs = 24 * 60 * 60 * 1000;
    const breakWindowMs = 48 * 60 * 60 * 1000;

    if (lastClaimed) {
      const diff = now.getTime() - lastClaimed.getTime();
      if (diff < cooldownMs) {
        const timeLeft = cooldownMs - diff;
        return res.status(400).json({ error: `Too early! Cooldown active for another ${webFormatTimeRemaining(timeLeft)}.` });
      }

      if (diff >= breakWindowMs) {
        baubleData.dailyStreak = 0;
      }
    }

    baubleData.dailyStreak = (baubleData.dailyStreak || 0) + 1;
    if (baubleData.dailyStreak > (baubleData.dailyMaxStreak || 0)) {
      baubleData.dailyMaxStreak = baubleData.dailyStreak;
    }

    const baseReward = Math.floor(Math.random() * 901) + 900;
    const streakBonus = Math.min((baubleData.dailyStreak - 1) * 20, 500);
    const totalReward = baseReward + streakBonus;

    baubleData.baubles = (baubleData.baubles || 0) + totalReward;
    baubleData.dailyLastClaimed = now;
    await baubleData.save();

    const rarity = getWebDailyRarity(baseReward);

    res.json({
      success: true,
      totalReward,
      baseReward,
      streakBonus,
      newBalance: baubleData.baubles,
      dailyStreak: baubleData.dailyStreak,
      rarity: `[${rarity.tier}] ${rarity.name}`
    });
  } catch (err) {
    console.error('Failed to claim daily via web:', err);
    res.status(500).json({ error: 'Failed to claim daily reward' });
  }
});

app.post('/api/user/checklist/claim', async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const userId = req.session.user.id;

  try {
    const Bauble = require('./models/baubleSchema');
    let baubleData = await Bauble.findOne({ userId });
    if (!baubleData) {
      baubleData = new Bauble({ userId, baubles: 0 });
      await baubleData.save();
    }

    const daily = webIsToday(baubleData.dailyLastClaimed);
    const work = webIsToday(baubleData.dailyWorkLastCompleted);
    const game = webIsToday(baubleData.dailyGameLastCompleted);
    const gamble = webIsToday(baubleData.dailyGambleLastCompleted);
    const claimed = webIsToday(baubleData.dailyTasksClaimedAt);

    let completedCount = 0;
    if (daily) completedCount++;
    if (work) completedCount++;
    if (game) completedCount++;
    if (gamble) completedCount++;

    if (claimed) {
      return res.status(400).json({ error: 'Checklist reward already claimed today!' });
    }
    if (completedCount < 4) {
      return res.status(400).json({ error: `Checklist incomplete! (${completedCount}/4 completed)` });
    }

    baubleData.baubles = (baubleData.baubles || 0) + 2000;
    if (!baubleData.inventory) baubleData.inventory = [];
    const mysteryBox = baubleData.inventory.find(item => item.itemId === 'mystery_box');
    if (mysteryBox) {
        mysteryBox.quantity += 1;
    } else {
        baubleData.inventory.push({ itemId: 'mystery_box', quantity: 1 });
    }
    baubleData.dailyTasksClaimedAt = new Date();
    await baubleData.save();

    res.json({
      success: true,
      newBalance: baubleData.baubles
    });
  } catch (err) {
    console.error('Failed to claim checklist via web:', err);
    res.status(500).json({ error: 'Failed to claim checklist' });
  }
});

app.post('/api/user/use-item', express.json(), async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const userId = req.session.user.id;
  const { itemId } = req.body;

  if (!['coffee', 'clover', 'mystery_box'].includes(itemId)) {
    return res.status(400).json({ error: 'Item cannot be used via web or invalid item ID.' });
  }

  try {
    const Bauble = require('./models/baubleSchema');
    let baubleData = await Bauble.findOne({ userId });
    if (!baubleData) {
      return res.status(400).json({ error: 'Profile not found.' });
    }

    const hasItem = baubleData.inventory && baubleData.inventory.some(i => i.itemId === itemId && i.quantity > 0);
    if (!hasItem) {
      return res.status(400).json({ error: 'You do not own this item.' });
    }

    const addInvItem = (data, id, qty = 1) => {
      if (!data.inventory) data.inventory = [];
      const existing = data.inventory.find(i => i.itemId === id);
      if (existing) existing.quantity += qty;
      else data.inventory.push({ itemId: id, quantity: qty });
    };

    const removeInvItem = (data, id, qty = 1) => {
      if (!data.inventory) return false;
      const idx = data.inventory.findIndex(i => i.itemId === id);
      if (idx === -1) return false;
      if (data.inventory[idx].quantity < qty) return false;
      data.inventory[idx].quantity -= qty;
      if (data.inventory[idx].quantity <= 0) data.inventory.splice(idx, 1);
      return true;
    };

    let useMsg = '';
    if (itemId === 'coffee') {
      removeInvItem(baubleData, 'coffee', 1);
      baubleData.coffeeExpiresAt = new Date(Date.now() + 1800000);
      useMsg = '☕ You drank the Energizing Coffee! Work and scavenge cooldowns reduced by 50% for 30 minutes.';
    } else if (itemId === 'clover') {
      removeInvItem(baubleData, 'clover', 1);
      baubleData.luckExpiresAt = new Date(Date.now() + 900000);
      useMsg = '🍀 You rubbed the Lucky Clover! Win rates boosted by +10% for 15 minutes.';
    } else if (itemId === 'mystery_box') {
      removeInvItem(baubleData, 'mystery_box', 1);
      const rng = Math.random();
      if (rng < 0.4) {
          const bonus = Math.floor(Math.random() * 301) + 100;
          baubleData.baubles += bonus;
          useMsg = `📦 You opened the Mystery Box and found 💰 ${bonus} Glimmering Baubles!`;
      } else if (rng < 0.6) {
          addInvItem(baubleData, 'coffee', 1);
          useMsg = '📦 You opened the Mystery Box and found ☕ Energizing Coffee!';
      } else if (rng < 0.8) {
          addInvItem(baubleData, 'clover', 1);
          useMsg = '📦 You opened the Mystery Box and found 🍀 Lucky Clover!';
      } else {
          addInvItem(baubleData, 'shield', 1);
          useMsg = '📦 You opened the Mystery Box and found 🛡️ Aegis Shield!';
      }
    }

    await baubleData.save();
    res.json({
      success: true,
      message: useMsg,
      newBalance: baubleData.baubles,
      inventory: baubleData.inventory
    });
  } catch (err) {
    console.error('Failed to use item via web:', err);
    res.status(500).json({ error: 'Failed to use item' });
  }
});

// --- Global Leaderboard API ---
app.get('/api/leaderboard', async (req, res) => {
  try {
    const Bauble = require('./models/baubleSchema');
    const { type } = req.query;

    let sortQuery = { baubles: -1 };
    let field = 'baubles';

    if (type === 'daily') {
      sortQuery = { dailyMaxStreak: -1 };
      field = 'dailyMaxStreak';
    } else if (type === 'coinflip') {
      sortQuery = { coinflipMaxStreak: -1 };
      field = 'coinflipMaxStreak';
    } else if (type === 'gamble') {
      sortQuery = { gambleMaxStreak: -1 };
      field = 'gambleMaxStreak';
    } else if (type === 'slots') {
      sortQuery = { slotsMaxStreak: -1 };
      field = 'slotsMaxStreak';
    } else if (type === 'blackjack') {
      sortQuery = { blackjackMaxStreak: -1 };
      field = 'blackjackMaxStreak';
    } else if (type === 'animebattle') {
      sortQuery = { animebattleMaxStreak: -1 };
      field = 'animebattleMaxStreak';
    }

    const leaderboardData = await Bauble.find()
      .sort(sortQuery)
      .limit(10)
      .exec();

    const result = await Promise.all(leaderboardData.map(async (entry, index) => {
      let username = 'Unknown User';
      let displayName = entry.userId;
      let avatarUrl = '';
      try {
        const user = await client.users.fetch(entry.userId);
        username = user.username;
        displayName = user.displayName || user.globalName || user.username;
        avatarUrl = user.displayAvatarURL({ dynamic: true, size: 128 });
      } catch (e) {
        // ignore and use fallback
      }
      return {
        rank: index + 1,
        userId: entry.userId,
        username,
        displayName,
        avatarUrl,
        value: entry[field] || 0
      };
    }));

    res.json(result);
  } catch (err) {
    console.error('Failed to fetch web global leaderboard:', err);
    res.status(500).json({ error: 'Failed to fetch global leaderboard' });
  }
});

// --- Global Family API ---
app.get('/api/family', async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const userId = req.session.user.id;

  try {
    const Family = require('./models/familySchema');
    let familyData = await Family.findOne({ userId });
    if (!familyData) {
      familyData = new Family({ userId });
      await familyData.save();
    }

    const resolveUser = async (id) => {
      if (!id) return null;
      try {
        const u = await client.users.fetch(id);
        return {
          userId: u.id,
          username: u.username,
          displayName: u.displayName || u.globalName || u.username,
          avatarUrl: u.displayAvatarURL({ dynamic: true, size: 128 })
        };
      } catch (e) {
        return {
          userId: id,
          username: `user_${id}`,
          displayName: `Unknown User (${id})`,
          avatarUrl: null
        };
      }
    };

    // Find siblings (sharing at least one parent, excluding self)
    let siblingIds = [];
    if (familyData.parents && familyData.parents.length > 0) {
      const siblingDocs = await Family.find({
        userId: { $ne: userId },
        parents: { $in: familyData.parents }
      }).lean();
      siblingIds = siblingDocs.map(d => d.userId);
    }

    const [
      spouse,
      parents,
      children,
      siblings,
      pendingSpouseProposal,
      pendingAdoptionProposals
    ] = await Promise.all([
      resolveUser(familyData.spouseId),
      Promise.all((familyData.parents || []).map(id => resolveUser(id))),
      Promise.all((familyData.children || []).map(id => resolveUser(id))),
      Promise.all(siblingIds.map(id => resolveUser(id))),
      resolveUser(familyData.pendingSpouseProposal),
      Promise.all((familyData.pendingAdoptionProposals || []).map(id => resolveUser(id)))
    ]);

    res.json({
      success: true,
      spouse,
      parents: parents.filter(Boolean),
      children: children.filter(Boolean),
      siblings: siblings.filter(Boolean),
      pendingSpouseProposal,
      pendingAdoptionProposals: pendingAdoptionProposals.filter(Boolean)
    });
  } catch (err) {
    console.error('Failed to fetch global family data:', err);
    res.status(500).json({ error: 'Failed to fetch family data' });
  }
});

app.post('/api/family/action', async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const userId = req.session.user.id;
  const { action, targetId } = req.body;

  try {
    const Family = require('./models/familySchema');
    
    // Helper to get or create family
    const getFamily = async (id) => {
      let f = await Family.findOne({ userId: id });
      if (!f) {
        f = new Family({ userId: id });
        await f.save();
      }
      return f;
    };

    const selfFamily = await getFamily(userId);

    if (action === 'propose') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      if (targetId === userId) return res.status(400).json({ error: 'You cannot marry yourself!' });
      
      const targetFamily = await getFamily(targetId);

      if (selfFamily.spouseId) return res.status(400).json({ error: 'You are already married! Divorce your current spouse first.' });
      if (targetFamily.spouseId) return res.status(400).json({ error: 'This person is already married! Don’t try to break their family.' });

      // Check if target has already proposed to sender - auto accept!
      if (selfFamily.pendingSpouseProposal === targetId) {
        selfFamily.spouseId = targetId;
        targetFamily.spouseId = userId;
        selfFamily.pendingSpouseProposal = null;
        targetFamily.pendingSpouseProposal = null;
        await selfFamily.save();
        await targetFamily.save();
        return res.json({ success: true, message: '🎉 Proposal accepted! You are now married.' });
      }

      targetFamily.pendingSpouseProposal = userId;
      await targetFamily.save();
      return res.json({ success: true, message: '💖 Marriage proposal sent successfully!' });
    }

    if (action === 'accept-marriage') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      if (selfFamily.pendingSpouseProposal !== targetId) return res.status(400).json({ error: 'No active proposal from this user.' });

      const targetFamily = await getFamily(targetId);
      if (selfFamily.spouseId || targetFamily.spouseId) {
        selfFamily.pendingSpouseProposal = null;
        await selfFamily.save();
        return res.status(400).json({ error: 'One of you has already married someone else!' });
      }

      selfFamily.spouseId = targetId;
      targetFamily.spouseId = userId;
      selfFamily.pendingSpouseProposal = null;
      targetFamily.pendingSpouseProposal = null;
      await selfFamily.save();
      await targetFamily.save();
      return res.json({ success: true, message: '🎉 Congratulations! You are now married.' });
    }

    if (action === 'decline-marriage') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      if (selfFamily.pendingSpouseProposal === targetId) {
        selfFamily.pendingSpouseProposal = null;
        await selfFamily.save();
      }
      return res.json({ success: true, message: 'Declined marriage proposal.' });
    }

    if (action === 'divorce') {
      if (!selfFamily.spouseId) return res.status(400).json({ error: 'You are not married!' });
      
      const exSpouseId = selfFamily.spouseId;
      const exFamily = await getFamily(exSpouseId);

      selfFamily.spouseId = null;
      exFamily.spouseId = null;
      await selfFamily.save();
      await exFamily.save();

      return res.json({ success: true, message: '💔 You are now divorced.' });
    }

    if (action === 'adopt') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      if (targetId === userId) return res.status(400).json({ error: 'You cannot adopt yourself!' });

      const childFamily = await getFamily(targetId);

      if (selfFamily.parents.includes(targetId)) return res.status(400).json({ error: 'You cannot adopt your parent!' });
      if (selfFamily.spouseId === targetId) return res.status(400).json({ error: 'You cannot adopt your spouse!' });
      if (childFamily.parents.length >= 2) return res.status(400).json({ error: 'This user already has the maximum of 2 parents!' });
      if (childFamily.pendingAdoptionProposals.includes(userId)) return res.status(400).json({ error: 'Adoption proposal is already pending.' });

      childFamily.pendingAdoptionProposals.push(userId);
      await childFamily.save();
      return res.json({ success: true, message: '👶 Adoption proposal sent successfully!' });
    }

    if (action === 'accept-adoption') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      if (!selfFamily.pendingAdoptionProposals.includes(targetId)) return res.status(400).json({ error: 'No active adoption proposal from this user.' });

      if (selfFamily.parents.length >= 2) {
        selfFamily.pendingAdoptionProposals = selfFamily.pendingAdoptionProposals.filter(id => id !== targetId);
        await selfFamily.save();
        return res.status(400).json({ error: 'You already have 2 parents!' });
      }

      const parentFamily = await getFamily(targetId);

      selfFamily.parents.push(targetId);
      if (!parentFamily.children.includes(userId)) {
        parentFamily.children.push(userId);
      }

      selfFamily.pendingAdoptionProposals = selfFamily.pendingAdoptionProposals.filter(id => id !== targetId);

      await selfFamily.save();
      await parentFamily.save();
      return res.json({ success: true, message: '🎉 You have been adopted!' });
    }

    if (action === 'decline-adoption') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      selfFamily.pendingAdoptionProposals = selfFamily.pendingAdoptionProposals.filter(id => id !== targetId);
      await selfFamily.save();
      return res.json({ success: true, message: 'Declined adoption proposal.' });
    }

    if (action === 'disown') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      if (!selfFamily.children.includes(targetId)) return res.status(400).json({ error: 'This user is not your child!' });

      const childFamily = await getFamily(targetId);

      selfFamily.children = selfFamily.children.filter(id => id !== targetId);
      childFamily.parents = childFamily.parents.filter(id => id !== userId);

      await selfFamily.save();
      await childFamily.save();
      return res.json({ success: true, message: '💔 You have disowned your child.' });
    }

    if (action === 'leave-family') {
      if (!targetId) return res.status(400).json({ error: 'Target ID required' });
      if (!selfFamily.parents.includes(targetId)) return res.status(400).json({ error: 'This user is not your parent!' });

      const parentFamily = await getFamily(targetId);

      selfFamily.parents = selfFamily.parents.filter(id => id !== targetId);
      parentFamily.children = parentFamily.children.filter(id => id !== userId);

      await selfFamily.save();
      await parentFamily.save();
      return res.json({ success: true, message: '🕊️ You have run away from your parent.' });
    }

    return res.status(400).json({ error: 'Invalid action' });
  } catch (err) {
    console.error('Failed to perform family action:', err);
    res.status(500).json({ error: 'Failed to perform action' });
  }
});

// --- Economy API ---
app.get('/api/economy-stats', async (req, res) => {
    try {
        const GlobalEconomy = require('./models/GlobalEconomy');
        const EconomyMetrics = require('./models/EconomyMetrics');
        const currentEco = await GlobalEconomy.findOne();
        const history = await EconomyMetrics.find().sort({ timestamp: -1 }).limit(30);
        res.json({
            current: currentEco || { currentMultiplier: 1.0, marketStatus: "⚖️ Stable Market", totalBaublesInCirculation: 0, activeUsersCount: 0 },
            history: history.reverse()
        });
    } catch (err) {
        console.error('Failed to fetch economy stats:', err);
        res.status(500).json({ error: 'Failed to fetch economy stats' });
    }
});

// --- Support API endpoints ---
app.get('/api/support/config', async (req, res) => {
  res.json({
    paypalClientId: process.env.PAYPAL_CLIENT_ID || '',
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || ''
  });
});

app.post('/api/support/create-order', express.json(), async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });

  const { amount, currency, gateway } = req.body;
  if (!amount || !currency || !gateway) {
    return res.status(400).json({ error: 'Amount, currency, and gateway are required' });
  }

  const numAmount = parseFloat(amount);
  if (isNaN(numAmount)) {
    return res.status(400).json({ error: 'Amount must be a number' });
  }

  // Enforce minimum limits (50 INR or 0.99 USD/EUR)
  if (currency === 'INR' && numAmount < 50) {
    return res.status(400).json({ error: 'Minimum financial support is ₹50' });
  }
  if ((currency === 'USD' || currency === 'EUR') && numAmount < 0.99) {
    return res.status(400).json({ error: 'Minimum financial support is $0.99 / €0.99' });
  }

  if (gateway === 'paypal') {
    try {
      const { createPayPalOrder } = require('./utils/paypal');
      const orderData = await createPayPalOrder(numAmount, currency);
      return res.json({
        orderId: orderData.id,
        amount: numAmount,
        currency: currency
      });
    } catch (err) {
      console.error('Failed to create PayPal support order:', err);
      return res.status(500).json({ error: err.message || 'Internal server error during PayPal support order creation.' });
    }
  }

  // Default to Razorpay
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const isSecretConfigured = keySecret && keySecret !== 'your_razorpay_key_secret_here';

  if (!keyId) {
    return res.status(500).json({ error: 'Razorpay billing credentials (RAZORPAY_KEY_ID) not configured on server.' });
  }

  const amountInPaise = Math.round(numAmount * 100);

  if (!isSecretConfigured) {
    return res.json({
      orderId: null,
      amount: amountInPaise,
      currency: currency,
      keyId: keyId
    });
  }

  try {
    const orderResponse = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64')
      },
      body: JSON.stringify({
        amount: amountInPaise,
        currency: currency,
        receipt: `support_receipt_${req.session.user.id}_${Date.now()}`
      })
    });

    if (!orderResponse.ok) {
      const errText = await orderResponse.text();
      console.error('[Razorpay Support Order Error] Raw response:', errText);
      return res.status(500).json({ error: 'Failed to create support order with Razorpay.' });
    }

    const orderData = await orderResponse.json();
    res.json({
      orderId: orderData.id,
      amount: orderData.amount,
      currency: orderData.currency,
      keyId: keyId
    });
  } catch (err) {
    console.error('Failed to create Razorpay support order:', err);
    res.status(500).json({ error: 'Internal server error during order creation.' });
  }
});

app.post('/api/support/verify-payment', express.json(), async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });

  const { gateway, amount, currency, note } = req.body;
  if (!gateway || !amount || !currency) {
    return res.status(400).json({ error: 'Missing gateway, amount, or currency for verification' });
  }

  let orderId = '';
  let paymentId = '';

  if (gateway === 'paypal') {
    const { paypal_order_id } = req.body;
    if (!paypal_order_id) {
      return res.status(400).json({ error: 'Missing PayPal order ID' });
    }
    try {
      const { capturePayPalOrder } = require('./utils/paypal');
      const captureData = await capturePayPalOrder(paypal_order_id);
      if (captureData.status !== 'COMPLETED') {
        return res.status(400).json({ error: `PayPal payment is not completed. Status: ${captureData.status}` });
      }
      orderId = paypal_order_id;
      paymentId = captureData.purchase_units[0].payments.captures[0].id;
    } catch (err) {
      console.error('Failed to capture PayPal support payment:', err);
      return res.status(500).json({ error: err.message || 'PayPal payment capture failed.' });
    }
  } else {
    // Razorpay
    const { razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;
    if (!razorpay_payment_id) {
      return res.status(400).json({ error: 'Missing payment details for verification' });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    const isSecretConfigured = keySecret && keySecret !== 'your_razorpay_key_secret_here';

    if (isSecretConfigured && razorpay_order_id && razorpay_signature) {
      const crypto = require('crypto');
      const generated_signature = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      if (generated_signature !== razorpay_signature) {
        return res.status(400).json({ error: 'Invalid payment signature. Verification failed.' });
      }
    }
    orderId = razorpay_order_id || '';
    paymentId = razorpay_payment_id;
  }

  try {
    const Donation = require('./models/donationSchema');
    const newDonation = new Donation({
      userId: req.session.user.id,
      amount: parseFloat(amount),
      currency: currency,
      gateway: gateway,
      paymentId: paymentId,
      note: note || ''
    });
    await newDonation.save();

    try {
      const { sendPaymentAlert } = require('./utils/webhookDispatcher');
      sendPaymentAlert({
        client,
        userId: req.session.user.id,
        gateway,
        paymentId,
        orderId: orderId || null,
        amount: parseFloat(amount),
        currency,
        isSupport: true,
        note: note || null
      }).catch(err => console.error('[Webhook Alert Error]', err));
    } catch (hookErr) {
      console.error('Failed to trigger webhook payment alert:', hookErr);
    }

    // Send DM to user notifying their support is verified
    try {
      const discordUser = await client.users.fetch(req.session.user.id).catch(() => null);
      if (discordUser) {
        await discordUser.send({
          content: `💖 **thank you so much!**\n\nyour support donation of **${currency.toUpperCase()} ${amount}** was successfully received! yuki and i are seriously so grateful for your support :'))\n\npeople like you genuinely keep this project running. thank you for being a part of my journey! 🥺💜`
        }).catch(dmErr => console.warn(`Failed to send donation DM to user ${req.session.user.id}:`, dmErr));
      }
    } catch (dmErr) {
      console.error('Error sending DM on donation:', dmErr);
    }

    return res.json({ success: true, message: '🎉 Thank you so much for your financial support!' });
  } catch (err) {
    console.error('Failed to save donation:', err);
    return res.status(500).json({ error: 'Failed to record donation' });
  }
});

// ─── Top.gg Vote Webhook ──────────────────────────────────────────────────────
// Webhook URL in Top.gg: http://168.144.148.157:4000/api/topgg/vote
// Top.gg's new webhook UI has no Authorization field, so we accept all POSTs
// to this endpoint and log the source IP for visibility.
const Vote   = require('./models/voteSchema');
const Bauble = require('./models/baubleSchema');

function getRandomVoteItem() {
    const roll = Math.random() * 100;
    if (roll < 5) {
        // Rare/Epic pool (5%)
        const items = ['shield', 'rabbits_feet', 'golden_fish', 'treasure_chest', 'ancient_artifact', 't_rex_skull'];
        return items[Math.floor(Math.random() * items.length)];
    } else if (roll < 20) {
        // Uncommon pool (15%)
        const items = ['clover', 'padlock', 'fossil_shell', 'ancient_bone'];
        return items[Math.floor(Math.random() * items.length)];
    } else {
        // Common pool (80%)
        const items = ['broken_keyboard', 'rotten_banana', 'fish', 'adoption_papers', 'coffee', 'ring_silver', 'mystery_box'];
        return items[Math.floor(Math.random() * items.length)];
    }
}

function buildVoteRewards(voteData, isWeekend = false) {
    const streak = (voteData.voteStreak || 0) + 1;
    const total  = (voteData.totalVotes || 0) + 1;

    let baubles = 1000; // Boosted base baubles
    const bonusItems = [];
    let titleUnlock  = null;

    // Streak multiplier: +25% per consecutive vote, capped at 8×
    const streakMult = Math.min(1 + (streak - 1) * 0.25, 8);
    baubles = Math.round(baubles * streakMult);

    // Apply weekend double baubles bonus
    const finalBaubles = isWeekend ? baubles * 2 : baubles;

    // ── Random Item Drop Chance ──────────────────────────────────────────────
    // 50% chance on weekdays, 100% chance (guaranteed) on weekends!
    const itemDropChance = isWeekend ? 1.0 : 0.50;
    if (Math.random() < itemDropChance) {
        bonusItems.push({ itemId: getRandomVoteItem(), quantity: 1 });
    }

    // ── Milestone Rewards ────────────────────────────────────────────────────
    if (streak === 7) {
        bonusItems.push({ itemId: 'luck_potion', quantity: 1 });
        bonusItems.push({ itemId: 'mystery_box', quantity: 1 });
        baubles += 2500;
    } else if (streak === 30) {
        bonusItems.push({ itemId: 'mystery_box', quantity: 5 });
        bonusItems.push({ itemId: 'crown', quantity: 1 });
        baubles += 15000;
        titleUnlock = '🗳️ Loyal Voter';
    } else if (streak === 100) {
        bonusItems.push({ itemId: 'paintbrush', quantity: 3 });
        bonusItems.push({ itemId: 'mystery_box', quantity: 10 });
        baubles += 50000;
        titleUnlock = '🏅 Top Supporter';
    } else if (streak === 365) {
        bonusItems.push({ itemId: 'crown', quantity: 3 });
        bonusItems.push({ itemId: 'paintbrush', quantity: 5 });
        baubles += 250000;
        titleUnlock = '👑 Immortal Voter';
    }

    // First vote ever — welcome gift
    if (total === 1) {
        bonusItems.push({ itemId: 'mystery_box', quantity: 2 });
        baubles += 1000;
    }

    // Every 50th total vote — jackpot drop
    if (total % 50 === 0) {
        bonusItems.push({ itemId: 'mystery_box', quantity: 3 });
        baubles += 5000;
        titleUnlock = '🌌 Milestone Voter';
    }

    return { baubles: finalBaubles, bonusItems, titleUnlock, streakMult, streak, total };
}

app.post('/api/topgg/vote', express.json(), async (req, res) => {
    const sourceIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';

    // Log the full raw body so we can see exactly what Top.gg sends
    console.log(`[Top.gg] Raw body from ${sourceIp}:`, JSON.stringify(req.body));

    // Top.gg NEW format: { type: 'vote.create'|'webhook.test', data: { user: { id, platform_id, name, avatar_url }, ... } }
    // Top.gg OLD format: { user: '<discord_id>', type: 'upvote'|'test', isWeekend: bool }
    const body = req.body || {};
    const type = body.type || body.event || 'upvote';

    let userId, isWeekend;
    if (body.data && body.data.user) {
        // New format — platform_id is the actual Discord user ID
        userId    = body.data.user.platform_id || body.data.user.id;
        isWeekend = false; // new format doesn't send weekend flag
    } else {
        // Old format fallback
        userId    = body.user || body.userId;
        isWeekend = body.isWeekend ?? body.is_weekend ?? false;
    }

    console.log(`[Top.gg] Parsed — user=${userId} | type=${type} | weekend=${isWeekend}`);

    // type can be 'upvote', 'test', or 'webhook.test' — treat all as real for verification
    if (!userId) { console.warn('[Top.gg] Rejected: missing userId in body'); return res.sendStatus(400); }

    console.log(`[Top.gg] Vote received from user ${userId} | weekend=${isWeekend} | type=${type}`);

    try {
        // ── 1. Load / upsert vote record ──────────────────────────────────────
        let voteData = await Vote.findOne({ userId }) || new Vote({ userId });

        // Reset streak if they missed their window (> 24h since last vote)
        const now      = new Date();
        const lastVote = voteData.lastVotedAt;
        const hoursSinceLast = lastVote ? (now - lastVote) / (1000 * 60 * 60) : Infinity;

        if (hoursSinceLast > 24) {
            voteData.voteStreak = 0; // missed the window — streak resets
        }

        // ── 2. Compute rewards ────────────────────────────────────────────────
        const { baubles, bonusItems, titleUnlock, streakMult, streak, total } = buildVoteRewards(voteData, isWeekend);

        // ── 3. Update vote record ─────────────────────────────────────────────
        voteData.totalVotes  = total;
        voteData.voteStreak  = streak;
        voteData.maxVoteStreak = Math.max(voteData.maxVoteStreak || 0, streak);
        voteData.lastVotedAt = now;
        // Next vote available in 12 hours (top.gg's cooldown)
        voteData.nextVoteAt  = new Date(now.getTime() + 12 * 60 * 60 * 1000);
        if (isWeekend) voteData.weekendVotes = (voteData.weekendVotes || 0) + 1;
        await voteData.save();

        // ── 4. Award baubles ──────────────────────────────────────────────────
        const baubleData = await Bauble.findOneAndUpdate(
            { userId },
            { $inc: { baubles: baubles } },
            { upsert: true, new: true }
        );

        // ── 5. Award bonus items ──────────────────────────────────────────────
        for (const item of bonusItems) {
            const existing = baubleData.inventory?.find(i => i.itemId === item.itemId);
            if (existing) {
                await Bauble.updateOne(
                    { userId, 'inventory.itemId': item.itemId },
                    { $inc: { 'inventory.$.quantity': item.quantity } }
                );
            } else {
                await Bauble.updateOne(
                    { userId },
                    { $push: { inventory: { itemId: item.itemId, quantity: item.quantity } } }
                );
            }
        }

        // ── 6. Unlock title milestone ─────────────────────────────────────────
        if (titleUnlock) {
            await Bauble.updateOne(
                { userId, titles: { $ne: titleUnlock } },
                { $push: { titles: titleUnlock } }
            );
        }

        // ── 7. Send DM to the voter ───────────────────────────────────────────
        try {
            const user = await client.users.fetch(userId).catch(() => null);
            if (!user) throw new Error('User not fetchable');

            const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

            const BOT_AVATAR = client.user.displayAvatarURL({ size: 128 });
            const VOTE_URL   = 'https://top.gg/bot/1357752347643609198/vote';
            const REVIEW_URL = 'https://top.gg/bot/1357752347643609198#reviews';

            // ── Visual streak bar (10 segments) ──────────────────────────────
            const filled   = Math.min(streak, 10);
            const empty    = Math.max(0, 10 - filled);
            const streakBar = '🟪'.repeat(filled) + '⬛'.repeat(empty);

            // ── Next-vote timestamp ───────────────────────────────────────────
            const nextVoteEpoch = Math.floor((Date.now() + 12 * 60 * 60 * 1000) / 1000);

            // ── Per-scenario dynamic text ─────────────────────────────────────
            const isFirstVote     = total === 1;
            const isMilestone     = [7, 30, 100].includes(streak);
            const isRoundedTotal  = total % 50 === 0 && total > 0;
            const shouldAskReview = total >= 3 && !voteData.reviewConfirmed && !voteData.reviewPrompted;

            // Pick title & description based on context (priority order)
            let embedTitle, embedDescription, embedColor;

            if (isFirstVote) {
                embedColor       = 0xA855F7; // purple — first time magic
                embedTitle       = '🎉 Your very first vote — welcome to the club!';
                embedDescription = [
                    `Hey **${user.username}** 👋`,
                    ``,
                    `You just voted for **Nishanka** on Top.gg for the first time, and honestly? It means a lot. This bot is built by one person in a hostel room — every single vote genuinely helps us show up in search results and reach more servers.`,
                    ``,
                    `As a welcome gift, a **Mystery Box** has been dropped into your inventory. Open it in-server with \`/open mystery_box\`!`,
                    ``,
                    `Come back every **12 hours** to keep your vote streak growing — the rewards scale up the longer you keep it alive. 🔥`,
                ].join('\n');
            } else if (isWeekend && isMilestone) {
                embedColor       = 0xFF6B6B; // hot red — weekend + milestone
                embedTitle       = `🌟 WEEKEND MILESTONE — Streak ${streak}!`;
                embedDescription = [
                    `**${user.username}**, you hit streak **${streak}** on a weekend.`,
                    ``,
                    `That's two things to celebrate at once — you've been showing up consistently *and* you picked the best time to do it. Weekend votes are worth **double baubles**, and you just hit a milestone on top of that.`,
                    ``,
                    `Your bonus items have been added. Check \`/inventory\` to see what dropped.`,
                ].join('\n');
            } else if (isMilestone) {
                embedColor       = 0xF59E0B; // gold — milestone
                const milestoneLines = {
                    7:   [`You've voted 7 days in a row.`, `A week of showing up — that's not nothing. A **Luck Potion** has been added to your inventory to say thanks.`],
                    30:  [`Thirty consecutive votes.`, `You've literally been here every single day for a month. We don't take that for granted. **2× Mystery Boxes** and the **"🗳️ Loyal Voter"** title are yours now.`],
                    100: [`One hundred votes in a row.`, `Bro. We don't even have words for this. A **Paintbrush** (normally shop-only) just landed in your inventory, and you've earned the **"🏅 Top Supporter"** title. You're part of the reason this bot still runs. Thank you.`],
                };
                const [line1, line2] = milestoneLines[streak];
                embedTitle       = `🏆 Streak ${streak} — Milestone!`;
                embedDescription = [
                    `**${user.username}** — ${line1}`,
                    ``,
                    line2,
                ].join('\n');
            } else if (isRoundedTotal) {
                embedColor       = 0x10B981; // emerald — round total
                embedTitle       = `💫 Vote #${total} — Jackpot Drop!`;
                embedDescription = [
                    `Every 50th vote gets a little extra something, and you just hit **vote #${total}**.`,
                    ``,
                    `A **Mystery Box** and bonus baubles have been added to your account. We see you out here. 👀`,
                ].join('\n');
            } else if (isWeekend) {
                embedColor       = 0xFF6B6B; // red — weekend hype
                embedTitle       = `🌟 Weekend Vote — Double Baubles!`;
                embedDescription = [
                    `Yo **${user.username}** — weekend votes hit different.`,
                    ``,
                    `Top.gg gives 2× weight to weekend votes, so we're matching that energy with **double baubles** on us. Nice timing. 😎`,
                ].join('\n');
            } else {
                // Standard vote — rotate between a few personalities so it never feels stale
                const standardMessages = [
                    {
                        title: '🗳️ Vote received — you\'re the best.',
                        desc:  `**${user.username}**, your vote just landed and your streak is growing.\n\nFun fact: Nishanka runs on one person's determination and your votes. That's genuinely the whole business model. We appreciate it. 💙`,
                    },
                    {
                        title: '🗳️ Another vote, another day of keeping us alive.',
                        desc:  `You voted. We noticed. The baubles are yours.\n\nSeriously though — **${user.username}**, votes like yours are how small indie bots get discovered. You're part of how this thing grows. Thank you.`,
                    },
                    {
                        title: '🗳️ There you are. We were waiting.',
                        desc:  `**${user.username}** voted for Nishanka and the streak lives on. 🔥\n\nYour baubles are in your wallet. Come back in 12 hours to keep the chain going.`,
                    },
                    {
                        title: '🗳️ Vote confirmed. Streak intact.',
                        desc:  `Clean. **${user.username}** kept the streak alive — and the rewards are stacking.\n\nThe higher your streak, the more baubles you get per vote (up to 8× base). Keep it up. 📈`,
                    },
                ];
                // Deterministic rotation based on total votes (not random — consistent per user)
                const msg = standardMessages[total % standardMessages.length];
                embedColor       = 0x5865F2; // blurple
                embedTitle       = msg.title;
                embedDescription = msg.desc;
            }

            // ── Build main embed ──────────────────────────────────────────────
            const embed = new EmbedBuilder()
                .setColor(embedColor)
                .setTitle(embedTitle)
                .setDescription(embedDescription)
                .setThumbnail(BOT_AVATAR)
                .addFields(
                    {
                        name: '💸 Rewards Added',
                        value: [
                            `> \`+${baubles.toLocaleString()} Baubles\`  ${isWeekend ? '*(2× weekend bonus)*' : streak > 1 ? `*(${streakMult.toFixed(2)}× streak)*` : ''}`,
                            ...bonusItems.map(i => `> \`+${i.quantity}× ${i.itemId.replace(/_/g, ' ')}\`  📦`),
                            titleUnlock ? `> 🏷️ **New title:** \`${titleUnlock}\`` : null,
                        ].filter(Boolean).join('\n'),
                        inline: false,
                    },
                    {
                        name: '⚡ Leveling XP Boost Activated!',
                        value: [
                            `> 🔥 **3× Chat XP** for the next **20 minutes**!`,
                            `> ⚡ **2× Chat XP** for the following **3 hours & 40 minutes**!`,
                            `*(Automatically active in all servers where Voting XP Boost is enabled by admins!)*`
                        ].join('\n'),
                        inline: false,
                    },
                    {
                        name: '🔥 Your Streak',
                        value: [
                            streakBar,
                            `**${streak}** vote${streak !== 1 ? 's' : ''} in a row  ·  **${total}** all-time`,
                        ].join('\n'),
                        inline: false,
                    },
                    {
                        name: '⏰ Vote Again',
                        value: `<t:${nextVoteEpoch}:R> · <t:${nextVoteEpoch}:t>`,
                        inline: false,
                    }
                )
                .setFooter({ text: 'Nishanka · indie-made, community-driven · /vote to check your status' })
                .setTimestamp();

            // ── Buttons ───────────────────────────────────────────────────────
            const voteBtn = new ButtonBuilder()
                .setLabel('🗳️ Vote Again (opens in 12h)')
                .setURL(VOTE_URL)
                .setStyle(ButtonStyle.Link);

            const components = [new ActionRowBuilder().addComponents(voteBtn)];

            // ── Review ask (only shown to users who've voted 3+ times and haven't been prompted) ──
            if (shouldAskReview) {
                await Vote.updateOne({ userId }, { $set: { reviewPrompted: true } });

                embed.addFields({
                    name: '⭐ One small favour',
                    value: [
                        `You've voted **${total} times** — which tells us you actually like having Nishanka around. 💙`,
                        ``,
                        `If you have 30 seconds, leaving a review on Top.gg is one of the most impactful things you can do for a small indie bot. Real people read those before inviting a bot.`,
                        ``,
                        `After you leave one, use \`/vote\` → **"I just left a review!"** to claim **+5,000 Baubles, 3× Mystery Boxes, and the "⭐ Critic" title!**`,
                    ].join('\n'),
                    inline: false,
                });

                const reviewBtn = new ButtonBuilder()
                    .setLabel('⭐ Write a Review on Top.gg')
                    .setURL(REVIEW_URL)
                    .setStyle(ButtonStyle.Link);

                components.push(new ActionRowBuilder().addComponents(reviewBtn));
            }

            await user.send({ embeds: [embed], components }).catch(err => {
                console.warn(`[Top.gg] Could not DM user ${userId} (DMs probably closed):`, err.message);
            });

        } catch (dmErr) {
            console.error('[Top.gg] Failed to send vote DM:', dmErr.message);
        }

        return res.sendStatus(200);
    } catch (err) {
        console.error('[Top.gg] Vote webhook error:', err);
        return res.sendStatus(500);
    }
});

const PORT = process.env.BOT_PORT || 4000;

app.listen(PORT, () => {
  console.log(`🌐 Bot Internal API running on port ${PORT}`);
});

// ─── Login ────────────────────────────────────────────────────────────────────
const discordReadyTimeout = setTimeout(() => {
    if (!client.isReady()) {
        console.error('Discord gateway ready timeout after 45 seconds');
        client.destroy();
        process.exit(1);
    }
}, 45_000);

client.once('clientReady', () => {
    clearTimeout(discordReadyTimeout);
    try {
        fs.writeFileSync(readyFilePath, `${process.pid}\n`, 'utf8');
    } catch (err) {
        console.error('Failed to write bot.ready file:', err.message);
    }
});

client.login(process.env.TOKEN).catch(err => {
    clearTimeout(discordReadyTimeout);
    console.error('❌ Discord login failed:', err.message);
    process.exit(1);
});
