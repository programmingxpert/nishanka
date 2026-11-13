const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const radio = require('../commands/music/radio');
const originalFetch = global.fetch;
after(() => { global.fetch = originalFetch; });
global.fetch = async url => {
    if (url.endsWith('/places')) return Response.json({ data: { list: [{ id: 'Tokyo123', title: 'Tokyo', country: 'Japan' }] } });
    if (url.endsWith('/channels')) return Response.json({ data: { content: [{ items: Array.from({ length: 12 }, (_, i) => ({ page: {
        title: `Station ${i}`, type: 'channel', url: `/listen/station/${String(i).padStart(8, '0')}`,
    } })) }] } });
    if (url.includes('/listen/')) return new Response('', { status: 302, headers: { location: 'https://example.com/live' } });
    assert.ok(url.endsWith('/channel/00000000'));
    return Response.json({ data: { title: 'Station 0', place: { title: 'Tokyo' }, country: { title: 'Japan' } } });
};

test('country browser works outside voice, paginates, restricts controls and expires', async () => {
    const handlers = {};
    let payload;
    const message = { createMessageComponentCollector: () => ({ on: (event, fn) => { handlers[event] = fn; } }),
        edit: async value => { payload = value; } };
    await radio.executePrefix({ author: { id: 'owner' }, member: {}, reply: async value => { payload = value; return message; } }, ['Japan']);
    assert.equal(payload.components[0].components[0].options.length, 10);
    const next = { user: { id: 'owner' }, customId: 'radio_next', deferUpdate: async () => {}, editReply: async value => { payload = value; } };
    await handlers.collect(next);
    assert.equal(payload.components[0].components[0].options.length, 2);
    assert.equal(payload.components[1].components[1].data.disabled, true);
    let denied;
    await handlers.collect({ user: { id: 'someone' }, reply: async value => { denied = value; } });
    assert.equal(denied.ephemeral, true);
    handlers.end();
    assert.deepEqual(payload.components, []);
});

test('city and city-country inputs queue a station from that place', async () => {
    for (const query of [['tokyo'], ['Tokyo,', 'Japan,']]) {
        let queued;
        const player = { voiceChannel: 'voice', playing: true, node: {}, queue: { add: value => { queued = value; } } };
        const context = { author: { id: 'owner' }, guild: { id: 'guild', members: { me: {} } }, channel: { id: 'text' },
            member: { voice: { channel: { id: 'voice', permissionsFor: () => ({ has: () => true }) } } },
            client: { activePlayers: new Map(), riffy: { players: new Map([['guild', player]]),
                resolve: async () => ({ tracks: [{ track: 'encoded', info: {} }] }) } }, reply: async () => {} };
        await radio.executePrefix(context, query);
        assert.equal(queued.info.title, 'Station 0');
        assert.equal(queued.info.author, 'Tokyo, Japan');
    }
});
