package dev.yarnpilot;

import static dev.yarnpilot.WorkError.check;
import static java.nio.charset.StandardCharsets.UTF_8;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import com.fasterxml.jackson.databind.ObjectMapper;

/** Only bundled scripts are executable. Remote shell arguments never contain user text. */
@Component
final class PilotClient {
    record Target(String mode, String host, int port, String user, String key, String root, String manager) {
        Target validate() {
            check("ssh".equals(mode) || "local".equals(mode), "BAD_MODE");
            check(root != null && root.length() <= 180 && root.matches("(/[a-zA-Z0-9_][a-zA-Z0-9_.-]*){2,12}"), "BAD_ROOT");
            check(manager != null && manager.matches("https?://[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}(:[0-9]{1,5})?"), "BAD_MANAGER");
            int managerPort = java.net.URI.create(manager).getPort();
            check(managerPort != 0 && managerPort <= 65535,"BAD_MANAGER");
            if (mode.equals("local")) return new Target(mode,"",0,"","",root,manager);
            check(host != null && host.matches("[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}") && port >= 1 && port <= 65535, "BAD_HOST");
            check(user != null && user.matches("[a-zA-Z_][a-zA-Z0-9_-]{0,31}") && !user.equals("root"), "BAD_USER");
            check(key != null && key.matches("[a-zA-Z0-9_-]{1,40}"), "BAD_KEY");
            return this;
        }
    }

    private final Path base;
    private final ObjectMapper json;
    private final Semaphore slots = new Semaphore(8);

    PilotClient(@Value("${yarnpilot.data-dir}") Path base, ObjectMapper json) {
        this.base = base.toAbsolutePath();
        this.json = json;
    }

    private List<String> command(Target t) throws IOException {
        if ("local".equals(t.mode())) {
            var file = base.resolve("local-client.json");
            if (!Files.exists(file)) return List.of("bash","-s");
            String[] args=json.readValue(file.toFile(), String[].class);
            check(args!=null && args.length>0 && Arrays.stream(args).noneMatch(Objects::isNull), "CLIENT_UNAVAILABLE");
            return List.of(args);
        }
        var key = base.resolve("keys").resolve(t.key() + ".id");
        var hosts = key.resolveSibling(t.key() + ".hosts");
        check(Files.isRegularFile(key) && Files.isRegularFile(hosts), "KEY_MISSING");
        return List.of("ssh","-F","none","-T","-o","ConnectTimeout=6","-o","BatchMode=yes",
            "-o","IdentitiesOnly=yes","-o","IdentityAgent=none","-o","StrictHostKeyChecking=yes",
            "-o","GlobalKnownHostsFile=none","-o","UpdateHostKeys=no","-o","ClearAllForwardings=yes",
            "-o","UserKnownHostsFile=\"" + hosts.toString().replace('\\','/') + "\"",
            "-i",key.toString(),"-p",String.valueOf(t.port()),t.user()+"@"+t.host(),"bash","-s");
    }

    static String script(String name) {
        try (var in = PilotClient.class.getResourceAsStream("/client/" + name)) {
            return new String(Objects.requireNonNull(in).readAllBytes(), UTF_8).replace("\r","");
        } catch (IOException ex) {
            throw new WorkError("CLIENT_RESOURCES");
        }
    }

    static String encode(byte[] bytes) { return Base64.getEncoder().encodeToString(bytes); }

    static String preamble(Target t, String cluster) {
        t.validate();
        check(cluster != null && cluster.matches("[0-9]{1,20}"),"SOURCE_CHANGED");
        return "root=" + t.root() + "\nmanager=" + t.manager() + "\ncluster=" + cluster + "\n" +
               script("context.sh") + "\n";
    }

    String execute(Target target, String script, int timeout) {
        return transfer(target,script,timeout,null,null);
    }

    // Stream a bounded upload through the existing fixed bash launcher. A separate
    // binary stdout channel keeps large downloads out of the JSON command buffer.
    String transfer(Target target,String script,int timeout,Path upload,OutputStream download) {
        check(slots.tryAcquire(), "CLIENT_BUSY");
        Process p = null;
        try {
            p = new ProcessBuilder(command(target.validate())).start();
            Process child = p;
            try (var service = Executors.newVirtualThreadPerTaskExecutor()) {
                var out = service.submit(() -> {
                    try (var stream=child.getInputStream()) {
                        if(download!=null){ stream.transferTo(download); return new byte[0]; }
                        byte[] bytes=stream.readNBytes(6_000_001);
                        stream.transferTo(OutputStream.nullOutputStream());
                        return bytes;
                    }
                });
                var err = service.submit(() -> {
                    try (var stream = child.getErrorStream()) {
                        var prefix = new String(stream.readNBytes(16384), UTF_8);
                        stream.transferTo(OutputStream.nullOutputStream());
                        return prefix;
                    }
                });
                var write = service.submit(() -> {
                    try (var stdin = child.getOutputStream()) {
                        stdin.write((script+"\n").getBytes(UTF_8));
                        if(upload!=null){
                            try (var b64=Base64.getMimeEncoder(8192,new byte[]{10}).wrap(new FilterOutputStream(stdin) {
                                @Override public void write(byte[] bytes,int off,int len)throws IOException{out.write(bytes,off,len);}
                                @Override public void close() throws IOException {flush();}
                            })) { Files.copy(upload,b64); }
                            stdin.write("\nYP_END_PAYLOAD\n".getBytes(UTF_8));
                        }
                    }
                    return true;
                });
                try {
                    check(child.waitFor(timeout,TimeUnit.SECONDS), "CLIENT_TIMEOUT");
                    // WSL may prefix a UTF-16 diagnostic, leaving a NUL before the client's ASCII line.
                    String message = err.get(3,TimeUnit.SECONDS).replace("\0","");
                    int code = child.exitValue();
                    if (code != 0) {
                        if (message.contains("Host key verification failed") || message.contains("HOST IDENTIFICATION HAS CHANGED"))
                            throw new WorkError("HOST_IDENTITY");
                        var matches = Pattern.compile("(?m)^YP_ERROR ([A-Z_]{2,48})\\s*$").matcher(message);
                        throw new WorkError(matches.find() ? matches.group(1) : code == 255 ? "SSH_FAILED" : "CLIENT_FAILED");
                    }
                    write.get(3,TimeUnit.SECONDS);
                    byte[] bytes = out.get(3,TimeUnit.SECONDS);
                    check(bytes.length <= 6_000_000, "TOO_LARGE");
                    return new String(bytes, UTF_8).strip();
                } finally {
                    if (child.isAlive()) {
                        child.descendants().forEach(ProcessHandle::destroyForcibly);
                        child.destroyForcibly();
                    }
                }
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new WorkError("INTERRUPTED");
        } catch (IOException | ExecutionException | TimeoutException ex) {
            // Only a process that never started can be ruled out as a remote submission.
            throw new WorkError(p==null ? "CLIENT_START_FAILED" : "CLIENT_UNAVAILABLE");
        } finally {
            if (p != null && p.isAlive()) p.destroyForcibly();
            slots.release();
        }
    }
}
