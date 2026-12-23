package dev.yarnpilot;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import static dev.yarnpilot.Snapshot.count;

/** A fresh RM observation per scheduled step. No timers or network calls inside dispatch locks. */
class EnvironmentGuard {
    record Policy(int samples,long intervalMs,long timeoutMs) {
        Policy {
            if(samples<3 || samples>10 || intervalMs<500 || intervalMs>10000 ||
                timeoutMs<samples*intervalMs || timeoutMs>600000)throw new IllegalArgumentException("Invalid environment policy");
        }
        static Policy configured(){
            return new Policy(Integer.getInteger("yarnpilot.environment.samples",3),
                Long.getLong("yarnpilot.environment.interval-ms",2000),
                Long.getLong("yarnpilot.environment.timeout-ms",60000));
        }
    }
    record Base(String cluster,long nodes,long totalMB,long cores,String queue,String capacity) {
        // Expose the captured partition limit without changing the persisted baseline key.
        @com.fasterxml.jackson.annotation.JsonProperty(value="amLimitMB",access=com.fasterxml.jackson.annotation.JsonProperty.Access.READ_ONLY)
        Long amLimitMB(){
            if(capacity==null)return null;
            var parts=capacity.split("/",-1);
            if(parts.length!=3 || !parts[2].matches("[0-9]{1,10}"))return null;
            return Long.valueOf(parts[2]);
        }
    }
    record Sample(ExperimentLoad load,Base base,Long submitted,Long containers,Long availableMB,Long availableCores,
                  Long queueMB,Long queueCores,Long queueApps,String reason) {}
    record Stage(int index,Policy policy,Instant since,Instant last,int streak,String reason,
                 Sample first,Sample current,List<Sample> window,Instant admitted,Long releaseMs,
                 Instant checked,int checks,String interference,Instant sealed,Sample observation) {
        Stage(int index,Policy policy,Instant since,Instant last,int streak,String reason,
              Sample first,Sample current,List<Sample> window,Instant admitted,Long releaseMs,
              Instant checked,int checks,String interference,Instant sealed) {
            this(index,policy,since,last,streak,reason,first,current,window,admitted,releaseMs,
                checked,checks,interference,sealed,null);
        }
        boolean open(){return admitted!=null && sealed==null;}
        boolean trusted(){
            if(policy==null || window==null || sealed==null || admitted==null || checked==null ||
                sealed.isBefore(admitted) || checked.isBefore(admitted) || since==null || last==null ||
                !reason.isEmpty() || !interference.isEmpty() || checks==0 || window.size()!=policy.samples ||
                !current.equals(window.getLast()) || !current.load.at().equals(last) ||
                admitted.isBefore(last) || admitted.isAfter(last.plusMillis(policy.intervalMs)))return false;
            Instant prev=null;
            for(var s:window){
                if(!s.reason.isEmpty() || s.base==null || s.submitted==null || s.load.at()==null ||
                    !s.load.reason().isEmpty() || !Objects.equals(s.load.running(),0L) ||
                    !Objects.equals(s.load.pending(),0L) || !Objects.equals(s.load.allocatedMB(),0L) ||
                    !Objects.equals(s.load.vcores(),0L) || !Objects.equals(s.containers,0L) ||
                    !Objects.equals(s.queueMB,0L) || !Objects.equals(s.queueCores,0L) || !Objects.equals(s.queueApps,0L) ||
                    !Objects.equals(s.availableMB,s.base.totalMB) || !Objects.equals(s.availableCores,s.base.cores) ||
                    !Objects.equals(s.load.activeNodes(),s.base.nodes) || !s.base.equals(current.base) ||
                    !s.submitted.equals(current.submitted) ||
                    s.load.at().isBefore(since) || (prev!=null && (s.load.at().isBefore(prev.plusMillis(policy.intervalMs)) ||
                    s.load.at().isAfter(prev.plusMillis(policy.intervalMs*3)))))return false;
                prev=s.load.at();
            }
            return true;
        }
    }
    record Book(List<Stage> rounds,Instant requested) {
        Book(List<Stage> rounds){this(rounds,null);}
        Stage last(){return rounds.isEmpty()?null:rounds.getLast();}
        String problem(){
            for(var s:rounds){
                if(!s.interference.isEmpty())return s.interference;
                if("ENV_TIMEOUT".equals(s.reason)||"SOURCE_CHANGED".equals(s.reason))return s.reason;
            }
            return "";
        }
        boolean trusted(List<ExperimentLoad> loads){
            if(loads.isEmpty() || loads.size()!=rounds.size())return false;
            for(int i=0;i<loads.size();i++){
                var s=rounds.get(i);
                if(s.index!=i || !s.trusted() || !s.current.load.equals(loads.get(i)) ||
                   !s.current.base.equals(rounds.getFirst().current.base))return false;
            }
            return "MATCHED".equals(ExperimentLoad.compare(loads));
        }
    }
    private final WorkStore store;
    private final ResourceManager rm;
    private final Policy policy;
    private final Clock clock;
    private final Map<String,Book> books=new ConcurrentHashMap<>();
    private final Set<String> fresh=ConcurrentHashMap.newKeySet();
    private final String kind;
    EnvironmentGuard(WorkStore store,ResourceManager rm,String kind){
        this(store,rm,kind,Policy.configured(),Clock.systemUTC());
    }
    EnvironmentGuard(WorkStore store,ResourceManager rm,String kind,Policy policy,Clock clock){
        this.store=store;this.rm=rm;this.kind="environment/"+kind;this.policy=policy;this.clock=clock;
    }
    Book book(String id){
        return books.computeIfAbsent(id,k->store.get(kind,k,Book.class).orElse(new Book(List.of())));
    }
    void begin(String id,Instant requested){
        var value=new Book(List.of(),requested);
        store.save(kind,id,value);
        books.put(id,value);
    }
    private void save(String id,Stage stage){
        var rows=new ArrayList<>(book(id).rounds);
        if(rows.size()==stage.index)rows.add(stage);else rows.set(stage.index,stage);
        var next=new Book(List.copyOf(rows),book(id).requested);
        store.save(kind,id,next);
        books.put(id,next);
    }
    static Sample unavailable(String code){
        return new Sample(ExperimentLoad.absent(code,Instant.now()),null,null,null,null,null,null,null,null,code);
    }
    Sample sample(Experiments.Plan plan){
        var b=plan.binding();
        String url=b.url(),queue=plan.spec().queue();
        long start=System.nanoTime();
        try {
            return rm.timed(()->{
                if(!b.cluster().equals(rm.id(url)))return unavailable("SOURCE_CHANGED");
                var scheduler=rm.read(url,"scheduler").at("/scheduler/schedulerInfo");
                var m=rm.read(url,"metrics").path("clusterMetrics");
                var at=Instant.now();
                if(!b.cluster().equals(rm.id(url)))return unavailable("SOURCE_CHANGED");
                if((System.nanoTime()-start)/1000000>policy.intervalMs)return unavailable("STALE");
                return parse(b.cluster(),queue,scheduler,m,at);
            });
        }catch(ResourceManager.Failure ex){return unavailable(ex.check.status().name());}
    }
    static Sample parse(String cluster,String queue,JsonNode scheduler,JsonNode m,Instant at){
        var matches=new ArrayList<JsonNode>();
        ResourceHistory.collect(scheduler,queue,"",matches,0);
        if(matches.size()!=1)return unavailable("QUEUE_UNKNOWN");
        var q=matches.getFirst();
        var load=ExperimentLoad.parse(m,at);
        var used=q.path("resourcesUsed");
        Long mb=count(used,"memory"),cores=count(used,"vCores"),apps=count(q,"numApplications"),
            submitted=count(m,"appsSubmitted"),containers=count(m,"containersAllocated"),
            available=count(m,"availableMB"),free=count(m,"availableVirtualCores"),
            total=count(m,"totalMB"),vcores=count(m,"totalVirtualCores"),sick=count(m,"unhealthyNodes");
        if(!load.reason().isEmpty() || Arrays.asList(mb,cores,apps,submitted,containers,available,free,total,vcores,sick).contains(null)
                || !q.path("absoluteCapacity").isNumber() || !q.path("absoluteMaxCapacity").isNumber())return unavailable("PARTIAL");
        var cap=q.path("absoluteCapacity").asText()+"/"+q.path("absoluteMaxCapacity").asText()+"/"+
            q.at("/resources/resourceUsagesByPartition/0/amLimit/memory").asText("?");
        var base=new Base(cluster,load.activeNodes(),total,vcores,queue,cap);
        String issue=!q.path("state").asText().equals("RUNNING")?"QUEUE_STOPPED":
            sick!=0 || base.nodes<1 || total<=0 || vcores<=0?"NODE_HEALTH":
            load.running()!=0 || load.pending()!=0 || load.allocatedMB()!=0 || load.vcores()!=0 ||
            containers!=0 || mb!=0 || cores!=0 || apps!=0 || !available.equals(total) || !free.equals(vcores)?"BUSY":"";
        return new Sample(load,base,submitted,containers,available,free,mb,cores,apps,issue);
    }

