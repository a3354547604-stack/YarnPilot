package dev.yarnpilot;

import dev.yarnpilot.Jobs.*;
import dev.yarnpilot.WorkSpace.Binding;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;

import static dev.yarnpilot.WorkError.check;

@RestController
@RequestMapping("/api/v1/work/experiments")
final class Experiments {
    record Choice(String template, String input) {}
    record Spec(String name, String queue, List<Choice> tasks, String critical, int limit,
                Integer repeats, Integer budget, Integer deadlineSeconds) {
        Spec {
            // Missing fields are the original alpha.1 single-pair contract.
            if (repeats==null) repeats=1;
            if (budget==null && tasks!=null) budget=tasks.size()*2*repeats;
        }
        Spec(String name,String queue,List<Choice> tasks,String critical,int limit) {
            this(name,queue,tasks,critical,limit,null,null,null);
        }
    }

    record Slot(Datasets.Data data, Samples.Expected expected, String serial, String parallel,
                List<String> additional) {
        String id(int round) {
            return switch(round) {
                case 0 -> serial;
                case 1 -> parallel;
                default -> additional.get(round-2);
            };
        }
    }
    record Plan(String id, Spec spec, Binding binding, List<Slot> slots, Instant created) {}
    record Batch(String id, Instant started, Instant ended, String state, String issue,
                 Map<Integer,ExperimentLoad> loads) {
        Batch {
            loads=loads==null ? Map.of() : Map.copyOf(loads);
        }
        Batch change(String next, String reason, boolean done) {
            return new Batch(id, started, done ? Instant.now() : null, next, reason,loads);
        }
        Batch measured(int index, ExperimentLoad load) {
            var updated=new HashMap<>(loads);
            updated.put(index,load);
            return new Batch(id,started,ended,state,issue,updated);
        }
    }
    record Task(String template, String file, int version, String sha, int rows, String runId,
                String state, String issue, Long submitted, Long ended, List<App> apps) {}
    record Round(int limit, Long start, Long end, Long elapsedMs, Long criticalMs, List<Task> tasks,
                 ExperimentLoad load, Boolean onTime) {
        // Count jobs, not applications. A Hive job can have several intervals.
        @com.fasterxml.jackson.annotation.JsonProperty("peakLaunchedJobs")
        Integer peakLaunchedJobs(){
            if(tasks.isEmpty() || tasks.stream().anyMatch(t->t.ended==null || t.apps.isEmpty() ||
                t.apps.stream().anyMatch(a->a.launched()==null || a.launched()<a.started() ||
                    a.finished()<=a.launched())))return null;
            var launches=new TreeSet<Long>();
            for(var t:tasks)for(var app:t.apps)launches.add(app.launched());
            int peak=0;
            for(long at:launches){
                int active=0;
                for(var t:tasks)
                    if(t.apps.stream().anyMatch(a->a.launched()<=at && at<a.finished()))active++;
                peak=Math.max(peak,active);
            }
            return peak;
        }
        @com.fasterxml.jackson.annotation.JsonProperty("launchOverlap")
        Boolean launchOverlap(){
            var peak=peakLaunchedJobs();
            return limit<2 || peak==null?null:peak>1;
        }
    }
    record Stats(Double elapsedMs,Double criticalMs) {}
    record View(String id, Spec spec, Instant created, Instant started, Instant ended, String state, String issue,
                String mode, String actor, String cluster, String root, Instant checked, List<Round> rounds,
                Double speedup, Double reduction, long used, Stats serialMedian, Stats parallelMedian,
                String loadComparison,boolean optimizing,EnvironmentGuard.Book environment,boolean comparable) {}

    final EnvironmentGuard guard;
    private final Jobs jobs;
    private final WorkSpace space;
    private final Datasets datasets;
    private final WorkStore store;
    private final Map<String,Plan> plans=new ConcurrentHashMap<>();
    private final Map<String,Batch> batches=new ConcurrentHashMap<>();

    Experiments(Jobs jobs, WorkSpace space, Datasets datasets, WorkStore store) {
        this.guard=space.environment("experiment");
        this.jobs=jobs;
        this.space=space;
        this.datasets=datasets;
        this.store=store;
        for (Plan p:store.list("plan",Plan.class)) plans.put(p.id,p);
        for (Batch b:store.list("experiment",Batch.class)) batches.put(b.id,b);
    }

    Plan owned(String id) {
        Plan plan=plans.get(id);
        check(plan!=null && plan.binding.profile().equals(space.profile().id()),"PLAN_MISSING");
        return plan;
    }

