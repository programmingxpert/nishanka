const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectMusicNode, musicMigrationStrategy } = require('../utils/musicConnection');
const { applyMusicProfile } = require('../utils/musicAudio');
const { installRiffyPlaybackPatch, installRiffyNodePatch } = require('../utils/riffyPlaybackPatch');

const node = (name, playingPlayers = 1) => ({ name, connected: true, stats: { playingPlayers, cpu: { cores: 4 } } });
test('music routing rejects private YouTube node and penalizes recently failing nodes', () => {
    const local = node('node-1'); const backup = node('node-2'); const busy = node('node-3', 1000);
    assert.equal(selectMusicNode([local, backup, busy], 'node-2'), backup);
    backup.lastMusicFailure = Date.now();
    assert.equal(selectMusicNode([local, backup, busy], 'node-2'), busy);
    assert.equal(selectMusicNode([local], 'node-2'), undefined);
    assert.equal(musicMigrationStrategy({ current: { info: { sourceName: 'youtube' } } }, [local]), undefined);
    assert.equal(musicMigrationStrategy({ current: { info: { isTTS: true } } }, [local]), local);
});

test('bass uses cuts instead of clipping-prone boosts and preserves other filters', async () => {
    let data;
    const player = { guildId: 'g', filters: { volume: 1, equalizer: [], timescale: { speed: 1.1 } },
        node: { rest: { updatePlayer: async value => { data = value.data; } } } };
    await applyMusicProfile(player, 'bass');
    assert.equal(data.filters.equalizer.length, 15);
    assert.ok(data.filters.equalizer.every(b => b.gain <= 0));
    assert.ok(data.filters.equalizer[1].gain > data.filters.equalizer[8].gain);
    assert.equal(data.filters.timescale.speed, 1.1);
    await applyMusicProfile(player, 'flat');
    assert.ok(data.filters.equalizer.every(b => b.gain === 0));
    assert.equal(player.musicProfile, 'flat');
    player.node.rest.updatePlayer = async () => { throw Error('offline'); };
    await assert.rejects(applyMusicProfile(player, 'bass'), /offline/);
    assert.equal(player.musicProfile, 'flat');
});

test('default balanced profile leaves the source tone and level unchanged', async () => {
    let data;
    const player = { guildId: 'g', filters: { equalizer: [{ band: 1, gain: 0.18 }], volume: 0.8 },
        node: { rest: { updatePlayer: async value => { data = value.data; } } } };
    await applyMusicProfile(player);
    assert.equal(data.filters.volume, 1);
    assert.ok(data.filters.equalizer.every(b => b.gain === 0));
});

test('stall recovery migrates without skipping or consuming the queue', async () => {
    class Player { trackStuck() { this.stop(); } moveTo() {} }
    installRiffyPlaybackPatch(Player);
    const p = new Player(); const old = node('node-3'); const next = node('node-2');
    p.node = old; p.current = { info: {} }; p.queue = ['next song'];
    p.stop = () => assert.fail('Unexpected skip');
    let migrated = false;
    p.riffy = { nodeMap: new Map([['old', old], ['next', next]]), emit() {}, migrate: async (player, target) => {
        assert.equal(player, p); assert.equal(target, next); migrated = true;
    } };
    await p.trackStuck(p, p.current, {});
    assert.ok(migrated); assert.deepEqual(p.queue, ['next song']);
});

test('late events from a departed node cannot stop the new player', () => {
    class Node { message() { this.delivered = true; } }
    installRiffyNodePatch(Node);
    const old = new Node(); const next = new Node();
    const player = { node: next };
    old.riffy = next.riffy = { players: new Map([['g', player]]) };
    const event = JSON.stringify({ op: 'event', guildId: 'g', type: 'TrackEndEvent', reason: 'stopped' });
    old.message(event); assert.equal(old.delivered, undefined);
    next.message(event); assert.equal(next.delivered, true);
});

test('real Riffy exports support both patches', () => {
    const { Player, Node } = require('riffy');
    assert.equal(typeof Player.prototype.moveTo, 'function');
    assert.equal(typeof Node.prototype.message, 'function');
});

test('first playback applies balanced once and keeps the handshake race fixed', async () => {
    class Player { moveTo() {} trackStuck() {} }
    installRiffyPlaybackPatch(Player);
    const p = new Player(); const requests = [];
    Object.assign(p, { guildId: 'g', connected: false, connection: { isReady: true, resolve: async () => {} },
        filters: {}, queue: [{ track: 'one', info: {} }, { track: 'two', info: {} }],
        node: { rest: { updatePlayer: async request => {
            requests.push(request.data);
            if (request.data.track) assert.equal(p.current.track, request.data.track.encoded);
        } } } });
    await p.play(); await p.play();
    assert.equal(requests.filter(r => r.filters).length, 1);
    assert.equal(requests.filter(r => r.track).length, 2);
    assert.equal(p.musicProfile, 'balanced');
});

test('migrating live radio starts at live edge rather than seeking', async () => {
    class Player { moveTo() { assert.equal(this.position, 0); return this; } trackStuck() {} }
    installRiffyPlaybackPatch(Player);
    const p = new Player(); p.current = { info: { stream: true } }; p.position = 100000;
    await p.moveTo({});
});
