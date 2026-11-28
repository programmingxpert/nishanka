function nodeScore(node, preferred) {
    const stats = node.stats || {};
    const cores = Math.max(1, stats.cpu?.cores || 1);
    const load = Math.max(stats.cpu?.systemLoad || 0, stats.cpu?.lavalinkLoad || 0);
    const frames = stats.frameStats || {};
    const recentFailure = Date.now() - (node.lastMusicFailure || 0) < 300000;
    return (stats.playingPlayers || 0) / cores + load * 100
        + Math.max(0, frames.deficit || 0) + Math.max(0, frames.nulled || 0) * 2
        + (recentFailure ? 1000 : 0) - (node.name === preferred ? 25 : 0);
}

function selectMusicNode(nodes, preferred = process.env.LAVALINK_MUSIC_NODE || 'node-2') {
    // Only use the private node for songs after deployment has verified playback.
    return [...nodes].filter(n => n.connected && (n.name !== 'node-1' || preferred === 'node-1'))
        .sort((a, b) => nodeScore(a, preferred) - nodeScore(b, preferred))[0];
}

function musicMigrationStrategy(player, nodes) {
    const localSource = player.current?.info?.isTTS || player.current?.info?.isRadioGarden;
    return selectMusicNode(nodes, localSource ? 'node-1' : undefined);
}

function createMusicConnection(riffy, options, preferredNodeName = process.env.LAVALINK_MUSIC_NODE || 'node-2') {
    const existingPlayer = riffy.players.get(options.guildId);
    if (existingPlayer) return existingPlayer;
    const primaryNode = preferredNodeName === 'node-1' && riffy.nodeMap.get('node-1')?.connected
        ? riffy.nodeMap.get('node-1') : selectMusicNode(riffy.nodeMap.values(), preferredNodeName);

    if (primaryNode?.connected) {
        const player = riffy.createPlayer(primaryNode, options);
        console.log(`Music player ${options.guildId} selected ${primaryNode.name}`);
        return player;
    }

    throw new Error('No playback-capable music server is connected. Please try again shortly.');
}

module.exports = { createMusicConnection, selectMusicNode, musicMigrationStrategy };

