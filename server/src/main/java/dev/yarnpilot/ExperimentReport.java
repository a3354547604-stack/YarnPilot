package dev.yarnpilot;

import dev.yarnpilot.Experiments.*;
import dev.yarnpilot.ResourceHistory.*;
import java.util.*;
import java.util.function.Function;
import org.springframework.web.bind.annotation.*;

import static dev.yarnpilot.WorkError.check;

/** Rebuild a read-only comparison from the saved plan, terminal runs and observations. */
@RestController
@RequestMapping("/api/v1/work/experiments")
final class ExperimentReport {
    record Time(Double value,String unit,String source,boolean estimated,String reason) {
        static Time ms(Number n,String reason) {
            return new Time(n==null?null:n.doubleValue(),"ms","PLATFORM",false,n==null?reason:"");
        }
    }
    record Pair(Time serial,Time parallel,Double savedMs) {}
    record Timing(Time waitBeforeSubmit,Time duration,Time delivery) {}
    record Job(String template,String sha,int version,int rows,boolean critical,
               Pair waitBeforeSubmit,Pair duration,Pair delivery,List<Observation> observations) {}
    record Observation(String ref,Timing times,String state,String issue,int outputRows,RunTiming.Summary breakdown) {}
    record Evidence(String ref,int round,String runId,List<String> applications,Long submittedMs,Long endedMs) {}
    record UsagePeak(Long memoryMB,Long vcores,int memoryPoints,int corePoints,List<String> reasons) {}
    record Resources(int periodMs,int points,boolean truncated,int gaps,UsagePeak cluster,UsagePeak queue) {}
    record RoundResult(int index,int limit,Time total,Time critical,Boolean onTime,ExperimentLoad load,
                       Resources resources) {}
    record Conditions(String cluster,String queue,String critical,int limit,int repeats,int budget,
                      Integer deadlineSeconds,String loadComparison) {}
    record Validation(boolean comparable,int verified,int planned,List<String> reasons,String grade,boolean complete) {
        Validation(boolean comparable,int verified,int planned,List<String> reasons){
            this(comparable,verified,planned,reasons,comparable?"COMPARABLE":"INCOMPLETE",verified==planned);
        }
    }
    record Summary(Pair total,Pair critical,Double speedup,Double reduction) {}
    record Checks(int inputs,int outputs,List<Integer> amBlockedRounds) {}
    record Report(String experiment,String state,String source,String formula,Conditions conditions,
                  Validation validation,Summary summary,List<RoundResult> rounds,List<Job> perJob,
                  Set<String> missingMetrics,List<Evidence> evidenceRefs,EnvironmentGuard.Book environment,Checks checks) {}

    private final Experiments experiments;
    private final Jobs jobs;
    private final ResourceHistory history;

    ExperimentReport(Experiments experiments,Jobs jobs,ResourceHistory history) {
        this.experiments=experiments;
        this.jobs=jobs;
        this.history=history;
    }