    Collection<Plan> plansFor(String profile) {
        return plans.values().stream().filter(p -> p.binding.profile().equals(profile)).toList();
    }

    record Sampling(String experiment,int round,Binding binding,String queue,List<String> runs) {}

    // Capture only local identifiers under the dispatch lock. No network I/O here.
    synchronized Sampling sampling() {
        for (Batch batch:batches.values()) {
            if (batch.ended!=null) continue;
            var plan=plans.get(batch.id);
            for (int i=0;i<plan.spec.repeats*2;i++) {
                var ids=new ArrayList<String>();
                for (var slot:plan.slots) {
                    var run=jobs.find(slot.id(i));
                    if (run!=null && run.ended()==null) ids.add(slot.id(i));
                }
                if (!ids.isEmpty())
                    return new Sampling(plan.id,i,plan.binding,plan.spec.queue,List.copyOf(ids));
            }
        }
        return null;
    }

    @PostMapping("/plans")
    View save(@RequestHeader("Idempotency-Key") String id, @RequestHeader("X-YarnPilot-Client") String checked,
              @RequestBody Spec spec) {
        check(id.matches("[a-f0-9]{32}"),"BAD_PLAN");
        if (plans.containsKey(id)) return previous(id,checked,spec);
        check(spec.name!=null && !spec.name.isBlank() && spec.name.length()<=40 &&
            spec.name.chars().noneMatch(Character::isISOControl),"BAD_NAME");
        check(spec.tasks!=null && spec.tasks.size()>=2 && spec.tasks.size()<=4 &&
            spec.limit>=2 && spec.limit<=spec.tasks.size(),"BAD_PLAN");
        check(spec.repeats>=1 && spec.repeats<=5 && spec.budget>=1 &&
            spec.budget<=spec.tasks.size()*2*spec.repeats,"BAD_BUDGET");
        check(spec.deadlineSeconds==null || (spec.deadlineSeconds>0 && spec.deadlineSeconds<=86400),"BAD_DEADLINE");
        var templates=new HashSet<String>();
        for (var task:spec.tasks) {
            check(task!=null && task.input!=null && task.template!=null &&
                Samples.FORMATS.containsKey(task.template) && templates.add(task.template),"BAD_PLAN");
        }
        // Older clients may still supply a focal job and its deadline. Never infer one.
        check(spec.critical==null ? spec.deadlineSeconds==null : templates.contains(spec.critical),"BAD_PLAN");
        var binding=space.require();
        check(binding.checked().toString().equals(checked),"SOURCE_CHANGED");
        var slots=new ArrayList<Slot>();
        for (var task:spec.tasks) {
            var review=jobs.prepare(new Draft(spec.name,task.template,task.input,spec.queue),binding);
            var ids=new ArrayList<String>();
            for (int i=2;i<spec.repeats*2;i++) ids.add(Datasets.id());
            slots.add(new Slot(review.data(),review.expected(),review.id(),Datasets.id(),List.copyOf(ids)));
        }
        var plan=new Plan(id,spec,binding,List.copyOf(slots),Instant.now());
        synchronized(this) {
            if (plans.containsKey(id)) return previous(id,checked,spec);
            sameClient(plan);
            store.insert("plan",id,plan,Map.of());
            plans.put(id,plan);
        }
        return view(plan);
    }

    private View previous(String id,String checked,Spec spec) {
        var plan=owned(id);
        check(plan.spec.equals(spec) && plan.binding.checked().toString().equals(checked),"KEY_REUSED");
        return view(plan);
    }

    private void sameClient(Plan plan) {
        check(space.client().filter(plan.binding::equals).isPresent(),"SOURCE_CHANGED");
    }

    @GetMapping
    List<View> history() {
        var profile=space.profile().id();
        String active=store.activeSearch().map(s->s.draft().experiment()).orElse(null);
        return plans.values().stream().filter(p->p.binding.profile().equals(profile))
            .sorted(Comparator.comparing(Plan::created).reversed()).map(p->view(p,p.id.equals(active))).toList();
    }

    @GetMapping("/{id}")
    View detail(@PathVariable String id) { return view(owned(id)); }

    record InputCheck(String template,int rows,int skipped,long units,long cents) {}
    record Capacity(Long queueMB,Long requestMB,Long slots,List<InputCheck> inputs) {}

