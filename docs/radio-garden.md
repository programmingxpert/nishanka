# Radio Garden

Live station discovery and playback using the unofficial API described at
https://github.com/jonasrmichel/radio-garden-openapi. No API key is needed.

- `-radio search radio paradise` lists stations, locations, links, and IDs.
- `-radio Tokyo` or `-radio Tokyo, Japan` queues the first station listed in that city.
- `-radio Japan` opens all stations listed in Japan, with page arrows and a station picker.
- `-radio search Tokyo` lets you pick a station in Tokyo instead of playing the first one.
- Cities with the same name in multiple places open a picker; add the country to narrow it down.
- `-radio play RotRqcsC` queues a specific station.
- `-radio radio paradise` queues the first station search result.
- `-radio play https://radio.garden/listen/radio-paradise/RotRqcsC` accepts station links.
- `/music radio action:search query:radio paradise` and `action:play` are the slash equivalents.

Join a voice channel to play. Stations join the existing music queue; live
broadcasts continue until skipped or stopped. Use the existing pause, resume,
skip, queue, and stop commands. Station search does not require voice.

The selected Lavalink node must enable its HTTP source (already enabled in the
bundled configuration). A station can be offline, region restricted, or use a
format unsupported by the selected node. Failed radio stations do not trigger
song-search fallback. This unofficial API may change without notice.

Register slash commands with `npm run deploy` after deploying the new command.
Place browsers expire after ten minutes. Country pages load city directories as
needed, so they are not limited to the API's station search results. Counts reflect
directory listings, not a guarantee that every broadcaster is online.
Run focused checks with `node --test tests/radioGarden.test.js`.
