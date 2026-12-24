package dev.yarnpilot;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import dev.yarnpilot.Experiments.Plan;
import dev.yarnpilot.Tuning.*;
import static dev.yarnpilot.Tuning.invalidInput;
import static dev.yarnpilot.Tuning.invalidInputs;
import static dev.yarnpilot.WorkError.check;

@RestController
@RequestMapping("/api/v1/work/optimizations")
final class Optimizations {
    record Draft(String experiment,Rules rules,int revision,Integer replay) {}
    record Version(int number,int limit,String search,Instant created,Integer restoredFrom) {}
    record Policy(List<Version> versions) {
        Version version(int n) {
            check(n>=1 && n<=versions.size(),"POLICY_CHANGED");
            return versions.get(n-1);
        }
    }
    record Search(String id,Draft draft,Instant created,Instant started,Instant ended,String state,String issue,
                  List<Trial> trials) {
        Search change(String next,String reason,Instant end) {
            return new Search(id,draft,created,started,end,next,reason,trials);
        }
        Search round(Trial trial,boolean replace) {
            var copy=new ArrayList<>(trials);
            if(replace)copy.removeLast();
            copy.add(trial);
            return new Search(id,draft,created,started,ended,state,issue,List.copyOf(copy));
        }
        Trial current(){
            return trials.isEmpty()||trials.getLast().ended()!=null ? null : trials.getLast();
        }
        boolean canLaunch(String run,Instant now){
            var trial=current();
            return "RUNNING".equals(state) && !invalidInput(issue) && !invalidInputs(trials) && trial!=null && trial.issue().isEmpty() && trial.ids().contains(run) &&
                now.isBefore(started.plusSeconds(draft.rules.totalSeconds())) &&
                now.isBefore(trial.started().plusSeconds(draft.rules.timeoutSeconds()));
        }
    }
    record Progress(String id,String state,List<String> apps) {}
    record View(Search search,List<Candidate> candidates,Verdict verdict,List<List<Progress>> runs,EnvironmentGuard.Book environment) {}
    record History(List<View> items,List<Version> versions,String activeExperiment) {}
    record Change(int revision,Integer restore) {}

    final EnvironmentGuard guard;
    private final WorkStore store;
    private final WorkSpace space;
    private final Jobs jobs;
    private final Datasets data;
    private final Experiments experiments;
    private final ExperimentReport reports;
    private final Map<String,Search> searches=new ConcurrentHashMap<>();
    private volatile Search active;

    Optimizations(WorkStore store,WorkSpace space,Jobs jobs,Datasets data,Experiments experiments,ExperimentReport reports) {
        this.guard=space.environment("optimization");
        this.store=store;
        this.space=space;
        this.jobs=jobs;
        this.data=data;
        this.experiments=experiments;
        this.reports=reports;
        for (var s:store.list("optimization",Search.class)) {
            searches.put(s.id,s);
            if(s.started!=null && s.ended==null)active=s;
        }
    }

    private Policy policy(String experiment){
        return store.get("policy",experiment,Policy.class).orElse(new Policy(List.of()));
    }

    List<Search> searchesFor(Set<String> experiments) {
        return searches.values().stream().filter(s -> experiments.contains(s.draft.experiment)).toList();
    }

    private Search owned(String id){
        var s=searches.get(id);
        check(s!=null,"PLAN_MISSING");
        experiments.owned(s.draft.experiment);
        return s;
    }

    private Search persist(Search s){
        store.save("optimization",s.id,s);
        searches.put(s.id,s);
        if(s.started!=null)active=s.ended==null?s:null;
        return s;
    }

    private Progress progress(String id){
        var run=jobs.find(id);
        return run==null ? new Progress(null,"PENDING",List.of()) :
            new Progress(id,run.state(),run.apps().stream().map(Jobs.App::id).toList());
    }

    // Re-read terminal evidence too: older builds could mask a bad input with a timeout.
    private String invalidReason(Search s){
        String issue=invalidInput(s.issue)?s.issue:"";
        for(var t:s.trials){
            if(invalidInput(t.issue()) && !"INPUT_CHANGED".equals(issue))issue=t.issue();
            for(String id:t.ids()){
                var cause=Jobs.inputIssue(jobs.find(id));
                if("INPUT_CHANGED".equals(cause))return cause;
                if(!cause.isEmpty() && issue.isEmpty())issue=cause;
            }
        }
        return issue;
    }
    private boolean compromised(Search s){return !invalidReason(s).isEmpty();}