    // Called outside locks. Only one scheduled poll per controller is in flight.
    Sample poll(String id,Experiments.Plan plan){
        var prior=book(id).last();
        var now=clock.instant();
        if(prior!=null && prior.sealed==null && prior.admitted==null){
            if(!now.isBefore(prior.since.plusMillis(prior.policy.timeoutMs)))return unavailable("ENV_TIMEOUT");
            if(now.isBefore(prior.last.plusMillis(prior.policy.intervalMs)) && !now.isBefore(prior.last))return null;
        }
        return sample(plan);
    }

    // Invoked only after the controller has rechecked batch identity and cancellation.
    ExperimentLoad admit(String id,int index,Sample s){
        var book=book(id);
        var prev=book.last();
        var prior=prev!=null && prev.index==index ? prev:null;
        if(index>book.rounds.size() || index>0 && book.rounds.get(index-1).sealed==null)
            return ExperimentLoad.absent("ENV_UNKNOWN",clock.instant());
        var now=clock.instant();
        var at=s.load.at();
        var rule=prior==null?policy:prior.policy;
        var since=prior==null?(at.isAfter(now) || at.plusMillis(rule.intervalMs).isBefore(now)?now:at):prior.since;
        var first=prior==null?s:prior.first;
        var baseline=index==0?null:book.rounds.getFirst().current.base;
        boolean restart=fresh.add(id+"/"+index);
        String reason=s.reason;
        if(now.isBefore(since) || !now.isBefore(since.plusMillis(rule.timeoutMs)))reason="ENV_TIMEOUT";
        else if(at.isAfter(now) || at.plusMillis(rule.intervalMs).isBefore(now))reason="STALE";
        else if(reason.isEmpty() && baseline!=null && !baseline.equals(s.base))reason="ENV_MISMATCH";
        var window=new ArrayList<Sample>();
        if(reason.isEmpty()){
            if(prior!=null && !restart && prior.admitted==null && !prior.window.isEmpty() &&
                prior.current.base.equals(s.base) && prior.current.submitted.equals(s.submitted) &&
                !at.isBefore(prior.last.plusMillis(rule.intervalMs)) &&
                !at.isAfter(prior.last.plusMillis(rule.intervalMs*3)))window.addAll(prior.window);
            window.add(s);
        }
        boolean ready=window.size()>=rule.samples;
        Long release=prior==null?null:prior.releaseMs;
        if(reason.equals("BUSY"))release=null;
        if(reason.isEmpty() && release==null)release=Duration.between(since,at).toMillis();
        var stage=new Stage(index,rule,since,at,window.size(),reason,first,s,List.copyOf(window),
            ready?now:null,release,null,0,"",null);
        save(id,stage);
        if(ready || reason.equals("SOURCE_CHANGED") || reason.equals("ENV_TIMEOUT"))fresh.remove(id+"/"+index);
        if(reason.equals("SOURCE_CHANGED") || reason.equals("ENV_TIMEOUT"))return ExperimentLoad.absent(reason,at);
        return ready?s.load:null;
    }

