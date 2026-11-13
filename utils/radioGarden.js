const BASE = 'https://radio.garden/api';
const ID = /^[A-Za-z0-9_-]{8}$/;

function stationId(input) {
    if (ID.test(input)) return input;
    if (!/^https?:\/\//i.test(input)) return null;
    const url = new URL(input);
    const match = url.pathname.match(/^\/listen\/[^/]+\/([A-Za-z0-9_-]{8})\/?$/);
    if (!['radio.garden', 'www.radio.garden'].includes(url.hostname) || !match) {
        throw new Error('Use a Radio Garden station link, not a city or another website.');
    }
    return match[1];
}

async function json(path) {
    const response = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Radio Garden is unavailable or the station no longer exists.');
    return response.json();
}

async function searchStations(query) {
    const result = await json(`/search?q=${encodeURIComponent(query)}`);
    return (result.hits?.hits || [])
        .filter(hit => hit._source?.type === 'channel')
        .map(hit => hit._source.page)
        .filter(page => page?.url && page.title)
        .slice(0, 10)
        .map(page => ({ ...page, id: stationId(`https://radio.garden${page.url}`) }));
}

async function getStation(query) {
    const id = stationId(query) || (await searchStations(query))[0]?.id;
    if (!id) throw new Error('No radio stations matched that search. Try a station name or a Radio Garden link.');
    const { data } = await json(`/ara/content/channel/${id}`);
    if (!data?.title) throw new Error('Radio Garden returned incomplete station details.');
    const url = data.url && stationId(`https://radio.garden${data.url}`) === id
        ? `https://radio.garden${data.url}` : `https://radio.garden/listen/station/${id}`;
    return { ...data, id, url };
}

// Resolve only the trusted directory redirect; never fetch a user-supplied URL.
async function getStreamUrl(id) {
    if (!ID.test(id)) throw new Error('Invalid station ID.');
    const response = await fetch(`${BASE}/ara/content/listen/${id}/channel.mp3`, {
        redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
        throw new Error('This station is not providing a playable stream right now.');
    }
    const url = new URL(location);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported station stream format.');
    return url.href;
}

module.exports = { stationId, searchStations, getStation, getStreamUrl };
