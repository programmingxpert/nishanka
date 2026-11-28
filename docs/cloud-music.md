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
The installer pins Deno, yt-cipher, ejs, and the YouTube plugin revisions. The resolver
handles current YouTube player scripts. Reference: https://github.com/kikkia/yt-cipher

`setup-youtube-plugin.sh` installs the upstream experimental SABR snapshot
`02f536d9ac05b4bb0f91dedc19f964f30fc18559`, overlaying only `Tv.class` compiled
from upstream TV compatibility fix `b33460b38ad13b5cd07da75e46444397cf0ea2df`.
Both inputs are public pinned upstream code. The build uses the installed Lavalink
libraries and Java's compiler module. The installer verifies its cached jar checksum
and rebuilds when inputs change. Always use this installer: downloading the unpatched
SABR snapshot alone loses the authenticated TV fix.

SABR restores access to audio-only Opus (itag 251) instead of the legacy muxed
AAC fallback. It remains experimental upstream; distant seeking is a known area
to retest before exposing new seek controls. The older `/youtube/stream` route
does not support SABR; validation uses the installed plugin's decoder directly.

YouTube rejects anonymous playback from this cloud IP. The installed source plugin
supports official device OAuth with the TV client. Its maintainers warn about
account termination risk and recommend a separate account. Authentication may
still be rejected; it is not a guarantee of source access or uninterrupted audio.
Reference: https://github.com/lavalink-devs/youtube-source#using-oauth-tokens

On the cloud server:

1. Run `node scripts/configure-youtube-auth.js start` and complete the official device sign-in.
2. Run `node scripts/configure-youtube-auth.js status`, then `save`.
3. Run `bash scripts/setup-local-lavalink.sh`. This restores the private token on restart,
   probes private playback and decodes 30 seconds of stereo Opus from each of three songs, and selects
   node-1 only if both checks pass. It falls back to public nodes on source failure.
4. Restart the bot with `pm2 restart nishanka --update-env` after successful selection.

Tokens remain in the ignored cloud-only `lavalink/youtube.env` file with mode 0600.
The helper never prints tokens. Upstream may log tokens in the private systemd
journal; do not publish its raw logs. Deployment failure excerpts filter token lines.
Backups remain configured until private playback is verified and can recover an
outage. Radio/direct HTTP sources do not require YouTube authentication.

The quality probe checks the running plugin version, resolves three song searches,
requires stereo itag 251, and decodes nonzero 48 kHz PCM using the installed patched
jar. Logs include reported source bitrate, not credentials. Optional argument 2334
allows checking an isolated candidate on cloud loopback before deploying it.
This does not establish a Discord voice session or verify listener-side quality.
Final verification must include listening in voice and checking for dropped frames.
