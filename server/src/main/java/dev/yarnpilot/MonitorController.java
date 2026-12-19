package dev.yarnpilot;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
final class MonitorController {
    private final SettingsController settings;
    private final ResourceManager rm;

    MonitorController(SettingsController settings, ResourceManager rm) {
        this.settings = settings;
        this.rm = rm;
    }

    @GetMapping("/api/v1/clusters/{id}/overview")
    ResponseEntity<?> overview(@PathVariable String id) {
        var state = settings.current();
        var profile = state.connection();
        if (profile == null || !profile.id().equals(id)) return changed();
        var sample = rm.timed(() -> {
            String url = profile.url();
            String cluster = rm.id(url);
            var metrics = rm.read(url, "metrics");
            var nodes = rm.read(url, "nodes");
            var queues = rm.read(url, "scheduler");
            var apps = rm.read(url, "apps?limit=100");
            if (!cluster.equals(rm.id(url))) return null;
            return Snapshot.from(profile, cluster, metrics, nodes, queues, apps);
        });
        if (sample == null || state != settings.current()) return changed();
        return ResponseEntity.ok(sample);
    }

    private ResponseEntity<?> changed() {
        return ResponseEntity.status(409).body(
            new ApiErrors.Problem("SOURCE_CHANGED", "Reload the saved connection.", null, true));
    }
}
