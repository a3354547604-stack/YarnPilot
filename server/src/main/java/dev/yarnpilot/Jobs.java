package dev.yarnpilot;

import static dev.yarnpilot.WorkError.check;
import static dev.yarnpilot.PilotClient.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import dev.yarnpilot.WorkSpace.Binding;
import dev.yarnpilot.Datasets.Data;
import dev.yarnpilot.Samples.Expected;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.scheduling.annotation.*;
import org.springframework.web.bind.annotation.*;

@RestController
@EnableScheduling
@RequestMapping("/api/v1/work")
final class Jobs {
    record Draft(String name, String template, String input, String queue) {}
    record Review(String id,Draft draft,Data data,Binding binding,String output,Expected expected,Instant expires,String protection) {
        Review(String id,Draft draft,Data data,Binding binding,String output,Expected expected,Instant expires){
            this(id,draft,data,binding,output,expected,expires,null);
        }
    }
    record App(String id,String state,String result,long started,long finished,double progress,Long launched) {
        App(String id,String state,String result,long started,long finished,double progress){
            this(id,state,result,started,finished,progress,null);
        }
        boolean terminal() { return Set.of("FINISHED","FAILED","KILLED").contains(state); }
    }
    record Run(Review plan,String state,boolean stopping,Instant submitted,Instant ended,List<App> apps,
               String log,String issue,List<String> output,RunTiming.Trace trace) {
        Run(Review plan,String state,boolean stopping,Instant submitted,Instant ended,List<App> apps,
            String log,String issue,List<String> output){
            this(plan,state,stopping,submitted,ended,apps,log,issue,output,null);
        }
        Run measured(RunTiming.Trace value){
            return new Run(plan,state,stopping,submitted,ended,apps,log,issue,output,value);
        }
        RunTiming.Trace history(){return trace==null?RunTiming.Trace.empty():trace;}
        Run update(String next, List<App> observed, String tail, String reason, List<String> rows) {
            boolean terminal=Set.of("SUCCEEDED","FAILED","CANCELLED").contains(next);
            return new Run(plan,next,stopping,submitted,terminal?Instant.now():null,observed,tail,
                invalidInput(this)?inputIssue(this):reason,rows,history().note(next,reason));
        }
        Run stop() {
            return new Run(plan,"STOPPING",true,submitted,null,apps,log,issue,output,history().note("STOPPING",issue));
        }
    }

    private final WorkSpace space;
    private final Datasets datasets;
    private final WorkStore store;
    private final Map<String,Review> drafts = new ConcurrentHashMap<>();
    private final Map<String,Run> runs = new ConcurrentHashMap<>();
    private final Set<String> working = ConcurrentHashMap.newKeySet();

    Jobs(WorkSpace space,Datasets datasets,WorkStore store) {
        this.space=space;
        this.datasets=datasets;
        this.store=store;
        for (Run r:store.list("run",Run.class)) runs.put(r.plan.id,r);
    }

    @PostMapping("/reviews")
    Review review(@RequestBody Draft draft) {
        var review=prepare(draft,space.require());
        drafts.put(review.id,review);
        return review;
    }

    // Experiment reviews are private: only the scheduler may enqueue their slots.
    Review prepare(Draft draft, Binding b) {
        check(draft.name!=null && !draft.name.isBlank() && draft.name.length()<=64 &&
            draft.name.chars().noneMatch(Character::isISOControl),"BAD_NAME");
        check(draft.queue!=null && draft.queue.matches("[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}"),"BAD_QUEUE");
        Data data=datasets.get(b,draft.input);
        check(draft.template!=null && Samples.FORMATS.containsKey(draft.template) &&
            (data.meta()!=null || data.kind().equals(Samples.FORMATS.get(draft.template))), "BAD_FORMAT");
        if ("daily".equals(draft.template)) check("yes".equals(b.info().get("hive")),"NO_HIVE");
        check(data.size()<=Datasets.MAX,"UNVERIFIED_INPUT");
        String id=Datasets.id();
        String output=Datasets.output("jobs",draft.template,id,Instant.now());
        check("OK".equals(datasets.operation(b,"validate",data,output,null)),"INPUT_CHANGED");
        Expected expected=data.expected()==null?null:data.expected().get(draft.template);
        if(expected==null)expected=Samples.verified(draft.template,new String(datasets.read(b,data),UTF_8));
        check(expected!=null && !expected.lines().isEmpty(),"INVALID_INPUT");
        return new Review(id,draft,data,b,b.target().root()+"/"+output,expected,Instant.now().plusSeconds(600),"run-"+id);
    }

