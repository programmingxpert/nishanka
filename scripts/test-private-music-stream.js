const path = require('path');
const { spawnSync } = require('child_process');
const root = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env'), override: true });

async function run() {
    if (process.platform !== 'linux' || !['127.0.0.1', 'localhost'].includes(process.env.LAVALINK_HOST)) {
        throw new Error('Run this probe on the private Linux music server');
    }
    // Optional loopback port allows validation of an isolated candidate node.
    const port = process.argv[2] || process.env.LAVALINK_PORT || '2333';
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid probe port');
    const base = `http://${process.env.LAVALINK_HOST}:${port}`;
    const headers = { Authorization: process.env.LAVALINK_PASSWORD };
    const info = await fetch(`${base}/v4/info`, { headers, signal: AbortSignal.timeout(15000) }).then(r => r.json());
    const version = info.plugins?.find(p => p.name === 'youtube-plugin')?.version;
    if (version !== '02f536d9ac05b4bb0f91dedc19f964f30fc18559') throw new Error('The running node has not loaded the high-quality source');
    const ids = [];
    for (const query of ['closer chainsmokers', 'night dancer imase', 'diet mountain dew lana del rey']) {
        const response = await fetch(`${base}/v4/loadtracks?identifier=${encodeURIComponent(`ytmsearch:${query}`)}`,
            { headers, signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`Search failed: HTTP ${response.status}`);
        const track = (await response.json()).data?.[0];
        if (!/^[\w-]{11}$/.test(track?.info?.identifier || '')) throw new Error(`No result for ${query}`);
        ids.push(track.info.identifier);
    }
    const plugin = path.join(root, 'lavalink', 'plugins', `youtube-plugin-${version}.jar`);
    const libs = path.join(root, 'lavalink', 'quality-build', 'BOOT-INF', 'lib', '*');
    const result = spawnSync('java', ['-Xmx256M',
        `-Dlogback.configurationFile=${path.join(root, 'lavalink', 'probe-logback.xml')}`,
        '-cp', `${plugin}:${libs}`, path.join(root, 'scripts', 'ProbeYouTubeQuality.java'), root, ...ids],
    { stdio: 'inherit', timeout: 150000 });
    if (result.error || result.status !== 0) throw new Error('High-quality YouTube decoding did not pass');
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