    private View view(Search s){
        var rows=s.trials.stream().map(t->t.ids().stream().map(this::progress).toList()).toList();
        if(compromised(s)){
            var invalid=s.change(s.ended==null?"STOPPING":"FAILED",invalidReason(s),s.ended);
            return new View(invalid,List.of(),null,rows,guard.book(s.id));
        }
        var evidence=guard.book(s.id);
        if(!s.trials.isEmpty() && (!evidence.trusted(s.trials.stream().map(Trial::load).toList()) ||
            !experiments.detail(s.draft.experiment).comparable())){
            return new View(s,List.of(),null,rows,evidence);
        }
        if(s.ended!=null && s.state.equals("FINISHED") && !evidence.rounds().isEmpty()){
            var plan=experiments.owned(s.draft.experiment);
            var runs=new HashSet<String>();
            var apps=new HashSet<String>();
            for(var trial:s.trials){
                if(!trial.issue().isEmpty() && !"DEADLINE".equals(trial.issue()))continue;
                if(trial.ids().size()!=plan.slots().size())return new View(s,List.of(),null,rows,evidence);
                for(int i=0;i<trial.ids().size();i++){
                    String id=trial.ids().get(i);
                    var r=jobs.find(id);
                    if(!ExperimentReport.verifyRun(plan,i,id,r,runs,apps).isEmpty() ||
                        trial.load().at().isAfter(r.submitted()))return new View(s,List.of(),null,rows,evidence);
                }
            }
        }
        var results=s.draft.replay==null?Tuning.table(s.draft.rules,s.trials):List.<Candidate>of();
        var verdict="FINISHED".equals(s.state) && s.draft.replay==null ?
            Tuning.verdict(s.draft.rules,s.trials) : null;
        return new View(s,results,verdict,rows,evidence);
    }

    @GetMapping
    synchronized History list(@RequestParam String experiment){
        experiments.owned(experiment);
        var running=active;
        var items=searches.values().stream().filter(s->s.draft.experiment.equals(experiment))
            .sorted(Comparator.comparing(Search::created).reversed()).map(this::view).toList();
        return new History(items,policy(experiment).versions,running==null?null:running.draft.experiment);
    }

    @GetMapping("/{id}")
    View detail(@PathVariable String id){return view(owned(id));}

    private void checkRevision(Draft d){
        var policy=policy(d.experiment);
        check(d.revision==policy.versions.size(),"POLICY_CHANGED");
        if(d.replay!=null) {
            var source=owned(policy.version(d.replay).search);
            check(!compromised(source),"INPUT_CHANGED");
            check(view(source).verdict!=null && view(source).verdict.winner()!=null,"NOT_RECOMMENDED");
        }
        else if(d.revision>0)check(d.rules.baseline()==policy.version(d.revision).limit,"POLICY_CHANGED");
    }

    @PostMapping
    synchronized View save(@RequestHeader("Idempotency-Key") String id,
                           @RequestHeader(Datasets.CLIENT_HEADER) String checked,@RequestBody Draft draft){
        check(id.matches("[a-f0-9]{32}") && draft.experiment!=null && draft.rules!=null,"BAD_SEARCH");
        var p=experiments.owned(draft.experiment);
        check(p.binding().checked().toString().equals(checked),"SOURCE_CHANGED");
        if(searches.containsKey(id)){
            var previous=owned(id);
            check(previous.draft.equals(draft),"KEY_REUSED");
            return view(previous);
        }
        draft.rules.validate(p.slots().size());
        check(p.spec().critical()!=null || ("BATCH".equals(draft.rules.goal()) && draft.rules.deadlineSeconds()==null),"BAD_SEARCH");
        current(p);
        checkRevision(draft);
        // The completed A/B run is the user's correctness check. Never add a hidden warm-up job.
        check(experiments.detail(p.id()).state().equals("SUCCEEDED") &&
                reports.report(p.id()).validation().comparable(),"NEED_VERIFIED");
        var s=new Search(id,draft,Instant.now(),null,null,"READY","",List.of());
        store.insert("optimization",id,s,Map.of());
        searches.put(id,s);
        return view(s);
    }

    private void current(Plan p){
        check(space.client().filter(p.binding()::equals).isPresent(),"SOURCE_CHANGED");
    }

