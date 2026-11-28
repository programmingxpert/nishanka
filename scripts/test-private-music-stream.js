const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), override: true });

// This checks real source bytes, independently of Lavalink's TrackStart event.
// It does not establish Discord voice or prove end-to-end audible playback.
async function run() {
    const host = process.env.LAVALINK_HOST;
    if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('This probe requires the private cloud node');
    const base = `http://${host}:${process.env.LAVALINK_PORT || 2333}`;
    const headers = { Authorization: process.env.LAVALINK_PASSWORD };
    for (const query of ['closer chainsmokers', 'night dancer imase', 'diet mountain dew lana del rey']) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30000);
        const options = { headers, signal: controller.signal };
        try {
            const search = await fetch(`${base}/v4/loadtracks?identifier=${encodeURIComponent(`ytmsearch:${query}`)}`, options);
            if (!search.ok) throw new Error(`Search failed: HTTP ${search.status}`);
            const track = (await search.json()).data?.[0];
            if (!track?.info?.identifier) throw new Error(`No result for ${query}`);
            const response = await fetch(`${base}/youtube/stream/${encodeURIComponent(track.info.identifier)}`, options);
            if (!response.ok) throw new Error(`Audio stream failed: HTTP ${response.status}`);
            const reader = response.body.getReader();
            const chunks = [];
            let bytes = 0;
            try {
                while (bytes < 512 * 1024) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    chunks.push(Buffer.from(value));
                    bytes += value.length;
                }
            } finally {
                await reader.cancel();
            }
            const data = Buffer.concat(chunks);
            const opus = data.includes(Buffer.from('OpusHead'));
            const aac = data.includes(Buffer.from('mp4a'));
            if (bytes < 512 * 1024 || (!opus && !aac)) {
                throw new Error(`Missing audio data for ${track.info.title}`);
            }
            console.log(`Private source passed: ${track.info.title} (${opus ? 'Opus' : 'AAC'}, ${bytes} bytes)`);
        } finally {
            clearTimeout(timeout);
            controller.abort();
        }
    }
}

run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
