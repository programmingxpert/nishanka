# Private cloud music

The music service runs on the existing AWS EC2 host, not the developer's PC.
It is private to Nishanka, but shares the host's CPU and memory with the bot.
It binds to 127.0.0.1 on that cloud host; no public Lavalink port is opened.
Systemd starts and restarts it automatically. Opus quality is 10, resampling HIGH,
with 10 seconds of track buffering. The current 2 GiB host suits modest concurrency;
many simultaneous voice channels would need a larger or separate cloud machine.

`nishanka-cipher` runs the upstream yt-cipher resolver on cloud loopback port 8001,
with one worker and a 384 MiB memory ceiling. Its API password is generated in the
ignored `lavalink/cipher.env` (0600). Deno is isolated from the bot's Node dependencies.
The installer pins Deno, yt-cipher, ejs, and the YouTube plugin revision. The plugin
revision includes the authenticated TV client fix; the resolver handles current
YouTube player scripts. Reference: https://github.com/kikkia/yt-cipher

YouTube rejects anonymous playback from this cloud IP. The installed source plugin
supports official device OAuth with the TV client. Its maintainers warn about
account termination risk and recommend a separate account. Authentication may
still be rejected; it is not a guarantee of source access or uninterrupted audio.
Reference: https://github.com/lavalink-devs/youtube-source#using-oauth-tokens

On the cloud server:

1. Run `node scripts/configure-youtube-auth.js start` and complete the official device sign-in.
2. Run `node scripts/configure-youtube-auth.js status`, then `save`.
3. Run `bash scripts/setup-local-lavalink.sh`. This restores the private token on restart,
   probes private playback plus actual source bytes from three songs, and selects
   node-1 only if both checks pass. It falls back to public nodes on source failure.
4. Restart the bot with `pm2 restart nishanka --update-env` after successful selection.

Tokens remain in the ignored cloud-only `lavalink/youtube.env` file with mode 0600.
The helper never prints tokens. Upstream may log tokens in the private systemd
journal; do not publish its raw logs. Deployment failure excerpts filter token lines.
Backups remain configured until private playback is verified and can recover an
outage. Radio/direct HTTP sources do not require YouTube authentication.

Tests without a Discord voice session verify source loading, not audible quality.
Final verification must include listening in voice and checking for dropped frames.