    @PostMapping("/{id}/start")
    View start(@PathVariable String id){
        var requested=Instant.now();
        var s=owned(id);
        if(s.started!=null)return view(s);
        var p=experiments.owned(s.draft.experiment);
        check(space.require().equals(p.binding()),"SOURCE_CHANGED");
        // Validate real bytes without holding the dispatch or cancellation lock.
        for(var slot:p.slots()){
            check("OK".equals(data.operation(p.binding(),"validate",slot.data(),Datasets.id(),null)),"INPUT_CHANGED");
        }
        check(reports.report(p.id()).validation().comparable(),"NEED_VERIFIED");
        synchronized(this){
            s=owned(id);
            if(s.started!=null)return view(s);
            checkRevision(s.draft);
            synchronized(data){
                for(var slot:p.slots())
                    check(data.get(p.binding(),slot.data().id()).equals(slot.data()),"INPUT_CHANGED");
                store.requireWorkspaceIdle(p.binding().profile());
                data.protect("optimization",id,p.binding(),p.slots().stream().map(Experiments.Slot::data).toList());
                synchronized(jobs){
                    synchronized(store){
                        current(p);
                        store.requireWorkspaceIdle(p.binding().profile());
                        guard.begin(id,requested);
                        return view(persist(new Search(id,s.draft,s.created,Instant.now(),null,"RUNNING","",List.of())));
                    }
                }
            }
        }
    }

    @PostMapping("/{id}/stop")
    synchronized View stop(@PathVariable String id){
        var s=owned(id);
        check(s.started!=null,"NOT_STARTED");
        if(s.ended!=null)return view(s);
        synchronized(jobs){
            if(!"STOPPING".equals(s.state))s=persist(s.change("STOPPING","CANCELLED",null));
            advance(s,experiments.owned(s.draft.experiment),null,Instant.now());
            return view(owned(id));
        }
    }

    // Version changes never mutate an experiment or submit work.
    @PostMapping("/{id}/versions")
    synchronized Policy change(@PathVariable String id,@RequestBody Change request){
        var s=owned(id);
        String experiment=s.draft.experiment;
        var p=experiments.owned(experiment);
        if(request.restore==null){
            current(p);
            var decision=view(s).verdict;
            check(decision!=null && decision.winner()!=null,"NOT_RECOMMENDED");
            synchronized(data){
                for(var slot:p.slots()){
                    check(slot.data().equals(data.get(p.binding(),slot.data().id())),"INPUT_CHANGED");
                    check("OK".equals(data.operation(p.binding(),"validate",slot.data(),Datasets.id(),null)),"INPUT_CHANGED");
                }
                return applyPolicy(s,p,request);
            }
        }
        return applyPolicy(s,p,request);
    }

    private Policy applyPolicy(Search s,Plan p,Change request){
        String id=s.id,experiment=s.draft.experiment;
        synchronized(store){
            current(p);
            store.requireIdle();
            var policy=policy(experiment);
            check(request.revision==policy.versions.size(),"POLICY_CHANGED");
            var copy=new ArrayList<>(policy.versions);
            var now=Instant.now();
            if(request.restore==null){
                var verdict=view(s).verdict;
                check(verdict!=null && verdict.winner()!=null && s.draft.revision==request.revision,"NOT_RECOMMENDED");
                if(copy.isEmpty())copy.add(new Version(1,s.draft.rules.baseline(),id,now,null));
                copy.add(new Version(copy.size()+1,verdict.winner(),id,now,null));
            } else {
                var old=policy.version(request.restore);
                check(!compromised(owned(old.search)),"INPUT_CHANGED");
                check(view(s).verdict!=null && view(s).verdict.winner()!=null,"NOT_RECOMMENDED");
                check(request.restore<request.revision && old.search.equals(id),"POLICY_CHANGED");
                copy.add(new Version(copy.size()+1,old.limit,old.search,now,old.number));
            }
            var next=new Policy(List.copyOf(copy));
            store.save("policy",experiment,next);
            return next;
        }
    }

    @Scheduled(fixedDelay=500)
    void tick(){
        var s=active;
        if(s==null)return;
        var p=experiments.owned(s.draft.experiment);
        if(s.current()!=null)guard.observe(s.id,p,s.current().ids(),jobs);
        synchronized(this){
            if(s!=active)return;
            synchronized(jobs){if(!advance(s,p,null,Instant.now()))return;}
        }
        var load=guard.poll(s.id,p);
        if(load==null)return;
        synchronized(this){
            if(s!=active)return;
            synchronized(jobs){advance(s,p,load,Instant.now());}
        }
    }

    private Next nextTrial(Search s) {
        if(s.draft.replay==null)return Tuning.next(s.draft.rules,s.trials);
        return s.trials.isEmpty()?new Next("REPLAY",policy(s.draft.experiment).version(s.draft.replay).limit):null;
    }

