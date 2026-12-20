package dev.yarnpilot;

import dev.yarnpilot.HBaseRows.*;
import dev.yarnpilot.WorkSpace.Binding;
import java.util.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;

import static dev.yarnpilot.WorkError.check;
import static java.nio.charset.StandardCharsets.UTF_8;

@RestController
@RequestMapping("/api/v1/work/hbase")
final class HBaseArchive {
    record Endpoint(String url) {}
    record Config(String url,String scope,String cluster,String version,long since,boolean paused) {}
    record Ticket(String id,String state,String issue,int attempts,long next,int applications,int samples,long verifiedAt) {}
    record Status(Config config,List<Source> sources,List<Ticket> tickets) {}
    record Selection(String scope,String id) {}
    record Page(List<HBaseRest.Row> rows,boolean truncated) {}
    record Detail(HBaseRest.Row row,String verification) {}

    private final WorkStore store;
    private final WorkSpace space;
    private final Jobs jobs;
    private final Experiments experiments;
    private final HBaseRows rows;
    private final HBaseRest rest;

    HBaseArchive(WorkStore store,WorkSpace space,Jobs jobs,Experiments experiments,HBaseRows rows,HBaseRest rest) {
        this.store=store;
        this.space=space;
        this.jobs=jobs;
        this.experiments=experiments;
        this.rows=rows;
        this.rest=rest;
    }

    private Binding binding() {
        return space.client().orElseThrow(()->new WorkError("SETUP_REQUIRED"));
    }

    private Binding checked(String token) {
        var b=binding();
        check(b.checked().toString().equals(token),"SOURCE_CHANGED");
        return b;
    }

    private static String root(Endpoint endpoint) {
        try{return new Settings.Draft("HBase",endpoint.url).validated().url();}
        catch(Settings.Invalid invalid){throw new WorkError("HB_URL");}
    }

    private static String key(Binding b){return b.profile()+"/"+b.cluster();}
    private static String queue(Config cfg){return "hb-queue/"+cfg.scope;}
    private static String data(Config cfg){return "hb-data/"+cfg.scope;}

    private Optional<Config> config(Binding b){
        return store.get("hbase",key(b),Config.class);
    }

    private Config current(Binding b,String scope) {
        var cfg=config(b).orElseThrow(()->new WorkError("HB_DISABLED"));
        check(cfg.scope.equals(scope),"SOURCE_CHANGED");
        return cfg;
    }

    @PostMapping("/check")
    HBaseRest.Probe probe(@RequestHeader(Datasets.CLIENT_HEADER) String token,@RequestBody Endpoint endpoint) {
        return rest.probe(root(endpoint),checked(token).cluster(),false);
    }

    @PutMapping("/config")
    Config enable(@RequestHeader(Datasets.CLIENT_HEADER) String token,@RequestBody Endpoint endpoint) {
        var b=checked(token);
        String url=root(endpoint);
        var probe=rest.probe(url,b.cluster(),true);
        synchronized(this){
            checked(token);
            var old=config(b).filter(c->url.equals(c.url));
            var cfg=new Config(url,Datasets.sha((key(b)+"|"+url).getBytes(UTF_8)),b.cluster(),probe.version(),
                old.map(Config::since).orElseGet(System::currentTimeMillis),old.map(Config::paused).orElse(false));
            store.save("hbase",key(b),cfg);
            return cfg;
        }
    }

    private synchronized Config pause(Binding b,Selection selection,boolean paused){
        var c=current(b,selection.scope);
        var updated=new Config(c.url,c.scope,c.cluster,c.version,c.since,paused);
        store.save("hbase",key(b),updated);
        if(!paused) for(var t:store.list(queue(c),Ticket.class))
            if(t.state.equals("RETRY")) store.save(queue(c),t.id,pending(t.id,t.attempts));
        return updated;
    }

    @PostMapping("/pause")
    Config pause(@RequestHeader(Datasets.CLIENT_HEADER) String token,@RequestBody Selection selection){
        return pause(checked(token),selection,true);
    }