    private synchronized Run record(Run r) {
        store.save("run",r.plan.id,r);
        runs.put(r.plan.id,r);
        return r;
    }

    @PostMapping("/runs/{id}")
    Run confirm(@PathVariable String id) {
        synchronized(datasets) {
            var existing=runs.get(id);
            if (existing!=null) {
                check(existing.plan.binding.profile().equals(space.profile().id()),"SOURCE_CHANGED");
                return existing;
            }
            var plan=drafts.get(id);
            check(plan!=null && plan.expires.isAfter(Instant.now()),"REVIEW_EXPIRED");
            check(plan.binding.equals(space.require()),"SOURCE_CHANGED");
            check(store.activeSearch().isEmpty(),"EXPERIMENT_ACTIVE");
            datasets.get(plan.binding,plan.data.id());
            datasets.protect("run",id,plan.binding,List.of(plan.data));
            synchronized(this) {
                synchronized(store) {
                    check(space.client().filter(plan.binding::equals).isPresent(),"SOURCE_CHANGED");
                    check(store.activeSearch().isEmpty(),"EXPERIMENT_ACTIVE");
                    var accepted=enqueue(plan);
                    drafts.remove(id);
                    return accepted;
                }
            }
        }
    }

    private static String auditMarker(String tail){
        if(tail==null || !tail.contains("YP_"))return "";
        if(tail.contains("YP_INPUT_UNVERIFIED") && tail.lines().anyMatch("YP_INPUT_UNVERIFIED"::equals))
            return "INPUT_CHANGED";
        if(tail.contains("YP_AUDIT_UNAVAILABLE") && tail.lines().anyMatch("YP_AUDIT_UNAVAILABLE"::equals))
            return "INPUT_UNVERIFIED";
        return "";
    }
    static String inputIssue(Run r){
        if(r==null)return "";
        if(Tuning.invalidInput(r.issue))return "INPUT_UNVERIFIED".equals(r.issue)?r.issue:"INPUT_CHANGED";
        return auditMarker(r.log);
    }

    static boolean invalidInput(Run r){return !inputIssue(r).isEmpty();}

    // The job refresher can win the race with the batch controller after a restart.
    private boolean invalidSibling(Review p){
        if(p.protection==null || p.protection.startsWith("run-"))return false;
        return runs.values().stream().anyMatch(r->p.protection.equals(r.plan.protection) && invalidInput(r));
    }

    Run find(String id) { return runs.get(id); }

    synchronized Run enqueue(Review plan) {
        var existing=runs.get(plan.id);
        if (existing!=null) return existing;
        var accepted=new Run(plan,"QUEUED",false,Instant.now(),null,List.of(),"","",List.of(),
            RunTiming.Trace.empty().note("QUEUED",""));
        store.accept(plan.id,plan.data.id(),accepted);
        runs.put(plan.id,accepted);
        return accepted;
    }

    @GetMapping("/runs")
    List<Run> list() {
        var profile=space.profile();
        return runs.values().stream().filter(r -> r.plan.binding.profile().equals(profile.id()))
            .sorted(Comparator.comparing(Run::submitted).reversed()).toList();
    }

    @GetMapping("/runs/{id}/timing")
    RunTiming.Detail timing(@PathVariable String id){
        var r=runs.get(id);
        check(r!=null && r.plan.binding.profile().equals(space.profile().id()),"RUN_MISSING");
        var pin=r.plan.protection==null?null:store.get("execution_input",r.plan.protection,ExecutionInputs.Pin.class)
            .filter(p->p.storage().equals(r.plan.binding.storage())).orElse(null);
        return new RunTiming.Detail(RunTiming.summarize(r),pin==null?null:pin.costs(),
            pin==null?null:pin.kind(),pin==null?null:pin.state());
    }

    @GetMapping("/runs/{id}/input-status")
    Datasets.InputStatus inputStatus(@PathVariable String id){
        var r=runs.get(id);
        check(r!=null && r.plan.binding.profile().equals(space.profile().id()),"RUN_MISSING");
        return datasets.status(r.plan);
    }

    @PostMapping("/runs/{id}/stop")
    synchronized Run stop(@PathVariable String id) {
        Run r=runs.get(id);
        check(r!=null && r.plan.binding.profile().equals(space.profile().id()),"RUN_MISSING");
        if (r.ended!=null || r.stopping) return r;
        if ("QUEUED".equals(r.state)) return record(r.update("CANCELLED",List.of(),"","",List.of()));
        return record(r.stop());
    }

