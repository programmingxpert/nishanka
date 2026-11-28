import dev.lavalink.youtube.*;
import dev.lavalink.youtube.clients.Tv;
import dev.lavalink.youtube.clients.skeleton.Client;
import com.sedmelluq.discord.lavaplayer.player.*;
import com.sedmelluq.discord.lavaplayer.format.StandardAudioDataFormats;
import com.sedmelluq.discord.lavaplayer.track.*;
import com.sedmelluq.discord.lavaplayer.player.event.AudioEventAdapter;
import com.sedmelluq.discord.lavaplayer.tools.FriendlyException;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

// Decode actual high-quality audio using the installed plugin. TrackStart and
// the plugin's legacy /youtube/stream endpoint cannot validate SABR playback.
class ProbeYouTubeQuality {
    static Properties read(Path file) throws Exception {
        Properties properties = new Properties();
        try (var reader = Files.newBufferedReader(file)) { properties.load(reader); }
        return properties;
    }
    public static void main(String[] args) {
        try { run(args); }
        catch (Throwable error) {
            // Never expose OAuth credentials, signed media URLs, or HTTP payloads.
            System.err.println("High-quality source probe failed (" + error.getClass().getSimpleName() + ")");
            System.exit(1);
        }
    }
    static void run(String[] args) throws Throwable {
        int seconds = Integer.getInteger("nishanka.probeSeconds", 30);
        if (seconds < 1 || seconds > 300) throw new IllegalArgumentException();
        int requiredFrames = seconds * 50;
        Path root = Path.of(args[0]);
        var auth = read(root.resolve("lavalink/youtube.env"));
        var cipher = read(root.resolve("lavalink/cipher.env"));
        Client client = new Tv();
        var source = new YoutubeAudioSourceManager(new YoutubeSourceOptions().setRemoteCipher(
            "http://127.0.0.1:8001", cipher.getProperty("CIPHER_PASSWORD"), "Nishanka-quality-probe"), client);
        source.useOauth2(auth.getProperty("YOUTUBE_OAUTH_REFRESH_TOKEN"), true);
        var manager = new DefaultAudioPlayerManager();
        manager.registerSourceManager(source);
        manager.getConfiguration().setOutputFormat(StandardAudioDataFormats.DISCORD_PCM_S16_LE);
        try {
            for (String id : Arrays.copyOfRange(args, 1, args.length)) {
                try (var http = source.getInterface()) {
                    http.getContext().setAttribute(Client.OAUTH_CLIENT_ATTRIBUTE, true);
                    var format = client.loadFormats(source, http, id).getBestFormat();
                    if (format.getItag() != 251 || format.getAudioChannels() != 2) {
                        System.err.println("Source selected a lower-quality format for " + id);
                        throw new IllegalStateException();
                    }
                    System.out.println("SOURCE " + id + ": Opus, stereo, itag=" + format.getItag()
                        + ", reported bitrate=" + format.getBitrate() + " bps, SABR=" + format.isSabr());
                }
                var player = manager.createPlayer();
                var failed = new AtomicBoolean(false);
                player.addListener(new AudioEventAdapter() {
                    public void onTrackException(AudioPlayer p, AudioTrack t, FriendlyException e) { failed.set(true); }
                });
                var track = source.buildAudioTrack(new AudioTrackInfo("Probe", "Probe", 300000, id, false,
                    "https://www.youtube.com/watch?v=" + id));
                int frames = 0;
                long bytes = 0, nonzero = 0;
                long start = System.nanoTime();
                try {
                    player.playTrack(track);
                    while (frames < requiredFrames && !failed.get() && System.nanoTime() - start < TimeUnit.SECONDS.toNanos(45)) {
                        var frame = player.provide(10, TimeUnit.SECONDS);
                        if (frame == null || frame.isTerminator()) break;
                        frames++;
                        byte[] data = frame.getData();
                        bytes += data.length;
                        for (byte sample : data) if (sample != 0) nonzero++;
                    }
                    if (failed.get() || frames < requiredFrames || bytes < requiredFrames * 3840L || nonzero == 0) {
                        System.err.println("Incomplete decoded audio for " + id + ": " + frames + " frames");
                        throw new IllegalStateException();
                    }
                    System.out.println("DECODED " + id + ": " + seconds + " seconds, 48000 Hz stereo PCM, " + bytes + " bytes");
                } finally { player.destroy(); }
            }
        } finally { manager.shutdown(); }
    }
}
