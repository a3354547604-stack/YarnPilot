package dev.yarnpilot;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SnapshotTest {
    private final ObjectMapper json = new ObjectMapper();

    private Snapshot sample(String apps) throws Exception {
        return Snapshot.from(new Settings.Profile("id", "test", "http://example.test"), "101",
            json.readTree("""
                {"clusterMetrics":{"activeNodes":0,"totalMB":0,"allocatedMB":0}}
                """),
            json.readTree("""
                {"nodes":{"node":[{"nodeHostName":"n1","state":"LOST","healthReport":"","usedMemoryMB":0}]}}
                """),
            json.readTree("""
                {"scheduler":{"schedulerInfo":{"queues":{"queue":[{"queueName":"parent",
                  "queues":{"queue":[{"queueName":"leaf","resourcesUsed":{"memory":512},
                  "capacities":{"queueCapacitiesByPartition":[{"partitionName":"","effectiveMinResource":{"memory":2048}}]}}]}}]}}}}
                """), json.readTree(apps), ignored -> null);
    }

    @Test
    void distinguishesMissingZeroAndEmpty() throws Exception {
        var result = sample("{\"apps\":{}}");
        assertTrue(result.applications().isEmpty());
        assertEquals(0, result.summary().activeNodes());
        assertNull(result.summary().running());
        assertEquals(0.0, result.summary().memory());
        assertEquals("LOST", result.nodes().getFirst().state());
        assertNull(result.nodes().getFirst().report());
        assertNull(result.nodes().getFirst().totalMiB());
        assertEquals(1, result.summary().queues().size());
        assertEquals(2.0, result.summary().queues().getFirst().limit());
        assertEquals(0.5, result.summary().queues().getFirst().used());
    }

    @Test
    void completedWithoutCurrentAllocation() throws Exception {
        var app = sample("""
            {"apps":{"app":[{"id":"app1","state":"FINISHED","finalStatus":"SUCCEEDED","allocatedMB":-1}]}}
            """).applications().getFirst();
        assertEquals("SUCCEEDED", app.state());
        assertNull(app.memoryMiB());
        assertNull(app.progress());
    }

    @Test
    void rejectsMalformedList() {
        assertThrows(ResourceManager.Failure.class, () -> sample("{\"apps\":{\"app\":42}}"));
        assertThrows(ResourceManager.Failure.class, () -> sample("{}"));
    }
}
