import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.jar.*;
import javax.tools.*;

// Overlay the upstream TV sign-in fix on the upstream SABR snapshot. Both
// inputs are pinned in setup-youtube-plugin.sh; no credentials enter this build.
class BuildYouTubePlugin {
    public static void main(String[] args) throws Exception {
        Path build = Path.of(args[0]);
        Path base = build.resolve("youtube-base.jar");
        Path classes = build.resolve("classes");
        Files.createDirectories(classes);
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("Java compiler module is required");
        List<String> jars = new ArrayList<>();
        jars.add(base.toString());
        try (var files = Files.list(build.resolve("BOOT-INF/lib"))) {
            files.filter(p -> p.toString().endsWith(".jar")).forEach(p -> jars.add(p.toString()));
        }
        try (var manager = compiler.getStandardFileManager(null, null, null)) {
            var sources = manager.getJavaFileObjects(build.resolve("Tv.java").toFile());
            boolean ok = compiler.getTask(null, manager, null,
                List.of("--release", "8", "-classpath", String.join(File.pathSeparator, jars), "-d", classes.toString()),
                null, sources).call();
            if (!ok) throw new IllegalStateException("TV compatibility patch compilation failed");
        }
        String replacement = "dev/lavalink/youtube/clients/Tv.class";
        boolean replaced = false;
        try (var input = new JarInputStream(Files.newInputStream(base));
             var output = new JarOutputStream(Files.newOutputStream(Path.of(args[1])), input.getManifest())) {
            JarEntry entry;
            while ((entry = input.getNextJarEntry()) != null) {
                output.putNextEntry(new JarEntry(entry.getName()));
                if (entry.getName().equals(replacement)) {
                    Files.copy(classes.resolve(replacement), output);
                    replaced = true;
                } else input.transferTo(output);
                output.closeEntry();
            }
        }
        if (!replaced) throw new IllegalStateException("Upstream jar did not contain the expected TV client");
        System.out.println("Built pinned SABR plugin with upstream TV compatibility fix");
    }
}