    boolean canContinue(String id,int index){
        var rows=book(id).rounds;
        if(rows.size()<=index)return false;
        var current=rows.get(index);
        return current.admitted!=null && (current.sealed==null || current.trusted());
    }

    // The RM submission counter also catches short-lived applications between two polls.
    void observe(String id,Experiments.Plan plan,List<String> ids,Jobs jobs){
        var prior=book(id).last();
        if(prior==null || !prior.open())return;
        var runs=ids.stream().map(jobs::find).filter(Objects::nonNull).toList();
        if(runs.isEmpty())return;
        boolean done=runs.size()==ids.size() && runs.stream().allMatch(r->r.ended()!=null);
        var now=clock.instant();
        var last=prior.checked==null?prior.admitted:prior.checked;
        if(!done && now.isBefore(last.plusMillis(prior.policy.intervalMs)))return;
        var s=sample(plan);
        var reason=prior.interference;
        if(reason.isEmpty()){
            if(s.base==null)reason=s.reason.equals("SOURCE_CHANGED")?"SOURCE_CHANGED":"ENV_GAP";
            else if(!prior.current.base.equals(s.base) || !Set.of("BUSY","").contains(s.reason))reason="ENV_MISMATCH";
            else if(now.isAfter(last.plusMillis(prior.policy.intervalMs*4)))reason="ENV_GAP";
            else if(done){
                var all=runs.stream().flatMap(r->r.apps().stream()).toList();
                if(all.isEmpty() || all.stream().anyMatch(a->!a.terminal()))reason="ENV_UNKNOWN";
                else if(s.submitted-prior.current.submitted!=all.stream().map(Jobs.App::id).distinct().count())
                    reason="ENV_ACTIVITY";
            }
        }
        save(id,new Stage(prior.index,prior.policy,prior.since,prior.last,prior.streak,prior.reason,
            prior.first,prior.current,prior.window,prior.admitted,prior.releaseMs,Instant.now(),
            prior.checks+1,reason,done?Instant.now():null,prior.interference.isEmpty()?s:prior.observation));
    }
}