    // Estimate queue-wide AM memory only. Hive may start different applications.
    static Capacity estimate(Plan p,Long queueMB){
        var inputs=java.util.stream.IntStream.range(0,p.slots.size()).mapToObj(i->{
            var slot=p.slots.get(i);
            var expected=slot.expected;
            return new InputCheck(p.spec.tasks.get(i).template,slot.data.rows(),
                expected.invalid(),expected.units(),expected.cents());
        }).toList();
        if(p.spec.tasks.stream().anyMatch(t->t.template.equals("daily")))
            return new Capacity(queueMB,null,null,inputs);
        var info=p.binding.info();
        try {
            long mb=Integer.parseInt(info.get("mrAM"));
            long step=Integer.parseInt(info.get("allocationStep"));
            if(mb>0 && step>0){
                long request=((mb+step-1)/step)*step;
                return new Capacity(queueMB,request,queueMB==null?null:queueMB/request,inputs);
            }
        } catch(NumberFormatException ignored){ /* A historical client may lack the hints. */ }
        return new Capacity(queueMB,null,null,inputs);
    }

    @GetMapping("/{id}/capacity")
    Capacity capacity(@PathVariable String id){
        var p=owned(id);
        sameClient(p);
        var b=p.binding;
        Long limit=null;
        try {
            limit=space.rm.timed(()->{
                if(!b.cluster().equals(space.rm.id(b.url())))return null;
                var root=space.rm.read(b.url(),"scheduler").at("/scheduler/schedulerInfo");
                var queues=new ArrayList<com.fasterxml.jackson.databind.JsonNode>();
                ResourceHistory.collect(root,p.spec.queue,"",queues,0);
                if(queues.size()!=1 || !b.cluster().equals(space.rm.id(b.url())))return null;
                var q=queues.getFirst();
                if(!"RUNNING".equals(q.path("state").asText()))return null;
                return Snapshot.count(q.path("AMResourceLimit"),"memory");
            });
        } catch(ResourceManager.Failure ignored){ /* advisory only */ }
        sameClient(p);
        return estimate(p,limit);
    }

    @PostMapping("/{id}/start")
    @ResponseStatus(HttpStatus.ACCEPTED)
    View start(@PathVariable String id) {
        var requested=Instant.now();
        var plan=owned(id);
        if (batches.containsKey(id)) return view(plan);
        check(space.require().equals(plan.binding),"SOURCE_CHANGED");
        synchronized(this) {
            if (batches.containsKey(id)) return view(plan);
            synchronized(datasets) {
                var refs=new HashMap<String,String>();
                for (Slot slot:plan.slots) {
                    var data=datasets.get(plan.binding,slot.data.id());
                    check(data.sha().equals(slot.data.sha()),"INPUT_CHANGED");
                    refs.put(id+"-"+slot.serial,data.id());
                }
                store.requireIdle();
                datasets.protect("experiment",id,plan.binding,plan.slots.stream().map(Slot::data).toList());
                synchronized(store) {
                    sameClient(plan);
                    store.requireIdle();
                    var batch=new Batch(id,Instant.now(),null,"RUNNING","",Map.of());
                    guard.begin(id,requested);
                    store.insert("experiment",id,batch,refs);
                    batches.put(id,batch);
                }
            }
        }
        return view(plan);
    }

    private void persist(Batch batch) {
        store.save("experiment",batch.id,batch);
        batches.put(batch.id,batch);
    }

    @PostMapping("/{id}/stop")
    synchronized View stop(@PathVariable String id) {
        var plan=owned(id);
        var batch=batches.get(id);
        check(batch!=null,"NOT_STARTED");
        synchronized(jobs) {
            if (batch.ended==null) {
                if (!"STOPPING".equals(batch.state)) persist(batch.change("STOPPING",batch.issue,false));
                advance(plan,batches.get(id),null);
            }
        }
        return view(plan);
    }

    @Scheduled(fixedDelay=500)
    void tick() {
        for (var batch:batches.values()) {
            if (batch.ended!=null) continue;
            Plan plan=plans.get(batch.id);
            var last=guard.book(batch.id).last();
            if(last!=null && last.open())guard.observe(batch.id,plan,
                plan.slots.stream().map(slot->slot.id(last.index())).toList(),jobs);
            synchronized(this) {
                if (batches.get(batch.id)!=batch) continue;
                synchronized(jobs) {
                    if (!advance(plan,batch,null)) continue;
                }
            }
            // Neither stop nor job reconciliation may wait on a slow metrics endpoint.
            var sample=guard.poll(batch.id,plan);
            if(sample==null)continue;
            synchronized(this) {
                if (batches.get(batch.id)!=batch) continue;
                synchronized(jobs) { advance(plan,batch,sample); }
            }
        }
    }

