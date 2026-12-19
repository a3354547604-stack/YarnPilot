package dev.yarnpilot;

import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import static org.junit.jupiter.api.Assertions.*;

class SettingsTest {
    @TempDir Path temp;
    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient client = HttpClient.newHttpClient();
    private String base;

    private ServletWebServerApplicationContext start() {
        var context = (ServletWebServerApplicationContext) new SpringApplicationBuilder(YarnPilot.class)
            .run("--server.port=0", "--yarnpilot.data-dir=" + temp.resolve("实验 data"), "--spring.main.banner-mode=off");
        base = "http://127.0.0.1:" + context.getWebServer().getPort() + "/api/v1/settings";
        return context;
    }

    private JsonNode api(String method, String path, String body, int status) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(base + path))
            .header("Content-Type", "application/json")
            .header("X-YarnPilot", "1")
            .method(method, HttpRequest.BodyPublishers.ofString(body)).build();
        var response = client.send(request, HttpResponse.BodyHandlers.ofString());
        assertEquals(status, response.statusCode(), response.body());
        return mapper.readTree(response.body());
    }

    @Test
    void persistsAndChecksAgainOnRestart() throws Exception {
        var rm = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var calls = new AtomicInteger();
        rm.createContext("/ws/v1/cluster/info", exchange -> {
            try (exchange) {
                var bytes = "{\"clusterInfo\":{\"id\":1777000000000}}".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(calls.incrementAndGet() == 1 ? 200 : 403, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        rm.start();
        String draft = mapper.writeValueAsString(new Settings.Draft("  课堂  ", "http://127.0.0.1:" + rm.getAddress().getPort() + "/"));
        try {
            try (var first = start()) {
                var empty = api("GET", "", "", 200);
                assertTrue(empty.path("connection").isNull());
                assertEquals("zh", empty.at("/preferences/language").asText());
                var saved = api("PUT", "/connection", draft, 200);
                assertEquals("READABLE", saved.at("/check/status").asText());
                assertEquals("1777000000000", saved.at("/check/clusterId").asText());
                api("PUT", "/preferences", "{\"theme\":\"dark\",\"language\":\"en\"}", 200);
                assertEquals(1, calls.get());
            }
            try (var second = start()) {
                var view = api("GET", "", "", 200);
                assertEquals("课堂", view.at("/connection/name").asText());
                assertEquals("dark", view.at("/preferences/theme").asText());
                assertEquals("en", view.at("/preferences/language").asText());
                assertEquals(2, calls.get());
                assertEquals("DENIED", view.at("/check/status").asText());
                var invalid = api("PUT", "/connection", "{\"name\":\"lab\",\"url\":\"https://host/?x=private\"}", 422);
                assertEquals("url", invalid.get("field").asText());
                assertFalse(invalid.toString().contains("private"));
                assertEquals(view, api("GET", "", "", 200));
                api("DELETE", "/connection", "", 204);
                assertTrue(api("GET", "", "", 200).path("connection").isNull());
                api("DELETE", "/connection", "", 204);
            }
        } finally {
            rm.stop(0);
        }
    }

    @Test
    void draftAndInvalidRequestsNeverReplaceSavedSettings() throws Exception {
        try (var context = start()) {
            var before = api("GET", "", "", 200);
            var draft = mapper.writeValueAsString(new Settings.Draft("test", URI.create(base).resolve("/").toString()));
            var check = api("POST", "/connection/checks", draft, 200);
            assertEquals("HTTP_ERROR", check.path("status").asText());
            var error = api("PUT", "/preferences", "{\"language\":\"en\",\"theme\":\"auto\"}", 422);
            assertEquals("theme",error.path("field").asText());
            assertTrue(error.hasNonNull("requestId"));
            api("PUT", "/preferences", "{\"language\":\"fr\",\"theme\":\"light\"}", 422);
            api("PUT", "/connection", "{\"password\":\"bad\"}", 400);
            api("PUT", "/connection", "{", 400);
            var request = HttpRequest.newBuilder(URI.create(base+"/connection")).DELETE().build();
            assertEquals(403, client.send(request,HttpResponse.BodyHandlers.discarding()).statusCode());
            var hostile = HttpRequest.newBuilder(URI.create(base)).header("Origin", "https://example.invalid").GET().build();
            assertEquals(403, client.send(hostile, HttpResponse.BodyHandlers.discarding()).statusCode());
            assertEquals(before, api("GET", "", "", 200));
        }
    }

    @Test
    void acceptsOnlyServiceRoots() {
        for (String url: List.of("ftp://host", "http://user@host", "http://h:", "http://h:0", "http://h:65536",
                "http://host/a", "https://host#x", "file:///tmp/x", "http://", "http://host?name=x")) {
            assertThrows(Settings.Invalid.class, () -> new Settings.Draft("lab",url).validated(), url);
        }
        assertEquals("https://rm.lab:8090", new Settings.Draft("lab"," HTTPS://RM.lab:8090/ ").validated().url());
        assertThrows(Settings.Invalid.class, () -> new Settings.Draft("  ", "https://rm").validated());
        assertThrows(Settings.Invalid.class, () -> new Settings.Draft("a".repeat(65), "https://rm").validated());
    }

    @Test
    void refusesUnknownSchema() throws Exception {
        try (var db = DriverManager.getConnection("jdbc:sqlite:" + temp.resolve("settings.sqlite"));
             var statement = db.createStatement()) {
            statement.execute("PRAGMA user_version=2");
        }
        assertThrows(SQLException.class, () -> new SettingsStore(temp));
    }

    @Test
    void savedOfflineProfileCanTimeOutAndStillBeRestored() throws Exception {
        var rm = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        rm.createContext("/ws/v1/cluster/info", exchange -> {
            try (exchange) {
                Thread.sleep(2600);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        });
        var draft = new Settings.Draft("lab", "http://127.0.0.1:" + rm.getAddress().getPort());
        var store = new SettingsStore(temp);
        var probe = new ResourceManager(mapper);
        rm.start();
        try {
            var controller = new SettingsController(store, probe, new WorkStore(temp,mapper));
            assertEquals(ResourceManager.Status.TIMEOUT, controller.save(draft).check().status());
        } finally {
            rm.stop(0);
        }
        var restored = new SettingsController(new SettingsStore(temp), probe, new WorkStore(temp,mapper)).settings();
        assertEquals(draft.url(), restored.connection().url());
        assertEquals(ResourceManager.Status.UNREACHABLE, restored.check().status());
    }

    @Test
    void handlesEmptyInvalidRedirectAndUnreachable() throws Exception {
        var probe = new ResourceManager(mapper);
        var rm = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var code = new AtomicInteger();
        String url = "http://127.0.0.1:" + rm.getAddress().getPort();
        var draft = new Settings.Draft("test",url);
        rm.createContext("/ws/v1/cluster/info", exchange -> {
            try (exchange) {
                if (code.get() == 302) exchange.getResponseHeaders().add("Location",url + "/");
                exchange.sendResponseHeaders(code.get(), code.get()==200 ? 3 : -1);
                if (code.get()==200) exchange.getResponseBody().write(new byte[]{'b','a','d'});
            }
        });
        rm.start();
        try {
            code.set(204);
            assertEquals(ResourceManager.Status.EMPTY, probe.check(draft).status());
            code.set(302);
            assertEquals(302, probe.check(draft).httpStatus());
            code.set(200);
            assertEquals(ResourceManager.Status.INVALID_RESPONSE, probe.check(draft).status());
            code.set(401);
            assertEquals(ResourceManager.Status.DENIED, probe.check(draft).status());
        } finally {
            rm.stop(0);
        }
        assertEquals(ResourceManager.Status.UNREACHABLE, probe.check(draft).status());
    }
}
