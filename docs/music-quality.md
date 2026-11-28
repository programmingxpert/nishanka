# Music quality and recovery

Music selects connected public nodes using active streams per CPU core, CPU load,
missing/silent frames, and recent failures. The preferred node is a tie-break bias,
not an unconditional choice. The private node is excluded for YouTube because its
source is blocked. Deployment probes Serenetia before Millo.

Disconnected players migrate through Riffy's existing migration API, preserving
track, position, volume, filters, and queue. Track stalls get one migration attempt
per two minutes before the ordinary skip behavior. Live broadcasts restart at the
live edge. Late events from an old node are ignored after migration.

Audio defaults to balanced: a small bass lift with reduced filter volume for
headroom. `-audio bass` adds more low end, and `-audio flat` removes that EQ.
These are tone choices, not a way to recover missing detail from a compressed source.

`-audio quality` raises the current voice channel to the server's allowed maximum
bitrate, without lowering an existing setting or changing the tone. Both the bot
and the requester need Manage Channels. The configured DJ role is also respected.
The command changes the channel setting for everyone in that channel.
Slash equivalent: `/music audio profile:quality` (or balanced/bass/flat).

The private Lavalink uses Opus quality 10, HIGH resampling, a 1-second sending
buffer and a 10-second track buffer. Those settings do not change third-party
Lavalink servers. YouTube songs still depend on those shared services; fully
controlled, consistent encoding requires a private service with working source
access. Source bitrate and Discord voice bitrate remain limits on audible quality.