    // The end of the last measured round, not a later scheduler tick, determines the outcome.
    private Search completed(Search s) {
        var last=s.trials.getLast();
        boolean failed=s.draft.replay!=null && !last.valid();
        return s.change(failed?"FAILED":"FINISHED",failed?last.issue():"",last.ended());
    }

    private static String missingLoad(ExperimentLoad load) {
        if(!load.reason().isEmpty())return load.reason();
        return load.activeNodes()==null || load.activeNodes()==0 ? "NO_NODES" : "";
    }

    // Ask for an observation only when a round can start. Stop wins over a slow response.
    private boolean advance(Search s,Plan p,EnvironmentGuard.Sample sample,Instant now){
        var rules=s.draft.rules;
        var deadline=s.started.plusSeconds(rules.totalSeconds());
        var trial=s.current();
        if(compromised(s)){
            if(trial==null){
                persist(s.change("FAILED",invalidReason(s),now));
                return false;
            }
            if(!invalidInput(s.issue))s=persist(s.change("STOPPING",invalidReason(s),null));
            process(s,p,now);
            return false;
        }
        if("RUNNING".equals(s.state)){
            var book=guard.book(s.id);
            String issue=book.problem();
            if(issue.isEmpty() && !experiments.detail(p.id()).comparable())issue="ENV_UNKNOWN";
            if(issue.isEmpty() && trial==null && !s.trials.isEmpty() &&
                (book.rounds().size()<s.trials.size() || book.rounds().get(s.trials.size()-1).sealed()==null))
                issue="ENV_UNKNOWN";
            if(!issue.isEmpty()){
                if(trial==null)persist(s.change("INCOMPLETE",issue,now));
                else process(persist(s.change("STOPPING",issue,null)),p,now);
                return false;
            }
            // RC1 could persist the last trial separately from its terminal search state.
            if(trial==null && !s.trials.isEmpty() && nextTrial(s)==null){
                var last=s.trials.getLast();
                persist(last.ended().isAfter(deadline)?s.change("TOTAL_TIMEOUT","TOTAL_TIMEOUT",now):completed(s));
                return false;
            }
            if(trial!=null && !now.isBefore(deadline) && !trial.ids().isEmpty()){
                // All responses can arrive on time even when a restart delays their aggregation.
                Instant end=trial.started();
                for(String id:trial.ids()){
                    var run=jobs.find(id);
                    if(run==null || run.ended()==null || run.ended().isAfter(deadline)){end=null;break;}
                    if(run.ended().isAfter(end))end=run.ended();
                }
                if(end!=null){
                    process(s,p,end);
                    return false;
                }
            }
        }
        if(!"STOPPING".equals(s.state) && !now.isBefore(deadline))
            s=persist(s.change("STOPPING","TOTAL_TIMEOUT",null));
        if(trial!=null){
            // A crash can leave reserved IDs without a single queued run. Keep the IDs and
            // original timeout, but never dispatch on a sample taken before the interruption.
            if("RUNNING".equals(s.state) && trial.issue().isEmpty() &&
                    now.isBefore(trial.started().plusSeconds(rules.timeoutSeconds())) &&
                    trial.ids().stream().noneMatch(id->jobs.find(id)!=null)){
                if(sample==null)return true;
                var load=guard.admit(s.id,s.trials.size()-1,sample);
                if(load==null)return false;
                String issue=missingLoad(load);
                var sampled=new Trial(trial.phase(),trial.limit(),trial.ids(),load,now,
                        issue.isEmpty()?null:now,null,null,issue);
                s=s.round(sampled,true);
                if(!issue.isEmpty()){
                    persist(s.change("INCOMPLETE",issue,now));
                    return false;
                }
                persist(s);
            }
            process(s,p,now);
            return false;
        }
        if("STOPPING".equals(s.state)){
            persist(s.change(s.issue,s.issue,now));
            return false;
        }
        if(s.trials.size()>=rules.maxRounds()){
            persist(s.change("BUDGET_EXHAUSTED","BUDGET_EXHAUSTED",now));
            return false;
        }
        if(sample==null)return true;
        var load=guard.admit(s.id,s.trials.size(),sample);
        if(load==null)return false;
        String issue=missingLoad(load);
        if(!issue.isEmpty()){
            persist(s.change("INCOMPLETE",issue,now));
            return false;
        }
        var next=nextTrial(s);
        var ids=p.slots().stream().map(slot->Datasets.id()).toList();
        var t=new Trial(next.phase(),next.limit(),ids,load,now,null,null,null,"");
        // Persist all slot IDs before the first enqueue. Restarts reuse the same IDs.
        process(persist(s.round(t,false)),p,now);
        return false;
    }