    // True requests a fresh observation immediately before admitting the round.
    private boolean advance(Plan plan, Batch batch, EnvironmentGuard.Sample sample) {
        boolean stopping=batch.state.equals("STOPPING");
        // Inspect every admitted round before finalizing. An earlier completed round must not
        // make a draining batch appear idle while a later sibling is still running.
        String invalid=Tuning.invalidInput(batch.issue)?batch.issue:"";
        List<Run> admitted=new ArrayList<>();
        for(int round=0;round<2*plan.spec.repeats;round++)for(var slot:plan.slots){
            var run=jobs.find(slot.id(round));
            if(run==null)continue;
            admitted.add(run);
            if(Jobs.invalidInput(run) && !"INPUT_CHANGED".equals(invalid))invalid=Jobs.inputIssue(run);
        }
        if(!invalid.isEmpty()){
            boolean live=false;
            for(var run:admitted){
                if(run.ended()==null && jobs.stop(run.plan().id()).ended()==null)live=true;
            }
            if(!live)persist(batch.change("INCOMPLETE",invalid,true));
            else if(!invalid.equals(batch.issue))persist(batch.change("DRAINING",invalid,false));
            return false;
        }
        int used=0;
        for (int round=0;round<2*plan.spec.repeats;round++) {
            boolean serial=round%2==0;
            int limit=serial?1:plan.spec.limit;
            int active=0;
            String failure="";
            List<Integer> pending=new ArrayList<>();
            for (int i=0;i<plan.slots.size();i++) {
                var slot=plan.slots.get(i);
                Run run=jobs.find(slot.id(round));
                if (run==null) { pending.add(i); continue; }
                used++;
                if (stopping && run.ended()==null) run=jobs.stop(run.plan().id());
                if (run.ended()==null) active++;
                else if (!"SUCCEEDED".equals(run.state())) {
                    failure=run.issue().isBlank()?run.state():run.issue();
                } else if (round>0 && !run.output().equals(jobs.find(slot.serial).output())) {
                    failure="OUTPUT_MISMATCH";
                }
            }
            if (failure.isEmpty() && pending.isEmpty() && active==0) {
                var evidence=guard.book(batch.id).rounds();
                if(!stopping && evidence.size()>round && evidence.get(round).sealed()==null)return false;
                continue;
            }
            if (stopping) {
                if (active==0) persist(batch.change("CANCELLED",batch.issue,true));
                return false;
            }
            if (!failure.isEmpty()) {
                if (active==0) persist(batch.change("INCOMPLETE",failure,true));
                else if (!batch.state.equals("DRAINING")) persist(batch.change("DRAINING",failure,false));
                return false;
            }
            if (used>=plan.spec.budget) {
                if (active==0) persist(batch.change("BUDGET_EXHAUSTED","BUDGET_EXHAUSTED",true));
                return false;
            }
            if(pending.size()!=plan.slots.size() && !guard.canContinue(batch.id,round)){
                if(active==0)persist(batch.change("INCOMPLETE","ENV_UNKNOWN",true));
                return false;
            }
            if (pending.size()==plan.slots.size()) {
                if (sample==null) return true;
                var load=guard.admit(batch.id,round,sample);
                if(load==null)return false;
                if(!load.reason().isEmpty()){
                    persist(batch.change("INCOMPLETE",load.reason(),true));
                    return false;
                }
                persist(batch.measured(round,load));
            }
            for (int index:pending) {
                if (active>=limit || used>=plan.spec.budget) break;
                var slot=plan.slots.get(index);
                String id=slot.id(round);
                String template=plan.spec.tasks.get(index).template;
                String group=plan.spec.repeats>1?(round/2+1)+"-":"";
                String name=plan.spec.name+" · "+group+(serial?"A":"B")+(index+1)+" · "+template;
                var draft=new Draft(name,template,slot.data.id(),plan.spec.queue);
                var review=new Review(id,draft,slot.data,plan.binding,
                    plan.binding.target().root()+"/"+Datasets.output("experiments",template,id,batch.started),slot.expected,null,"experiment-"+plan.id);
                jobs.enqueue(review);
                active++;
                used++;
            }
            return false;
        }
        persist(batch.change("SUCCEEDED","",true));
        return false;
    }

