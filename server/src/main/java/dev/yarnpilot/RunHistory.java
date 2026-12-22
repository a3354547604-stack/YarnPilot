package dev.yarnpilot;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.util.*;
import org.springframework.web.bind.annotation.*;

/** Resolve ownership from persisted scheduling IDs, never from editable job names. */
@RestController
record RunHistory(Jobs jobs, Experiments experiments, Optimizations optimizations) {
    record Origin(String kind, String experiment, String name, String optimization, int round, int limit) {}
    record Entry(@JsonUnwrapped Jobs.Run run, Origin origin) {}

    @GetMapping(value="/api/v1/work/runs", params="includeOrigin=true")
    List<Entry> list() {
        var runs=jobs.list();
        if(runs.isEmpty()) return List.of();
        var plans=new HashMap<String,Experiments.Plan>();
        var owners=new HashMap<String,Origin>();
        for(var plan:experiments.plansFor(runs.getFirst().plan().binding().profile())) {
            plans.put(plan.id(),plan);
            var spec=plan.spec();
            for(int i=0;i<spec.repeats()*2;i++) {
                var owner=new Origin("EXPERIMENT",plan.id(),spec.name(),null,i+1,i%2==0?1:spec.limit());
                for(var slot:plan.slots()) owners.put(slot.id(i),owner);
            }
        }
        for(var search:optimizations.searchesFor(plans.keySet())) {
            var plan=plans.get(search.draft().experiment());
            int round=0;
            for(var trial:search.trials()) {
                var owner=new Origin("OPTIMIZATION",plan.id(),plan.spec().name(),search.id(),++round,trial.limit());
                for(var id:trial.ids()) owners.put(id,owner);
            }
        }
        return runs.stream().map(run -> {
            var origin=owners.get(run.plan().id());
            if(origin!=null && !plans.get(origin.experiment()).binding().equals(run.plan().binding()))
                origin=null;
            return new Entry(run,origin);
        }).toList();
    }
}