    private void process(Search s,Plan p,Instant now){
        var t=s.current();
        boolean stopping="STOPPING".equals(s.state);
        var rules=s.draft.rules;
        boolean timeout=!now.isBefore(t.started().plusSeconds(rules.timeoutSeconds()));
        String failure=t.issue();
        boolean invalid=invalidInput(s.issue)||invalidInput(failure);
        var runs=new HashSet<String>();
        var apps=new HashSet<String>();
        for(var earlier:s.trials){
            if(earlier==t)break;
            for(var id:earlier.ids()){
                var old=jobs.find(id);
                if(old!=null)old.apps().forEach(app->apps.add(app.id()));
            }
        }
        int live=0;
        var pending=new ArrayList<Integer>();
        long first=Long.MAX_VALUE,last=0,critical=0;
        for(int i=0;i<t.ids().size();i++){
            var id=t.ids().get(i);
            var run=jobs.find(id);
            if(run==null){pending.add(i);continue;}
            first=Math.min(first,run.submitted().toEpochMilli());
            if(run.ended()==null){
                if(stopping||timeout)run=jobs.stop(id);
                if(run.ended()==null){live++;continue;}
            }
            var reason=ExperimentReport.verifyRun(p,i,id,run,runs,apps);
            if(Jobs.invalidInput(run)||invalidInput(reason))invalid=true;
            else if(failure.isEmpty()&&!reason.isEmpty())failure=reason;
            long end=run.ended().toEpochMilli();
            last=Math.max(last,end);
            if(p.spec().tasks().get(i).template().equals(p.spec().critical()))critical=end;
            if(end<run.submitted().toEpochMilli() && failure.isEmpty())failure="INVALID_TIME";
        }
        if(invalid){
            String cause=invalidReason(s);
            if(cause.isEmpty())cause="INPUT_CHANGED";
            var blocked=s.round(t.finish(live==0?now:null,null,null,cause),true);
            persist(blocked.change(live==0?"FAILED":"STOPPING",cause,live==0?now:null));
            return;
        }
        if(stopping)failure=s.issue;
        else if(timeout && (live>0 || !pending.isEmpty() || last>t.started().plusSeconds(rules.timeoutSeconds()).toEpochMilli() ||
                 failure.equals("CANCELLED")))failure="ROUND_TIMEOUT";
        if(live>0 && !failure.isEmpty()){
            if(!failure.equals(t.issue()))persist(s.round(t.finish(null,null,null,failure),true));
            return;
        }
        if(failure.isEmpty() && !pending.isEmpty() && !guard.canContinue(s.id,s.trials.size()-1)){
            failure="ENV_UNKNOWN";
        }
        if(failure.isEmpty() && !pending.isEmpty()){
            for(int i:pending){
                if(live>=t.limit())break;
                var slot=p.slots().get(i);
                String id=t.ids().get(i);
                String template=p.spec().tasks().get(i).template();
                var name=p.spec().name()+" · "+s.trials.size()+" ×"+t.limit()+" · "+template;
                var draft=new Jobs.Draft(name,template,slot.data().id(),p.spec().queue());
                jobs.enqueue(new Jobs.Review(id,draft,slot.data(),p.binding(),
                    p.binding().target().root()+"/"+Datasets.output("optimizations",template,id,s.started()),slot.expected(),null,"optimization-"+s.id));
                live++;
            }
            return;
        }
        if(live>0)return;
        if(failure.isEmpty()){
            var proof=guard.book(s.id).last();
            if(proof==null || proof.index()!=s.trials.size()-1)failure="ENV_UNKNOWN";
            else if(proof.open())return;
        }
        Long elapsed=null,delivery=null;
        if(failure.isEmpty()){
            boolean legacy="CRITICAL".equals(rules.goal()) || rules.deadlineSeconds()!=null;
            if(last<=first || (legacy && critical<=first))failure="INVALID_TIME";
            else {
                elapsed=last-first;
                if(legacy)delivery=critical-first;
                if(rules.deadlineSeconds()!=null && delivery>rules.deadlineSeconds()*1000L)failure="DEADLINE";
            }
        }
        var done=s.round(t.finish(now,elapsed,delivery,failure),true);
        if(stopping)done=done.change(s.issue.startsWith("ENV_")?"INCOMPLETE":s.issue,s.issue,now);
        else if(failure.startsWith("ENV_"))done=done.change("INCOMPLETE",failure,now);
        else if(nextTrial(done)==null)done=completed(done);
        persist(done);
    }
}
