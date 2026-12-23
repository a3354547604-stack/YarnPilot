package dev.yarnpilot;

import static dev.yarnpilot.WorkError.check;
import dev.yarnpilot.PilotClient.Target;
import java.util.*;
import java.time.Instant;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;

@RestController
@RequestMapping("/api/v1/work")
final class WorkSpace {
    record Binding(Target target, String profile, String url, String cluster, String fs, String actor,
                   Instant checked, Map<String,String> info, boolean ready) {
        String scope() { return url+"|"+cluster+"|"+fs+"|"+target.root(); }
        String storage() { return profile+"|"+fs+"|"+target.root()+"|"+actor; }
        String begin() { return PilotClient.preamble(target,cluster); }
    }
    private final WorkStore store;
    final PilotClient client;
    private final SettingsController settings;
    final ResourceManager rm;

    WorkSpace(WorkStore store, PilotClient client, SettingsController settings, ResourceManager rm) {
        this.store = store;
        this.client = client;
        this.settings = settings;
        this.rm = rm;
    }

    EnvironmentGuard environment(String kind) {return new EnvironmentGuard(store,rm,kind);}

    Settings.Profile profile() {
        var p = settings.current().connection();
        check(p != null, "PROFILE_REQUIRED");
        return p;
    }

    @GetMapping("/client")
    Optional<Binding> client() {
        var profile = settings.current().connection();
        return store.list("binding",Binding.class).stream()
            .filter(b -> profile != null && b.profile().equals(profile.id())).findFirst();
    }

    Binding require() {
        var binding = client().orElseThrow(() -> new WorkError("SETUP_REQUIRED"));
        verify(binding);
        return binding;
    }

    void verify(Binding binding) {
        check(profile().id().equals(binding.profile()) &&
            rm.timed(() -> rm.id(binding.url())).equals(binding.cluster()), "SOURCE_CHANGED");
    }

    @PostMapping("/client/check")
    Binding test(@RequestBody Target raw) {
        Target target = raw.validate();
        var p = profile();
        var id = rm.timed(() -> rm.id(p.url()));
        var text = client.execute(target, PilotClient.preamble(target,id)+PilotClient.script("probe.sh"),40);
        Map<String,String> info = new LinkedHashMap<>();
        text.lines().forEach(line -> {
            int split = line.indexOf('=');
            if (split <= 0) return;
            String key=line.substring(0,split);
            if (Set.of("user","cluster","java","hadoop","fs","javac","jar","hive","yarn","hdfs","base64","nohup",
                "sha256sum","home","readable","writable","mrAM","allocationStep").contains(key)) info.put(key, line.substring(split+1));
        });
        String actor = info.get("user");
        check(actor != null && actor.matches("[a-zA-Z_][a-zA-Z0-9_-]{0,31}") &&
            (!target.mode().equals("ssh") || target.user().equals(actor)), "BAD_USER");
        String fs = info.getOrDefault("fs","");
        boolean ok = fs.matches("hdfs://[a-zA-Z0-9.-]+(:[0-9]+)?") &&
            !info.getOrDefault("java","").isBlank() && !info.getOrDefault("hadoop","").isBlank() &&
            List.of("javac","jar","yarn","hdfs","base64","nohup","sha256sum","home","readable","writable")
                .stream().allMatch(key -> "yes".equals(info.get(key)));
        return new Binding(target,p.id(),p.url(),id,fs,actor,Instant.now(),info,ok);
    }

    @PutMapping("/client")
    synchronized Binding save(@RequestBody Target target,
            @RequestHeader(value="X-YarnPilot-Profile", required=false) String expectedProfile,
            @RequestHeader(value="X-YarnPilot-Cluster", required=false) String expectedCluster,
            @RequestHeader(value=Datasets.CLIENT_HEADER, required=false) String checked) {
        // The probe can take tens of seconds. Check the displayed configuration
        // before contacting the client and again under the store lock.
        verifySelection(expectedProfile,checked);
        Binding binding = test(target);
        check(expectedCluster == null || expectedCluster.equals(binding.cluster()), "SOURCE_CHANGED");
        check(binding.ready(), "NOT_READY");
        verify(binding);
        synchronized(store) {
            verifySelection(expectedProfile,checked);
            check(profile().id().equals(binding.profile()), "SOURCE_CHANGED");
            store.requireWorkspaceIdle(binding.profile());
            store.save("binding", "active", binding);
        }
        return binding;
    }

    private void verifySelection(String expectedProfile, String checked) {
        if (expectedProfile == null && checked == null) return;
        check(expectedProfile == null || expectedProfile.equals(profile().id()), "SOURCE_CHANGED");
        check(Objects.equals(checked, client().map(b -> b.checked().toString()).orElse(null)), "SOURCE_CHANGED");
    }
}

@RestController
record ClientAccess(WorkSpace space, Datasets datasets, WorkStore store) {
    // Use the same lock order as experiment admission, uploads and Runs.confirm.
    @DeleteMapping("/api/v1/work/client")
    Map<String,Boolean> disable(@RequestHeader(Datasets.CLIENT_HEADER) String checked) {
        synchronized(datasets) {
            synchronized(store) {
                var b=space.client().orElseThrow(()->new WorkError("SETUP_REQUIRED"));
                check(b.checked().toString().equals(checked),"SOURCE_CHANGED");
                store.disableClient(b.profile());
                return Map.of("enabled",false);
            }
        }
    }
}

@RestControllerAdvice
class WorkProblems {
    @ExceptionHandler(WorkError.class)
    ResponseEntity<ApiErrors.Problem> failure(WorkError error) {
        return ResponseEntity.status(409).body(
            new ApiErrors.Problem(error.getMessage(), "Work request not completed.", null, false));
    }
}
