const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { stationId, searchStations, getStation, getStreamUrl } = require('../utils/radioGarden');
const radio = require('../commands/music/radio');
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test('station links accept share parameters but reject other hosts and city links', () => {
    assert.equal(stationId('https://radio.garden/listen/radio-paradise/RotRqcsC?foo=bar'), 'RotRqcsC');
    assert.equal(stationId('RotRqcsC'), 'RotRqcsC');
    assert.equal(stationId('radio paradise'), null);
    assert.throws(() => stationId('https://example.com/listen/foo/RotRqcsC'));
    assert.throws(() => stationId('https://radio.garden/visit/paris/B7DS4V1m'));
});

test('search only returns channels and encodes the query', async () => {
    global.fetch = async url => {
        assert.ok(url.endsWith('q=rock%20%26%20roll'));
        return Response.json({ hits: { hits: [
            { _source: { type: 'place', page: { title: 'City' } } },
            { _source: { type: 'channel', page: { title: 'Station', url: '/listen/station/RotRqcsC' } } },
        ] } });
    };
    assert.deepEqual((await searchStations('rock & roll')).map(s => s.id), ['RotRqcsC']);
});

test('missing stations and failed API requests give controlled errors', async () => {
    global.fetch = async () => Response.json({ hits: { hits: [] } });
    await assert.rejects(getStation('missing station'), /No radio stations/);
    global.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(searchStations('test'), /unavailable/);
});

test('stream redirects are resolved without downloading the live broadcast', async () => {
    global.fetch = async (url, options) => {
        assert.equal(options.redirect, 'manual');
        assert.ok(url.includes('/RotRqcsC/channel.mp3'));
        return new Response('', { status: 302, headers: { location: 'https://stream.example/radio' } });
    };
    assert.equal(await getStreamUrl('RotRqcsC'), 'https://stream.example/radio');
    global.fetch = async () => new Response('', { status: 302, headers: { location: 'file:///secret' } });
    await assert.rejects(getStreamUrl('RotRqcsC'), /Unsupported/);
});

test('play requires a voice channel before any network requests', async () => {
    global.fetch = async () => { throw new Error('Should not fetch'); };
    let reply;
    await radio.executePrefix({ member: {}, reply: async value => { reply = value; } }, ['radio', 'paradise']);
    assert.match(reply, /Join a voice channel/);
});

test('radio queues behind existing music and preserves live station metadata', async () => {
    global.fetch = async url => url.includes('/listen/')
        ? new Response('', { status: 302, headers: { location: 'https://stream.example/radio' } })
        : Response.json({ data: { title: 'Test station', place: { title: 'London' }, country: { title: 'UK' } } });
    let added;
    const player = { voiceChannel: 'voice', playing: true, node: {}, queue: { add: track => { added = track; } },
        play: () => { throw new Error('Must not interrupt music'); } };
    const context = { guild: { id: 'guild', members: { me: {} } }, channel: { id: 'text' }, author: { id: 'user' },
        member: { voice: { channel: { id: 'voice', permissionsFor: () => ({ has: () => true }) } } },
        client: { activePlayers: new Map(), riffy: { players: new Map([['guild', player]]),
            resolve: async ({ query }) => {
                assert.equal(query, 'https://stream.example/radio');
                return { tracks: [{ track: 'encoded', info: {} }] };
            } } }, reply: async () => {} };
    await radio.executePrefix(context, ['play', 'RotRqcsC']);
    assert.equal(added.info.isRadioGarden, true);
    assert.equal(added.info.stream, true);
    assert.equal(added.info.title, 'Test station');
    assert.equal(added.info.requester.id, 'user');
});
