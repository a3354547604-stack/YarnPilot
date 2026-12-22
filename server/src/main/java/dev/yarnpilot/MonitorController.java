package dev.yarnpilot;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
final class MonitorController {
    private final SettingsController settings;
    private final ResourceManager rm;

    private final Jobs jobs;

    MonitorController(SettingsController settings, ResourceManager rm, Jobs jobs) {
        this.jobs = jobs;
        this.settings = settings;
        this.rm = rm;
    }

    @GetMapping("/api/v1/clusters/{id}/overview")
    ResponseEntity<?> overview(@PathVariable String id) {
        var state = settings.current();
        var profile = state.connection();
        if (profile == null || !profile.id().equals(id)) return changed();
        try {
            var sample = rm.timed(() -> collect(profile));
            if (sample == null || state != settings.current()) return changed();
            return ResponseEntity.ok(sample);
        } catch (ResourceManager.Failure ex) {
            // Discard failures from a replaced connection just as we discard its samples.
            if (state != settings.current()) return changed();
            throw ex;
        }
    }

    private Snapshot collect(Settings.Profile profile) {
        String url = profile.url();
        String cluster = rm.id(url);
        var metrics = rm.read(url, "metrics");
        var nodes = rm.read(url, "nodes");
        var queues = rm.read(url, "scheduler");
        var apps = rm.read(url, "apps?limit=100");
        if (!cluster.equals(rm.id(url))) return null;
        return Snapshot.from(profile, cluster, metrics, nodes, queues, apps,
            app -> jobs.monitorRun(profile.id(), cluster, app));
    }

    private ResponseEntity<?> changed() {
        return ResponseEntity.status(409).body(
            new ApiErrors.Problem("SOURCE_CHANGED", "Reload the saved connection.", null, true));
    }
}
