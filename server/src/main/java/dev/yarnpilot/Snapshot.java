package dev.yarnpilot;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

import com.fasterxml.jackson.databind.JsonNode;

record Snapshot(String source, Settings.Profile profile, String clusterId, Instant sampledAt,
                Summary summary, List<Node> nodes, List<App> applications) {
    record Summary(Long activeNodes, Long totalNodes, Long running, Long cores, Long cpu,
                   Double used, Double memory, List<Queue> queues) {}
    record Queue(String name, Double used, Double limit, Long running, Long waiting) {}
    record Node(String name, String state, String report, Long memoryMiB, Long totalMiB, Long cores, Long totalCores) {}
    record RunRef(String id, String name) {}
    record App(String id, String name, String type, String queue, String state, String finalStatus,
               Long startedTime, Long elapsedMs, Long memoryMiB, Long cores, Double progress, RunRef run) {}

    static Snapshot from(Settings.Profile profile, String cluster, JsonNode metrics, JsonNode workers,
                         JsonNode scheduler, JsonNode apps, java.util.function.Function<JsonNode, RunRef> link) {
        var m = metrics.path("clusterMetrics");
        var root = scheduler.at("/scheduler/schedulerInfo");
        if (!m.isObject() || !root.isObject() || root.isEmpty()) throw invalid();
        if (Stream.of("activeNodes", "totalNodes", "appsRunning", "allocatedVirtualCores", "totalVirtualCores",
                "allocatedMB", "totalMB").noneMatch(key -> count(m, key) != null)) throw invalid();
        var queues = new ArrayList<Queue>();
        collectQueues(root, queues, 0);
        var summary = new Summary(count(m, "activeNodes"), count(m, "totalNodes"), count(m, "appsRunning"),
            count(m, "allocatedVirtualCores"), count(m, "totalVirtualCores"), gib(count(m, "allocatedMB")),
            gib(count(m, "totalMB")), queues);

        var nodes = new ArrayList<Node>();
        for (var n : items(workers, "nodes", "node")) {
            Long memory = count(n, "usedMemoryMB"), cores = count(n, "usedVirtualCores");
            nodes.add(new Node(required(n, "nodeHostName"), required(n, "state"), text(n, "healthReport"),
                memory, total(memory, count(n, "availMemoryMB")), cores, total(cores, count(n, "availableVirtualCores"))));
        }

        var applications = new ArrayList<App>();
        for (var a : items(apps, "apps", "app")) {
            String id = required(a, "id");
            String state = required(a, "state"), result = text(a, "finalStatus");
            if ("FINISHED".equals(state) && List.of("SUCCEEDED", "FAILED", "KILLED").contains(String.valueOf(result)))
                state = result;
            var progress = a.path("progress");
            String name = text(a, "name");
            applications.add(new App(id, name == null ? id : name, text(a, "applicationType"), text(a, "queue"),
                state, result, count(a, "startedTime"), count(a, "elapsedTime"), count(a, "allocatedMB"), count(a, "allocatedVCores"),
                progress.isNumber() && progress.asDouble() >= 0 && progress.asDouble() <= 100 ? progress.asDouble() : null, link.apply(a)));
        }
        applications.sort(Comparator.comparing(App::startedTime, Comparator.nullsLast(Comparator.reverseOrder()))
            .thenComparing(App::id));
        return new Snapshot("live", profile, cluster, Instant.now(), summary, nodes, applications);
    }

    // Only leaf queues are additive. Effective minimum is the guaranteed capacity, not a hard ceiling.
    private static void collectQueues(JsonNode parent, List<Queue> rows, int depth) {
        if (depth > 32) throw invalid();
        var children = parent.at("/queues/queue");
        if (!children.isMissingNode() && !children.isNull() && !children.isArray()) throw invalid();
        if (children.isArray() && !children.isEmpty()) {
            for (var child : children) collectQueues(child, rows, depth + 1);
        } else if (depth > 0) {
            Double limit = null;
            for (var partition : parent.at("/capacities/queueCapacitiesByPartition")) {
                if ("".equals(partition.path("partitionName").asText())) {
                    limit = gib(count(partition.path("effectiveMinResource"), "memory"));
                    break;
                }
            }
            rows.add(new Queue(required(parent, "queueName"), gib(count(parent.path("resourcesUsed"), "memory")),
                limit, count(parent, "numActiveApplications"), count(parent, "numPendingApplications")));
        }
    }

    private static JsonNode items(JsonNode data, String group, String item) {
        var container = data.path(group);
        if (container.isNull() || container.isObject() && container.isEmpty()) return container;
        var items = container.path(item);
        if (!items.isArray()) throw invalid();
        return items;
    }

    static Long count(JsonNode node, String field) {
        var value = node.path(field);
        return value.isIntegralNumber() && value.canConvertToLong() && value.longValue() >= 0 ? value.longValue() : null;
    }

    private static Long total(Long used, Long free) {
        return used == null || free == null || used > Long.MAX_VALUE - free ? null : used + free;
    }

    private static Double gib(Long mib) { return mib == null ? null : mib / 1024.0; }

    private static String text(JsonNode node, String field) {
        var value = node.path(field);
        return value.isTextual() && !value.textValue().isBlank() ? value.textValue() : null;
    }

    private static String required(JsonNode node, String field) {
        var value = text(node, field);
        if (value == null) throw invalid();
        return value;
    }

    private static ResourceManager.Failure invalid() {
        return new ResourceManager.Failure(ResourceManager.Status.INVALID_RESPONSE, 200);
    }
}