    @GetMapping("/{id}/report")
    Report report(@PathVariable String id){
        var plan=experiments.owned(id);
        var view=experiments.detail(id);
        check(view.ended()!=null,"REPORT_NOT_READY");
        var spec=plan.spec();
        var conditions=new Conditions(view.cluster(),spec.queue(),spec.critical(),spec.limit(),spec.repeats(),
            spec.budget(),spec.deadlineSeconds(),view.loadComparison());
        var reasons=new LinkedHashSet<String>();
        var missing=new TreeSet<String>();
        var rounds=new ArrayList<RoundResult>();
        var evidence=new ArrayList<Evidence>();
        var all=new ArrayList<List<Observation>>();
        var applications=new HashSet<String>();
        var runIds=new HashSet<String>();
        int verified=0,inputs=0,outputs=0;
        var blocked=new ArrayList<Integer>();
        if(Tuning.invalidInput(view.issue()))reasons.add(view.issue());
        if(!"SUCCEEDED".equals(view.state())) reasons.add(view.state());
        for(int i=0;i<view.rounds().size();i++){
            var round=view.rounds().get(i);
            String reason=round.start()==null?"NOT_STARTED":"INCOMPLETE";
            var total=round.elapsedMs();
            if(total==null || total<=0 || (spec.critical()!=null && round.criticalMs()==null))
                reasons.add(total==null?reason:"INVALID_TIME");
            if(round.load()==null || !round.load().reason().isEmpty())missing.add("LOAD");
            var snapshots=history.history(id,i);
            if(snapshots.points().stream().flatMap(pt->pt.runs().stream()).flatMap(r->r.apps().stream())
                    .anyMatch(app->Boolean.TRUE.equals(app.amBlocked())))blocked.add(i);
            var resources=resources(snapshots,round.start(),round.end());
            if(resources.points()==0)missing.add("NO_SAMPLES");
            if(resources.truncated())missing.add("TRUNCATED");
            if(resources.gaps()>0)missing.add("GAPS");
            if(!resources.cluster().reasons().isEmpty())missing.add("CLUSTER");
            if(!resources.queue().reasons().isEmpty())missing.add("QUEUE");
            rounds.add(new RoundResult(i,round.limit(),Time.ms(total,reason),Time.ms(round.criticalMs(),spec.critical()==null?"NOT_APPLICABLE":reason),
                round.onTime(),round.load(),resources));
        }
        for(int j=0;j<spec.tasks().size();j++){
            var slot=plan.slots().get(j);
            var obs=new ArrayList<Observation>();
            for(int i=0;i<rounds.size();i++){
                var r=view.rounds().get(i);
                var task=r.tasks().get(j);
                var run=jobs.find(slot.id(i));
                String ref="R"+(i+1)+"-J"+(j+1);
                String issue=verify(plan,j,i,run,runIds,applications);
                if(run!=null && "SUCCEEDED".equals(run.state()) && !Tuning.invalidInput(issue) &&
                    !"RUN_MISMATCH".equals(issue) && !Tuning.invalidInput(view.issue())){
                    inputs++;
                    if(slot.expected().equals(run.plan().expected()) && !run.output().isEmpty()
                            && slot.expected().lines().equals(run.output()))outputs++;
                }
                var timing=timing(r.start(),task.submitted(),task.ended());
                if(timing.duration.value==null && issue.isEmpty())issue="INVALID_TIME";
                if(issue.isEmpty())verified++;
                else reasons.add(issue);
                obs.add(new Observation(ref,timing,task.state(),issue,run==null?0:run.output().size(),run==null?null:RunTiming.summarize(run)));
                evidence.add(new Evidence(ref,i,task.runId(),task.apps().stream().map(Jobs.App::id).toList(),
                    task.submitted(),task.ended()));
            }
            all.add(obs);
        }
        int planned=spec.tasks().size()*2*spec.repeats();
        if(verified!=planned)reasons.add("INCOMPLETE");
        boolean complete=verified==planned && reasons.isEmpty();
        boolean invalid=reasons.stream().anyMatch(s->Tuning.invalidInput(s) ||
            Set.of("OUTPUT_MISMATCH","COUNTER_MISMATCH","APP_MISMATCH","RUN_MISMATCH").contains(s));
        var environment=view.environment();
        if(!environment.problem().isEmpty())reasons.add(environment.problem());
        if(view.started()!=null && environment.rounds().isEmpty())reasons.add("ENV_LEGACY");
        if("VARIED".equals(view.loadComparison()))reasons.add("LOAD_CHANGED");
        if(!view.comparable() && reasons.isEmpty())reasons.add("ENV_UNKNOWN");
        boolean valid=complete && reasons.isEmpty() && view.comparable();
        String grade=invalid?"INVALID":!complete?"INCOMPLETE":valid?"COMPARABLE":"OBSERVATION";
        var jobsSummary=new ArrayList<Job>();
        for(int j=0;j<all.size();j++){
            var slot=plan.slots().get(j);
            var samples=all.get(j);
            String template=spec.tasks().get(j).template();
            jobsSummary.add(new Job(template,slot.data().sha(),slot.data().version(),slot.data().rows(),
                template.equals(spec.critical()),pair(samples,x->x.times.waitBeforeSubmit,valid),
                pair(samples,x->x.times.duration,valid),pair(samples,x->x.times.delivery,valid),samples));
        }
        var total=pair(rounds,RoundResult::total,valid);
        var absent=Time.ms(null,"NOT_APPLICABLE");
        var critical=spec.critical()==null?new Pair(absent,absent,null):pair(rounds,RoundResult::critical,valid);
        var summary=new Summary(total,critical,valid?total.serial.value/total.parallel.value:null,
            valid?1.0-total.parallel.value/total.serial.value:null);
        return new Report(id,view.state(),"history","v1",conditions,
            new Validation(valid,verified,planned,List.copyOf(reasons),grade,complete),summary,rounds,jobsSummary,missing,evidence,environment,new Checks(inputs,outputs,List.copyOf(blocked)));
    }

    private static String verify(Plan p,int j,int i,Jobs.Run run,Set<String> runs,Set<String> apps){
        return verifyRun(p,j,p.slots().get(j).id(i),run,runs,apps);
    }