    @PostMapping("/resume")
    Config resume(@RequestHeader(Datasets.CLIENT_HEADER) String token,@RequestBody Selection selection){
        return pause(checked(token),selection,false);
    }

    private List<Source> sources(Binding b){
        var runs=jobs.list();
        var owned=new HashSet<String>();
        var result=new ArrayList<Source>();
        for(var v:experiments.history()){
            if(!v.cluster().equals(b.cluster()))continue;
            var rounds=v.rounds().stream().map(r->r.tasks().stream().map(Experiments.Task::runId)
                .filter(Objects::nonNull).toList()).toList();
            rounds.forEach(owned::addAll);
            if(v.ended()!=null && v.rounds().stream().flatMap(r->r.tasks().stream()).anyMatch(t->!t.apps().isEmpty()))
                result.add(new Source(v.id(),v.spec().name(),true,v.ended().toEpochMilli(),rounds));
        }
        for(var run:runs){
            var plan=run.plan();
            if(run.ended()!=null && !run.apps().isEmpty() && !owned.contains(plan.id()) && plan.binding().cluster().equals(b.cluster()))
                result.add(new Source(plan.id(),plan.draft().name(),false,run.ended().toEpochMilli(),List.of(List.of(plan.id()))));
        }
        check(binding().equals(b),"SOURCE_CHANGED");
        result.sort(Comparator.comparingLong(Source::ended).reversed());
        return result;
    }

    @GetMapping
    Status status(){
        var b=binding();
        var c=config(b);
        return new Status(c.orElse(null),sources(b),c.map(cfg->store.list(queue(cfg),Ticket.class)).orElse(List.of()));
    }

    // A sample started just before completion can take up to 4.5 seconds to arrive.
    private static Ticket first(Source source){
        return new Ticket(source.id(),"PENDING","",0,source.ended()+5000,0,0,0);
    }

    private static Ticket pending(String id,int attempts){
        return new Ticket(id,"PENDING","",attempts,0,0,0,0);
    }

    @PostMapping("/queue")
    synchronized Ticket enqueue(@RequestHeader(Datasets.CLIENT_HEADER) String token,@RequestBody Selection selection) {
        var b=checked(token);
        var c=current(b,selection.scope);
        String id=selection.id;
        var source=sources(b).stream().filter(s->s.id().equals(id)).findFirst()
            .orElseThrow(()->new WorkError("HB_NO_APPS"));
        var ticket=store.get(queue(c),id,Ticket.class).orElse(null);
        if(ticket!=null && (ticket.state.equals("SENDING") || ticket.state.equals("PENDING")))return ticket;
        var next=ticket==null ? first(source) : pending(id,ticket.attempts);
        store.save(queue(c),id,next);
        return next;
    }

    @GetMapping("/applications")
    Page scan(@RequestParam String scope,@RequestParam String jobType,@RequestParam long from,@RequestParam long to){
        var c=current(binding(),scope);
        check(from<to,"HB_RANGE");
        var result=rest.scan(c.url,HBaseRest.jobs(c.cluster),HBaseRows.prefix(jobType,from),HBaseRows.prefix(jobType,to));
        return new Page(result.stream().limit(100).toList(),result.size()>100);
    }

    @GetMapping("/sources/{id}")
    Page source(@RequestParam String scope,@PathVariable String id){
        var c=current(binding(),scope);
        var ticket=store.get(queue(c),id,Ticket.class)
            .filter(t->t.state.equals("VERIFIED")).orElseThrow(()->new WorkError("HB_UNVERIFIED"));
        var bundle=store.get(data(c),id,Bundle.class).orElseThrow(()->new WorkError("HB_UNVERIFIED"));
        var expected=bundle.applications();
        check(!expected.isEmpty() && expected.size()==ticket.applications,"HB_MISMATCH");
        var result=rest.readVerified(c.url,HBaseRest.jobs(c.cluster),expected);
        return new Page(result.stream().sorted(Comparator.comparingLong(r->
            Long.parseLong(r.cells().get("meta:submitted_ms")))).toList(),false);
    }

