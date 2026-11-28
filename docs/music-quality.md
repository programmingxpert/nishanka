# Music quality and recovery

New music players use the private cloud node after deployment verifies playback
and 30 seconds of decoded stereo Opus audio from each of three songs. If that node is unavailable, connected
backups are scored using active streams per CPU core, CPU load, missing/silent
frames, and recent failures. Deployment tests private playback first, then
Serenetia and Millo. A private node that fails validation is excluded for songs.

Disconnected players migrate through Riffy's existing migration API, preserving
track, position, volume, filters, and queue. Track stalls get one migration attempt
per two minutes before the ordinary skip behavior. Live broadcasts restart at the
live edge. Late events from an old node are ignored after migration.

Audio defaults to balanced with neutral EQ and unity volume, preserving the source.
`-audio bass` emphasizes low end by cutting mids/highs instead of boosting bass.
This is intentionally quieter: Lavaplayer clips inside its equalizer, before
post-EQ volume compensation can repair it. `-audio flat` also uses neutral EQ.
These are tone choices, not a way to recover missing detail from a compressed source.

`-audio quality` raises the current voice channel to the server's allowed maximum
bitrate, without lowering an existing setting or changing the tone. Both the bot
and the requester need Manage Channels. The configured DJ role is also respected.
The command changes the channel setting for everyone in that channel.
Slash equivalent: `/music audio profile:quality` (or balanced/bass/flat).

The private Lavalink uses Opus quality 10, HIGH resampling, a 1-second sending
buffer and a 10-second track buffer. Those settings do not change third-party
Lavalink servers. Private YouTube playback uses saved device OAuth and a private
stream resolver, plus the pinned SABR plugin with its TV compatibility fix. This
allows audio-only Opus streams instead of the legacy muxed AAC fallback. Source
bitrate and Discord voice bitrate remain limits on audible quality; this is not lossless.