    static String verifyRun(Plan p,int j,String expectedId,Jobs.Run run,Set<String> runs,Set<String> apps){
        if(run==null)return "NOT_SUBMITTED";
        if(Jobs.invalidInput(run))return Jobs.inputIssue(run);
        var slot=p.slots().get(j);
        var choice=p.spec().tasks().get(j);
        var review=run.plan();
        if(!expectedId.equals(review.id()) || !runs.add(review.id()) ||
            !review.binding().equals(p.binding()) || !review.draft().queue().equals(p.spec().queue()) ||
            !review.draft().template().equals(choice.template())) return "RUN_MISMATCH";
        if(!choice.input().equals(review.draft().input()) || !choice.input().equals(slot.data().id()) ||
            !slot.data().id().equals(review.data().id()) || review.data().version()!=slot.data().version() ||
            !review.data().sha().equals(slot.data().sha()) ||
            !review.data().path().equals(slot.data().path()) || review.data().size()!=slot.data().size() ||
            (slot.data().meta()!=null && !slot.data().equals(review.data()))) return "INPUT_CHANGED";
        if(!run.state().equals("SUCCEEDED"))return run.issue().isEmpty()?run.state():run.issue();
        if(run.apps().size()<(choice.template().equals("daily")?2:1))return "MISSING_APP";
        for(var app:run.apps()){
            if(!"FINISHED".equals(app.state()) || !"SUCCEEDED".equals(app.result()) ||
                !app.id().matches("application_"+p.binding().cluster()+"_[0-9]+") || !apps.add(app.id()))
                return "APP_MISMATCH";
        }
        // All rounds of a slot must equal the same immutable, sorted reference.
        if(!slot.expected().equals(review.expected()) || run.output().isEmpty() ||
            !slot.expected().lines().equals(run.output()))return "OUTPUT_MISMATCH";
        return "";
    }

    static Timing timing(Long start,Long submitted,Long ended){
        boolean ok=start!=null && submitted!=null && submitted>=start;
        boolean complete=ok && ended!=null && ended>=submitted;
        String reason=submitted==null?"NOT_SUBMITTED":ended==null?"INCOMPLETE":"INVALID_TIME";
        return new Timing(Time.ms(ok?submitted-start:null,reason),Time.ms(complete?ended-submitted:null,reason),
            Time.ms(complete?ended-start:null,reason));
    }

    static <T> Pair pair(List<T> values,Function<T,Time> metric,boolean valid){
        if(!valid || values.isEmpty() || values.size()%2!=0){
            var unavailable=Time.ms(null,"NOT_COMPARABLE");
            return new Pair(unavailable,unavailable,null);
        }
        var serial=new ArrayList<Long>();
        var parallel=new ArrayList<Long>();
        for(int i=0;i<values.size();i++){
            Double value=metric.apply(values.get(i)).value;
            (i%2==0?serial:parallel).add(value==null?null:value.longValue());
        }
        Double a=Experiments.median(serial),b=Experiments.median(parallel);
        return new Pair(Time.ms(a,"INCOMPLETE"),Time.ms(b,"INCOMPLETE"),a==null||b==null?null:a-b);
    }

    private static final class Peak {
        Long memory,cores;
        int memoryPoints,corePoints;
        final Set<String> reasons=new TreeSet<>();
        void add(Usage usage,String problem){
            if(!problem.isEmpty()){reasons.add(problem);return;}
            if(usage.memoryMB()!=null){
                memoryPoints++;
                memory=memory==null?usage.memoryMB():Math.max(memory,usage.memoryMB());
            }
            if(usage.vcores()!=null){
                corePoints++;
                cores=cores==null?usage.vcores():Math.max(cores,usage.vcores());
            }
            if(usage.memoryMB()==null || usage.vcores()==null)
                reasons.add(usage.reason().isEmpty()?"PARTIAL":usage.reason());
        }
        UsagePeak result(){
            return new UsagePeak(memory,cores,memoryPoints,corePoints,List.copyOf(reasons));
        }
    }

    static Resources resources(History history,Long start,Long end){
        var cluster=new Peak();
        var queue=new Peak();
        if(history.points().isEmpty()){
            cluster.reasons.add(history.reason());
            queue.reasons.add(history.reason());
        }
        int gaps=0;
        double maxInterval=history.periodMs()*1.75;
        Long previous=history.truncated()?null:start;
        for(var point:history.points()){
            boolean clock=point.received()<point.at() || (start!=null && point.at()<start)
                || (previous!=null && point.at()<previous);
            if(clock || previous!=null && point.at()-previous>maxInterval)gaps++;
            String problem=clock?"CLOCK":point.reason();
            cluster.add(point.cluster(),problem);
            queue.add(point.queue(),problem);
            previous=point.at();
        }
        if(!history.points().isEmpty() && end!=null && end-previous>maxInterval)gaps++;
        return new Resources(history.periodMs(),history.points().size(),history.truncated(),gaps,
            cluster.result(),queue.result());
    }
}
