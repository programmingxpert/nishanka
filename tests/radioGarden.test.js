const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { stationId, searchStations, getStation, getStreamUrl, matchPlaces, createStationDirectory } = require('../utils/radioGarden');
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

test('station playback requires voice after place lookup', async () => {
    global.fetch = async url => {
        assert.ok(url.endsWith('/places'));
        return Response.json({ data: { list: [] } });
    };
    let reply;
    await radio.executePrefix({ member: {}, reply: async value => { reply = value; } }, ['radio', 'paradise']);
    assert.match(reply, /Join a voice channel/);
});

test('place matching handles city, country, whitespace, accents and ambiguity', () => {
    const places = [
        { id: 'Tokyo123', title: 'Tokyo', country: 'Japan' },
        { id: 'Osaka123', title: 'Osaka', country: 'Japan' },
        { id: 'Paris123', title: 'Paris', country: 'France' },
        { id: 'Paris456', title: 'Paris', country: 'United States' },
        { id: 'SaoPaulo', title: 'Sao Paulo', country: 'Brazil' },
    ];
    assert.equal(matchPlaces(places, 'tokyo').kind, 'city');
    assert.equal(matchPlaces(places, ' TOKYO, Japan, ').places[0].id, 'Tokyo123');
    assert.equal(matchPlaces(places, 'japan').places.length, 2);
    assert.equal(matchPlaces(places, 'japan').kind, 'country');
    assert.equal(matchPlaces(places, 'Paris').kind, 'ambiguous');
    assert.equal(matchPlaces(places, 'Paris, France').places.length, 1);
    assert.equal(matchPlaces(places, 'Tokyo, France'), null);
    assert.equal(matchPlaces(places, 'not a place'), null);
});

test('country pagination reaches every city and station without search truncation', async () => {
    let requests = 0;
    global.fetch = async url => {
        requests++;
        const offset = url.includes('City0001') ? 0 : 17;
        const items = Array.from({ length: 17 }, (_, i) => ({ page: {
            type: 'channel', title: `Station ${offset + i}`,
            url: `/listen/station/${String(offset + i).padStart(8, '0')}`,
        } }));
        return Response.json({ data: { content: [{ items }] } });
    };
    const directory = createStationDirectory({ kind: 'country', title: 'Japan', places: [
        { id: 'City0001', title: 'A', country: 'Japan' },
        { id: 'City0002', title: 'B', country: 'Japan' },
    ] });
    const pages = [];
    for (let i = 0; i < 4; i++) pages.push(await directory.page(i));
    assert.equal(pages.flatMap(p => p.stations).length, 34);
    assert.equal(pages[3].hasNext, false);
    assert.equal(pages[3].total, 34);
    assert.equal(requests, 2);
    assert.equal((await directory.page(0)).stations[0].title, 'Station 0');
    assert.equal(requests, 2);
});

test('failed city fetch remains retryable instead of silently omitting stations', async () => {
    const directory = createStationDirectory({ kind: 'city', title: 'Tokyo', places: [{ id: 'Tokyo123', title: 'Tokyo', country: 'Japan' }] });
    global.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(directory.page(0), /unavailable/);
    global.fetch = async () => Response.json({ data: { content: [{ items: [{ page: {
        type: 'channel', title: 'Tokyo FM', url: '/listen/tokyo/TokyoFM1',
    } }] }] } });
    assert.equal((await directory.page(0)).stations[0].title, 'Tokyo FM');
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
