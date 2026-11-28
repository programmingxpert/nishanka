const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyMusicProfile } = require('../utils/musicAudio');

// Reference model of Lavaplayer's 48 kHz equalizer, including its INTERNAL
// hard clamp. Exercises actual waveform peaks rather than just preset numbers.
// https://github.com/lavalink-devs/lavaplayer/blob/master/main/src/main/java/com/sedmelluq/discord/lavaplayer/filter/equalizer/Equalizer.java
const coefficients = [
    [0.99847546664, 0.00076226668143, 1.9984647656],
    [0.99756184654, 0.0012190767289, 1.9975344645],
    [0.99616261379, 0.0019186931041, 1.9960947369],
    [0.99391578543, 0.0030421072865, 1.9937449618],
    [0.99028307215, 0.0048584639242, 1.9898465702],
    [0.98485897264, 0.0075705136795, 1.9837962543],
    [0.97588512657, 0.012057436715, 1.9731772447],
    [0.96228521814, 0.018857390928, 1.9556164694],
    [0.94080933132, 0.029595334338, 1.9242054384],
    [0.90702059196, 0.046489704022, 1.8653476166],
    [0.85868004289, 0.070659978553, 1.7600401337],
    [0.78409610788, 0.10795194606, 1.5450725522],
    [0.68332861002, 0.15833569499, 1.1426447155],
    [0.55267518228, 0.22366240886, 0.40186190801],
    [0.41811888447, 0.29094055777, -0.70905944223],
];

function measure(filters, signal) {
    const history = coefficients.map(() => [0, 0, 0, 0]);
    const gains = coefficients.map((_, band) => filters.equalizer.find(b => b.band === band)?.gain || 0);
    let clipped = 0, peak = 0;
    for (let i = 0; i < 48000; i++) {
        const sample = signal(i / 48000);
        let result = sample * 0.25;
        coefficients.forEach(([beta, alpha, gamma], band) => {
            const [x1, x2, y1, y2] = history[band];
            const y = alpha * (sample - x2) + gamma * y1 - beta * y2;
            history[band] = [sample, x1, y, y1];
            result += y * gains[band];
        });
        if (Math.abs(result * 4) > 1) clipped++;
        peak = Math.max(peak, Math.abs(Math.max(-1, Math.min(1, result * 4)) * filters.volume));
    }
    return { clipped, peak };
}

async function preset(profile) {
    let result;
    await applyMusicProfile({ guildId: 'g', filters: {}, node: { rest: {
        updatePlayer: async ({ data }) => { result = data.filters; },
    } } }, profile);
    return result;
}

test('old bass preset clips internally despite lower output volume; new profiles avoid it on loud bass fixtures', async () => {
    const bass = t => 0.98 * Math.sin(2 * Math.PI * 60 * t);
    const old = { volume: 0.8, equalizer: [0.16, 0.18, 0.10, 0.04].map((gain, band) => ({ band, gain })) };
    assert.ok(measure(old, bass).clipped > 1000, 'fixture must expose the original distortion');
    for (const profile of ['balanced', 'bass', 'flat']) {
        const filters = await preset(profile);
        for (const signal of [bass, t => 0.7 * Math.sin(2 * Math.PI * 60 * t) + 0.25 * Math.sin(2 * Math.PI * 1000 * t)]) {
            assert.equal(measure(filters, signal).clipped, 0, `${profile} clipped the bass fixture`);
        }
    }
});