    @Scheduled(fixedDelay=1800)
    void refresh() {
        drafts.values().removeIf(r->r.expires.isBefore(Instant.now()));
        for (var r:runs.values()) {
            if (r.ended==null && working.add(r.plan.id)) {
                Thread.startVirtualThread(()->{
                    try { reconcile(r.plan.id); }
                    catch (RuntimeException problem) {
                        synchronized(this) {
                            var latest=runs.get(r.plan.id);
                            if (latest.ended==null) record(latest.update("UNKNOWN",latest.apps,latest.log,
                                problem instanceof WorkError ? problem.getMessage() : "CHECK_CONNECTION",List.of()));
                        }
                    } finally { working.remove(r.plan.id); }
                });
            }
        }
    }

    private void launch(Review p) {
        Binding b=p.binding;
        String protectedInput=datasets.executionScript(p);
        var script=b.begin()+"run="+p.id+"\nfs="+b.fs()+"\nactor="+b.actor()+"\n"+
            protectedInput+"template="+p.draft.template+"\nqueue="+p.draft.queue+"\n"+
            Datasets.tool("WorkspaceIO")+"checker=$jarfile\n"+Datasets.tool("PilotJob")+"job=$jarfile\n"+
            "worker="+encode(script("worker.sh").getBytes(UTF_8))+"\nhql="+encode(script("daily.sql").getBytes(UTF_8))+"\n"+
            script("launch.sh");
        check("OK".equals(space.client.execute(b.target(),script,60)),"NO_RECEIPT");
    }

    static boolean matches(com.fasterxml.jackson.databind.JsonNode node,Binding binding,String tag) {
        return node.path("id").asText().matches("application_"+binding.cluster()+"_[0-9]+") &&
            node.path("user").asText().equals(binding.actor()) &&
            node.path("name").asText().equals(tag) &&
            Arrays.asList(node.path("applicationTags").asText().split(",")).contains(tag);
    }

    // Only expose a name for an application independently recorded by the job tracker.
    // A YARN application name alone is neither a local run ID nor evidence of ownership.
    Snapshot.RunRef monitorRun(String profile, String cluster, com.fasterxml.jackson.databind.JsonNode app) {
        String name = app.path("name").asText();
        if (!name.startsWith("yp-")) return null;
        Run run = runs.get(name.substring(3));
        if (run == null) return null;
        Binding binding = run.plan.binding;
        if (!profile.equals(binding.profile()) || !cluster.equals(binding.cluster()) ||
            !matches(app, binding, name) ||
            run.apps.stream().noneMatch(a -> a.id().equals(app.path("id").asText()))) return null;
        return new Snapshot.RunRef(run.plan.id, run.plan.draft.name());
    }

    private List<App> applications(Review plan) {
        String tag="yp-"+plan.id;
        var result=new TreeMap<String,App>();
        var nodes=space.rm.read(plan.binding.url(),"apps?applicationTags="+tag).path("apps").path("app");
        for(var node:nodes){
            String id=node.path("id").asText();
            if (!matches(node,plan.binding,tag)) continue;
            result.put(id,new App(id,node.path("state").asText(),node.path("finalStatus").asText(),
                node.path("startedTime").asLong(),node.path("finishedTime").asLong(),node.path("progress").asDouble(),
                node.path("launchTime").asLong()>0?node.path("launchTime").asLong():null));
        }
        return List.copyOf(result.values());
    }