    private Round round(Plan p,Batch batch,int index) {
        var tasks=new ArrayList<Task>();
        Long start=null, end=null, critical=null;
        boolean complete=true;
        for (int i=0;i<p.slots.size();i++) {
            var slot=p.slots.get(i);
            var template=p.spec.tasks.get(i).template;
            Run r=jobs.find(slot.id(index));
            var d=slot.data;
            Long submitted=r==null ? null : r.submitted().toEpochMilli();
            Long ended=r==null || r.ended()==null ? null : r.ended().toEpochMilli();
            if(submitted!=null && (start==null || submitted<start)) start=submitted;
            if(ended==null || ended<submitted || !"SUCCEEDED".equals(r.state())) complete=false;
            else {
                if(end==null || ended>end) end=ended;
                if(template.equals(p.spec.critical)) critical=ended;
            }
            tasks.add(new Task(template,d.name(),d.version(),d.sha(),d.rows(),r==null?null:slot.id(index),
                r==null?"PENDING":r.state(),r==null?"":r.issue(),submitted,ended,r==null?List.of():r.apps()));
        }
        Long delivery=critical!=null && critical>=start ? critical-start : null;
        Boolean onTime=delivery==null || p.spec.deadlineSeconds==null ? null :
            delivery<=p.spec.deadlineSeconds*1000L;
        var load=batch==null ? null : batch.loads.get(index);
        if (load==null && start!=null) load=ExperimentLoad.absent("LEGACY",null);
        return new Round(index%2==0?1:p.spec.limit,start,complete?end:null,
            complete && end>=start ? end-start : null,delivery,tasks,load,onTime);
    }

    static Double median(List<Long> values) {
        if (values.isEmpty() || values.stream().anyMatch(Objects::isNull)) return null;
        var sorted=values.stream().sorted().toList();
        int n=sorted.size();
        return sorted.get((n-1)/2)/2.0+sorted.get(n/2)/2.0;
    }

    private static Stats stats(List<Round> rounds,int offset) {
        var elapsed=new ArrayList<Long>();
        var critical=new ArrayList<Long>();
        for (int i=offset;i<rounds.size();i+=2) {
            elapsed.add(rounds.get(i).elapsedMs);
            critical.add(rounds.get(i).criticalMs);
        }
        return new Stats(median(elapsed),median(critical));
    }

    private View view(Plan p) {
        return view(p,store.activeSearch().filter(s->s.draft().experiment().equals(p.id)).isPresent());
    }

    private View view(Plan p,boolean optimizing) {
        var batch=batches.get(p.id);
        var rounds=new ArrayList<Round>();
        for (int i=0;i<p.spec.repeats*2;i++) rounds.add(round(p,batch,i));
        long used=rounds.stream().flatMap(r->r.tasks.stream()).filter(t->t.runId!=null).count();
        boolean invalid=batch!=null && (Tuning.invalidInput(batch.issue) ||
            rounds.stream().flatMap(r->r.tasks.stream()).filter(t->t.runId!=null)
                .anyMatch(t->Jobs.invalidInput(jobs.find(t.runId))));
        boolean valid=batch!=null && !invalid && batch.state.equals("SUCCEEDED") &&
            rounds.stream().allMatch(r->r.elapsedMs!=null && r.elapsedMs>0);
        var environment=batch==null?new EnvironmentGuard.Book(List.of()):guard.book(p.id);
        valid=valid && environment.trusted(rounds.stream().map(Round::load).toList());
        if(valid){
            var ids=new HashSet<String>();
            var apps=new HashSet<String>();
            for(int i=0;i<rounds.size();i++)for(int k=0;k<p.slots.size();k++){
                var id=p.slots.get(k).id(i);
                if(rounds.get(i).load.at().isAfter(jobs.find(id).submitted()))valid=false;
                if(!ExperimentReport.verifyRun(p,k,id,jobs.find(id),ids,apps).isEmpty())valid=false;
            }
        }
        Stats a=valid ? stats(rounds,0) : null;
        Stats b=valid ? stats(rounds,1) : null;
        var target=p.binding.target();
        return new View(p.id,p.spec,p.created,batch==null?null:batch.started,batch==null?null:batch.ended,
            batch==null?"READY":invalid && batch.ended!=null?"INCOMPLETE":batch.state,
            invalid && !Tuning.invalidInput(batch.issue)?"INPUT_CHANGED":batch==null?"":batch.issue,target.mode(),p.binding.actor(),
            p.binding.cluster(),target.root(),p.binding.checked(),rounds,
            valid?a.elapsedMs/b.elapsedMs:null,valid?1.0-b.elapsedMs/a.elapsedMs:null,
            used,a,b,ExperimentLoad.compare(rounds.stream().map(Round::load).toList()),optimizing,environment,valid);
    }
}
