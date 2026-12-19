package dev.yarnpilot;

import com.fasterxml.jackson.databind.JsonNode;
import dev.yarnpilot.WorkSpace.Binding;
import java.time.Instant;
import java.util.List;

// One observation before any job in a round has been submitted.
record ExperimentLoad(Instant at, Long running, Long pending, Long allocatedMB, Long vcores,
                      Long activeNodes, String reason) {
    static ExperimentLoad absent(String reason, Instant at) {
        return new ExperimentLoad(at,null,null,null,null,null,reason);
    }

    static ExperimentLoad capture(ResourceManager rm, Binding binding) {
        try {
            return rm.timed(()->{
                String url=binding.url();
                if (!binding.cluster().equals(rm.id(url))) return absent("SOURCE_CHANGED",Instant.now());
                JsonNode metrics=rm.read(url,"metrics").path("clusterMetrics");
                var at=Instant.now();
                if (!binding.cluster().equals(rm.id(url))) return absent("SOURCE_CHANGED",at);
                return parse(metrics,at);
            });
        } catch (ResourceManager.Failure ex) {
            return absent(ex.check.status().name(),Instant.now());
        }
    }

    private static Long nonNegative(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToLong() && value.longValue()>=0 ?
            value.longValue() : null;
    }

    static ExperimentLoad parse(JsonNode metrics, Instant at) {
        if (!metrics.isObject()) return absent("INVALID_RESPONSE",at);
        Long running=nonNegative(metrics.path("appsRunning"));
        Long pending=nonNegative(metrics.path("appsPending"));
        Long mb=nonNegative(metrics.path("allocatedMB"));
        Long cores=nonNegative(metrics.path("allocatedVirtualCores"));
        Long nodes=nonNegative(metrics.path("activeNodes"));
        boolean partial=running==null || pending==null || mb==null || cores==null || nodes==null;
        return new ExperimentLoad(at,running,pending,mb,cores,nodes,partial?"PARTIAL":"");
    }

    static String compare(List<ExperimentLoad> samples) {
        if (samples.stream().anyMatch(s->s==null)) return "PENDING";
        if (samples.stream().anyMatch(s->!s.reason.isEmpty())) return "UNKNOWN";
        return samples.stream().map(s->List.of(s.running,s.pending,s.allocatedMB,s.vcores,s.activeNodes))
            .distinct().limit(2).count()>1 ? "VARIED" : "MATCHED";
    }
}