    void reconcile(String id) {
        Run r=runs.get(id);
        if (r.ended!=null) return;
        Review p=r.plan;
        if ("QUEUED".equals(r.state)) {
            // Verification is read-only. A stop or restart here is safe before handoff.
            try {
                space.verify(p.binding);
            } catch (RuntimeException ex) {
                synchronized(this) {
                    if (runs.get(id)==r) record(r.update("FAILED",List.of(),"","CHECK_CONNECTION",List.of()));
                }
                return;
            }
            synchronized(this) {
                if (runs.get(id)!=r) return;
                // On restart this worker may run before the optimizer's timeout/stop reconciler.
                if(invalidSibling(p) || store.activeSearch().filter(s->!s.canLaunch(id,Instant.now()) ||
                        s.trials().stream().flatMap(t->t.ids().stream()).map(this::find).anyMatch(Jobs::invalidInput)).isPresent() ||
                        store.haltedExperimentOwns(id)){
                    record(r.update("CANCELLED",List.of(),"","",List.of()));
                    return;
                }
                // A recovered queue entry must not launch against a stale idle observation.
                if(p.protection!=null && !p.protection.startsWith("run-") &&
                        (r.submitted.isAfter(Instant.now()) || Instant.now().isAfter(r.submitted.plusMillis(
                            EnvironmentGuard.Policy.configured().intervalMs()*3)))){
                    record(r.update("FAILED",List.of(),"","ENV_GAP",List.of()));
                    return;
                }
                // Persist the handoff before calling the client. Never retry a lost receipt.
                record(r.measured(r.history().with("dispatch",Instant.now().toEpochMilli()-r.submitted.toEpochMilli()))
                    .update("SUBMITTING",r.apps,r.log,"",List.of()));
            }
            try {
                launch(p);
            } catch (WorkError ex) {
                // Only failures known to precede the background handoff can finalize the run.
                if (!Set.of("KEY_MISSING","HOST_IDENTITY","COMPILE_FAILED","CLIENT_BUSY","BAD_USER",
                    "CLIENT_MANAGER","SOURCE_CHANGED","INPUT_CHANGED","CLIENT_RESOURCES","CLIENT_START_FAILED").contains(ex.getMessage())) throw ex;
                synchronized(this) {
                    var latest=runs.get(id);
                    record(latest.update(latest.stopping && !Tuning.invalidInput(ex.getMessage())?"CANCELLED":"FAILED",List.of(),"",ex.getMessage(),List.of()));
                }
            }
            return;
        }
        Binding b=p.binding;
        space.verify(b);
        var apps=applications(p);
        check(apps.stream().map(App::id).toList().containsAll(r.apps.stream().map(App::id).toList()),"MISSING_APP");
        String[] lines;
        String phase;
        try {
            String response=space.client.execute(b.target(), b.begin()+"run="+id+"\ncancel="+(r.stopping?"yes":"no")+"\n"+script("inspect.sh"),18);
            lines=response.split("\n",-1);
            phase=lines[0].split(" ")[0];
            check(!phase.equals("UNKNOWN"),"NO_RECEIPT");
            if (r.stopping) {
                for(App app:apps) if(!app.terminal()) {
                    space.client.execute(b.target(), b.begin()+"yarn application -kill "+app.id+" >/dev/null",25);
                }
            }
        } catch (WorkError failure) {
            // RM and the client can fail independently. Keep already verified application IDs.
            synchronized(this) {
                var latest=runs.get(id);
                if (latest.ended==null) record(latest.update("UNKNOWN",apps,latest.log,failure.getMessage(),List.of()));
            }
            return;
        }
        String tail=lines.length<2?"":new String(Base64.getDecoder().decode(lines[1]),UTF_8);
        boolean active=apps.stream().anyMatch(a->!a.terminal());
        var state=apps.isEmpty()?"SUBMITTING":apps.stream().anyMatch(a->"ACCEPTED".equals(a.state))?"WAITING":"RUNNING";
        String issue="";
        List<String> output=List.of();
        var trace=r.history().receipt(lines);
        if (!active && "DONE".equals(phase)) {
            int needed=p.draft.template.equals("daily")?2:1;
            if (apps.size()<needed) { state="UNKNOWN"; issue="MISSING_APP"; }
            else {
                long started=System.nanoTime();
                var bytes=Base64.getDecoder().decode(lines.length>=3?lines[2]:"");
                output=new String(bytes,UTF_8).lines().sorted().toList();
                boolean verified=apps.stream().allMatch(a->"SUCCEEDED".equals(a.result)) && output.equals(p.expected.lines());
                state=verified?"SUCCEEDED":"FAILED";
                if(!verified) issue="OUTPUT_MISMATCH";
                if (Set.of("access","sales").contains(p.draft.template)
                    && !tail.lines().anyMatch(line -> line.equals("YP_REJECTED "+p.expected.invalid()))) {
                    state="FAILED";
                    issue="COUNTER_MISMATCH";
                }
                trace=trace.with("verify",(System.nanoTime()-started)/1000000);
            }
        } else if (!active && ("FAILED".equals(phase)||"STOPPED".equals(phase))) {
            state=("STOPPED".equals(phase)||apps.stream().anyMatch(a->a.state.equals("KILLED")))?"CANCELLED":"FAILED";
            if ("FAILED".equals(state)) issue=tail.contains("unknown queue")?"UNKNOWN_QUEUE":"CLIENT_FAILED";
        } else if (r.stopping) state="STOPPING";
        String audit=invalidInput(r)?inputIssue(r):auditMarker(tail);
        if(!audit.isEmpty()){
            if(!issue.isEmpty()&&!issue.equals(audit))trace=trace.note(state,issue);
            issue=audit;
            state=active?"STOPPING":"FAILED";
            output=List.of();
        }
        synchronized(this) {
            Run latest=runs.get(id);
            if (!r.stopping && latest.stopping) return;
            record(latest.measured(trace).update(state,apps,tail,issue,output));
        }
    }
}
