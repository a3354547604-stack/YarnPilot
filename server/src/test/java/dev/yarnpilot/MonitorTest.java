package dev.yarnpilot;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class MonitorTest {
    @TempDir Path temp;
    private HttpServer endpoint;
    private final Map<String, String> replies = new ConcurrentHashMap<>();
    private final AtomicInteger nodeStatus = new AtomicInteger(200);
    private final AtomicInteger requests = new AtomicInteger();
    private volatile Runnable afterMetrics = () -> {};
    private SettingsController settings;
    private MonitorController monitor;
    private Settings.Profile profile;

    @BeforeEach
    void start() throws Exception {
        var rm = new ResourceManager(new ObjectMapper());
        settings = new SettingsController(new SettingsStore(temp), rm, new WorkStore(temp, new ObjectMapper()));
        monitor = new MonitorController(settings, rm, org.mockito.Mockito.mock(Jobs.class));
        replies.put("info", "{\"clusterInfo\":{\"id\":101}}");
        replies.put("metrics", "{\"clusterMetrics\":{\"appsRunning\":0,\"totalMB\":4096}}");
        replies.put("nodes", "{\"nodes\":null}");
        replies.put("scheduler", "{\"scheduler\":{\"schedulerInfo\":{\"type\":\"other\"}}}");
        replies.put("apps?limit=100", "{\"apps\":{}}");
        endpoint = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        endpoint.createContext("/ws/v1/cluster/", exchange -> {
            try (exchange) {
                requests.incrementAndGet();
                String key = exchange.getRequestURI().toString().substring("/ws/v1/cluster/".length());
                if (key.equals("metrics")) afterMetrics.run();
                int status = key.equals("nodes") ? nodeStatus.get() : 200;
                if (!exchange.getRequestMethod().equals("GET") || !replies.containsKey(key)) status = 404;
                if (status != 200) {
                    exchange.sendResponseHeaders(status, -1);
                    return;
                }
                var bytes = replies.get(key).getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        endpoint.start();
        profile = settings.save(new Settings.Draft("test", "http://127.0.0.1:" + endpoint.getAddress().getPort())).connection();
    }

    @AfterEach
    void stop() {
        endpoint.stop(0);
    }

    @Test
    void newAddressInvalidatesOldTabsEvenWhenUnreachable() throws Exception {
        var renamed = settings.save(new Settings.Draft("renamed", profile.url() + "/"));
        assertEquals(profile.id(), renamed.connection().id());
        var other = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        String url = "http://127.0.0.1:" + other.getAddress().getPort();
        other.start();
        other.stop(0);
        var replaced = settings.save(new Settings.Draft("renamed", url));
        assertNotEquals(profile.id(), replaced.connection().id());
        assertEquals(ResourceManager.Status.UNREACHABLE, replaced.check().status());
        assertEquals(409, monitor.overview(profile.id()).getStatusCode().value());
        assertEquals(replaced.connection(), new SettingsStore(temp).profile());
    }

    @Test
    void noMixedSampleDuringRestart() {
        afterMetrics = () -> replies.put("info", "{\"clusterInfo\":{\"id\":102}}");
        assertEquals(409, monitor.overview(profile.id()).getStatusCode().value());
        var sample = assertInstanceOf(Snapshot.class, monitor.overview(profile.id()).getBody());
        assertEquals("102", sample.clusterId());
        assertEquals(4.0, sample.summary().memory());
    }

    @Test
    void clearingDuringFailedSampleInvalidatesFailure() {
        afterMetrics = () -> {
            try {
                settings.clear();
            } catch (java.sql.SQLException ex) {
                throw new IllegalStateException(ex);
            }
        };
        nodeStatus.set(403);
        assertEquals(409, monitor.overview(profile.id()).getStatusCode().value());
        int before = requests.get();
        assertEquals(409, monitor.overview(profile.id()).getStatusCode().value());
        assertEquals(before, requests.get());
    }

    @Test
    void noPartialSuccessOnInvalidResponses() {
        for (int status : new int[] {401,403,204,500}) {
            nodeStatus.set(status);
            var failure = assertThrows(ResourceManager.Failure.class, () -> monitor.overview(profile.id()));
            assertEquals(switch(status) {
                case 401,403 -> ResourceManager.Status.DENIED;
                case 204 -> ResourceManager.Status.EMPTY;
                default -> ResourceManager.Status.HTTP_ERROR;
            }, failure.check.status());
        }
        nodeStatus.set(200);
        replies.put("metrics", "{\"clusterMetrics\":{\"unexpected\":1}}");
        assertThrows(ResourceManager.Failure.class, () -> monitor.overview(profile.id()));
        replies.put("metrics", "{\"clusterMetrics\":{\"totalNodes\":0}}");
        replies.put("scheduler", "{\"scheduler\":{\"schedulerInfo\":{\"queues\":{\"queue\":42}}}}");
        assertThrows(ResourceManager.Failure.class, () -> monitor.overview(profile.id()));
        replies.put("scheduler", "{\"scheduler\":{\"schedulerInfo\":{\"type\":\"other\"}}}");
        replies.put("nodes", " ".repeat(4 * 1024 * 1024) + "{\"nodes\":null}");
        assertThrows(ResourceManager.Failure.class, () -> monitor.overview(profile.id()));
        replies.put("nodes", "{\"nodes\":null}");
        assertEquals(200, monitor.overview(profile.id()).getStatusCode().value());
    }
}
