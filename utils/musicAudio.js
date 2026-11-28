const PROFILES = {
    balanced: { volume: 0.9, equalizer: [{ band: 0, gain: 0.06 }, { band: 1, gain: 0.08 }, { band: 2, gain: 0.04 }] },
    bass: { volume: 0.8, equalizer: [{ band: 0, gain: 0.16 }, { band: 1, gain: 0.18 }, { band: 2, gain: 0.10 }, { band: 3, gain: 0.04 }] },
    flat: { volume: 1, equalizer: [] },
};

async function applyMusicProfile(player, profile = 'balanced') {
    const preset = PROFILES[profile];
    if (!preset) throw new Error('Choose balanced, bass, or flat.');
    const equalizer = Array.from({ length: 15 }, (_, band) => ({ band, gain: preset.equalizer.find(b => b.band === band)?.gain || 0 }));
    const { player: ignored, ...filters } = player.filters;
    const updated = { ...filters, volume: preset.volume, equalizer };
    await player.node.rest.updatePlayer({ guildId: player.guildId, data: { filters: updated } });
    player.filters.volume = preset.volume;
    player.filters.equalizer = equalizer;
    player.musicProfile = profile;
}

module.exports = { applyMusicProfile };
