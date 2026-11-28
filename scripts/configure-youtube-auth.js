// Run on the cloud host. Never print OAuth tokens or put them in the repository.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
    if (process.platform !== 'linux') throw new Error('Run this helper on the cloud music server, not your PC.');
    const action = process.argv[2];
    if (!['start', 'status', 'save'].includes(action)) throw new Error('Choose start, status, or save.');
    const request = async (method, body) => {
        const response = await fetch('http://127.0.0.1:2333/youtube', {
            method, headers: { Authorization: process.env.LAVALINK_PASSWORD, 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`Cloud YouTube authentication request failed (${response.status}).`);
        return response.status === 204 ? null : response.json();
    };
    if (action === 'start') {
        const existing = await request('GET');
        if (existing.refreshToken) {
            console.log('An account is already linked. Run status or save before starting another sign-in.');
            return;
        }
        await request('POST', { refreshToken: null, skipInitialization: false });
        const log = execFileSync('journalctl', ['-u', 'nishanka-lavalink', '--since', '2 minutes ago', '--no-pager'], { encoding: 'utf8' });
        const match = [...log.matchAll(/OAUTH INTEGRATION: To give youtube-source access to your account, go to (https:\/\/\S+) and enter code ([A-Z0-9-]+)/g)].pop();
        if (!match) throw new Error('No device sign-in code received. Source authorization may be unavailable.');
        console.log(`Sign in at ${match[1]} with code ${match[2]}. Use a separate account, not your primary account.`);
        return;
    }
    const { refreshToken } = await request('GET');
    if (!refreshToken) {
        console.log('Not authenticated. Complete the device sign-in first.');
        process.exitCode = 2;
        return;
    }
    if (action === 'save') {
        if (/[\r\n"'\s]/.test(refreshToken)) throw new Error('Unexpected token format; refusing to save.');
        const target = path.join(__dirname, '..', 'lavalink', 'youtube.env');
        fs.writeFileSync(target, `YOUTUBE_OAUTH_REFRESH_TOKEN=${refreshToken}\n`, { mode: 0o600 });
        fs.chmodSync(target, 0o600);
        console.log('Cloud authentication saved privately. Run the private playback probe before switching music to node-1.');
    } else console.log('YouTube account linked. Playback verification is still required.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
