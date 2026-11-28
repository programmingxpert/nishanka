function installRiffyPlaybackPatch(Player) {
    if (Player.prototype.__nishankaPlaybackPatched) return;

    Object.defineProperty(Player.prototype, '__nishankaPlaybackPatched', {
        value: true,
    });

    const originalMove = Player.prototype.moveTo;
    Player.prototype.moveTo = async function moveTo(node) {
        // A live broadcast has no seek position on the destination server.
        if (this.current?.info?.stream) this.position = 0;
        return originalMove.call(this, node);
    };
    const originalStuck = Player.prototype.trackStuck;
    Player.prototype.trackStuck = async function trackStuck(player, track, payload) {
        if (this.migrating) return;
        const { musicMigrationStrategy } = require('./musicConnection');
        const nodes = [...this.riffy.nodeMap.values()].filter(node => node !== this.node);
        const destination = musicMigrationStrategy(this, nodes);
        if (!destination || Date.now() - (this.lastMusicRecovery || 0) < 120000) {
            return originalStuck.call(this, player, track, payload);
        }
        this.lastMusicRecovery = Date.now();
        this.node.lastMusicFailure = Date.now();
        this.riffy.emit('trackStuck', player, track, payload);
        try {
            await this.riffy.migrate(this, destination);
        } catch (error) {
            console.error('Music stall recovery failed:', error.message);
            if (this.current === track) this.stop();
        }
    };

    Player.prototype.play = async function play() {
        await this.connection.resolve();

        // Some Lavalink nodes only send playerUpdate.connected after receiving
        // the first track. Waiting for that event here creates a deadlock.
        // `playerUpdate.connected` may remain false until the first track is
        // submitted. Discord voice credentials are the reliable precondition.
        if (!this.connection?.isReady) {
            throw new Error('The Lavalink voice connection is not ready.');
        }
        if (!this.queue.length) {
            throw new Error(`Unable to play for guild ${this.guildId}: the queue is empty.`);
        }

        if (!this.musicProfile && !this.queue[0]?.info?.isTTS) {
            await require('./musicAudio').applyMusicProfile(this);
        }

        const queuedTrack = this.queue.shift();
        let track = queuedTrack;

        if (!track.track) track = await track.resolve(this.riffy);
        if (!track?.track) {
            this.queue.unshift(queuedTrack);
            throw new Error('Lavalink could not resolve the queued track.');
        }

        const previousState = {
            current: this.current,
            playing: this.playing,
            paused: this.paused,
            position: this.position,
        };

        // Lavalink can emit TrackStart before the PATCH response reaches Riffy.
        // Publish the selected track first so that event handlers never see null.
        this.current = track;
        this.playing = true;
        this.paused = false;
        this.position = 0;

        try {
            await this.node.rest.updatePlayer({
                guildId: this.guildId,
                data: { track: { encoded: track.track } },
            });
        } catch (error) {
            this.queue.unshift(track);
            this.current = previousState.current;
            this.playing = previousState.playing;
            this.paused = previousState.paused;
            this.position = previousState.position;
            throw error;
        }
        return this;
    };
}

function installRiffyNodePatch(Node) {
    if (Node.prototype.__nishankaNodePatched) return;
    Object.defineProperty(Node.prototype, '__nishankaNodePatched', { value: true });
    const message = Node.prototype.message;
    Node.prototype.message = function receive(raw) {
        const buffer = Array.isArray(raw) ? Buffer.concat(raw) : raw instanceof ArrayBuffer ? Buffer.from(raw) : raw;
        const payload = JSON.parse(buffer.toString());
        const player = this.riffy.players.get(payload.guildId);
        // A departing node may deliver delayed events after a player has moved.
        if (player && player.node !== this) return;
        if (player?.migrating && payload.type === 'TrackEndEvent'
            && ['cleanup', 'stopped'].includes(payload.reason?.toLowerCase())) return;
        return message.call(this, raw);
    };
}

module.exports = { installRiffyPlaybackPatch, installRiffyNodePatch };
