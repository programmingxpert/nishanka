const PROFILES = {
    // Lavaplayer's equalizer clamps samples internally. Reducing the output
    // volume cannot repair clipping already caused by positive EQ gains.
    balanced: { volume: 1, equalizer: [] },
    // Preserve bass relative to the mids/highs using cuts, never positive boosts.
    bass: { volume: 1, equalizer: Array.from({ length: 15 }, (_, band) => ({
        band, gain: [-0.035, -0.035, -0.045, -0.065][band] ?? -0.10,
    })) },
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
