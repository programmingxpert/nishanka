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

function normalizePlace(value) {
    return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

let placesCache;
let placesPending;
async function getPlaces() {
    if (placesCache?.expires > Date.now()) return placesCache.list;
    if (!placesPending) {
        placesPending = json('/ara/content/places').then(result => {
            if (!Array.isArray(result.data?.list)) throw new Error('Radio Garden place directory is unavailable.');
            placesCache = { list: result.data.list, expires: Date.now() + 600000 };
            return placesCache.list;
        }).finally(() => { placesPending = null; });
    }
    return placesPending;
}

function matchPlaces(places, query) {
    const parts = query.split(',').map(normalizePlace).filter(Boolean);
    const country = parts.length === 1 ? places.filter(p => normalizePlace(p.country) === parts[0]) : [];
    if (country.length) return { kind: 'country', title: country[0].country, places: country };
    const cities = places.filter(p => normalizePlace(p.title) === parts[0]
        && (parts.length === 1 || normalizePlace(p.country) === parts[1]));
    if (!cities.length || parts.length > 2) return null;
    return { kind: cities.length === 1 ? 'city' : 'ambiguous',
        title: cities.length === 1 ? `${cities[0].title}, ${cities[0].country}` : cities[0].title, places: cities };
}

// Load cities only as pages are requested, keeping large countries affordable.
function createStationDirectory(match) {
    const places = [...match.places].sort((a, b) => a.title.localeCompare(b.title) || a.country.localeCompare(b.country));
    const stations = [];
    const seen = new Set();
    let nextPlace = 0;
    return { kind: match.kind, title: match.title,
        async page(index, size = 10) {
            while (stations.length <= (index + 1) * size && nextPlace < places.length) {
                const place = places[nextPlace];
                const result = await json(`/ara/content/page/${encodeURIComponent(place.id)}/channels`);
                if (!Array.isArray(result.data?.content)) throw new Error(`Could not load stations in ${place.title}. Try again.`);
                for (const block of result.data.content) {
                    for (const item of block.items || []) {
                        const page = item.page;
                        if (page?.type !== 'channel' || !page.url || !page.title) continue;
                        const id = stationId(`https://radio.garden${page.url}`);
                        if (!id || seen.has(id)) continue;
                        seen.add(id);
                        stations.push({ ...page, id, subtitle: `${place.title}, ${place.country}` });
                    }
                }
                nextPlace++;
            }
            return { stations: stations.slice(index * size, (index + 1) * size),
                hasNext: stations.length > (index + 1) * size || nextPlace < places.length,
                total: nextPlace === places.length ? stations.length : null };
        },
    };
}

async function findPlaceDirectory(query) {
    if (/^https?:\/\//i.test(query)) return null;
    const match = matchPlaces(await getPlaces(), query);
    return match ? createStationDirectory(match) : null;
}

module.exports = { stationId, searchStations, getStation, getStreamUrl, matchPlaces, createStationDirectory, findPlaceDirectory };