    @GetMapping("/application")
    Detail get(@RequestParam String scope,@RequestParam String key){
        var c=current(binding(),scope);
        check(key.matches("(MR|HIVE)#[0-9]{8}T[0-9]{9}Z#application_"+c.cluster+"_[0-9]+"),"HB_KEY");
        var row=rest.get(c.url,HBaseRest.jobs(c.cluster),key);
        String id=row.cells().getOrDefault("meta:experiment_id",row.cells().get("meta:run_id"));
        var bundle=store.get(data(c),id,Bundle.class);
        return new Detail(row,bundle.map(x->x.applications().contains(row)?"MATCH":"MISMATCH").orElse("UNKNOWN"));
    }

    private synchronized Ticket claim(Config c){
        var tickets=store.list(queue(c),Ticket.class);
        Collections.reverse(tickets);
        for(var t:tickets){
            if(t.state.equals("VERIFIED") || t.next>System.currentTimeMillis())continue;
            // Only one scheduled worker. SENDING on entry means an interrupted attempt.
            var next=new Ticket(t.id,"SENDING","",t.attempts+1,0,0,0,0);
            store.save(queue(c),t.id,next);
            return next;
        }
        return null;
    }

    private void guard(Config c){
        check(!current(binding(),c.scope).paused,"HB_PAUSED");
    }

    @Scheduled(fixedDelay=3000)
    void sync(){
        var client=space.client();
        if(client.isEmpty())return;
        var b=client.get();
        var c=config(b).orElse(null);
        if(c==null)return;
        List<Source> sources;
        try {sources=sources(b);} catch(WorkError e){
            if(Set.of("PROFILE_REQUIRED","SETUP_REQUIRED","SOURCE_CHANGED").contains(e.getMessage()))return;
            throw e;
        }
        synchronized(this){
            var registered=new HashSet<String>();
            for(var t:store.list(queue(c),Ticket.class))registered.add(t.id);
            for(var s:sources)if(s.ended()>=c.since && !registered.contains(s.id()))
                store.save(queue(c),s.id(),first(s));
        }
        if(c.paused)return;
        var ticket=claim(c);
        if(ticket==null)return;
        int apps=0,samples=0;
        try{
            guard(c);
            var bundle=store.get(data(c),ticket.id,Bundle.class).orElseGet(()->{
                var source=sources.stream().filter(s->s.id().equals(ticket.id)).findFirst()
                    .orElseThrow(()->new WorkError("HB_NO_APPS"));
                var built=rows.build(source,c.cluster);
                store.save(data(c),ticket.id,built);
                return built;
            });
            apps=bundle.applications().size();
            samples=bundle.samples().size();
            var probe=rest.probe(c.url,c.cluster,false);
            check(probe.jobsReady() && probe.samplesReady(),"HB_SCHEMA");
            rest.writeVerified(c.url,probe.samples(),bundle.samples(),()->guard(c));
            rest.writeVerified(c.url,probe.jobs(),bundle.applications(),()->guard(c));
            store.save(queue(c),ticket.id,new Ticket(ticket.id,"VERIFIED","",ticket.attempts,0,apps,samples,System.currentTimeMillis()));
        } catch(RuntimeException e){
            String issue=e instanceof WorkError?e.getMessage():"HB_RESPONSE";
            long delay=Math.min(60000,5000L<<Math.min(4,ticket.attempts-1));
            var next=issue.equals("HB_PAUSED") || issue.equals("SOURCE_CHANGED") ? pending(ticket.id,ticket.attempts):
                new Ticket(ticket.id,"RETRY",issue,ticket.attempts,System.currentTimeMillis()+delay,apps,samples,0);
            store.save(queue(c),ticket.id,next);
        }
    }
}
