package dev.yarnpilot;

import com.fasterxml.jackson.databind.JsonNode;
import dev.yarnpilot.Experiments.Sampling;
import java.util.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;

import static dev.yarnpilot.Snapshot.count;
import static dev.yarnpilot.WorkError.check;

@RestController
@RequestMapping("/api/v1/work/experiments")
final class ResourceHistory {
    static final int PERIOD=2000;
    static final int MAX_POINTS=1800;
    record Usage(Long memoryMB,Long vcores,Long running,Long pending,String reason) {
        static Usage absent(String reason) { return new Usage(null,null,null,null,reason); }
        static Usage of(Long mb,Long cores,Long running,Long pending) {
            boolean partial=mb==null || cores==null || running==null || pending==null;
            return new Usage(mb,cores,running,pending,partial?"PARTIAL":"");
        }
    }
    record Application(String id,String state,Long started,Long finished,Long memoryMB,
                       Long vcores,Long containers,String reason,Boolean amBlocked) {}
    record RunSample(String runId,List<Application> apps,String reason) {}
    record Point(String id,long at,long received,Usage cluster,Usage queue,List<RunSample> runs,String reason) {}
    record History(String experiment,int round,String source,long now,int periodMs,boolean truncated,
                   String reason,List<Point> points) {}

    private final Experiments experiments;
    private final WorkStore store;
    private final ResourceManager rm;

    ResourceHistory(Experiments experiments,WorkStore store,ResourceManager rm) {
        this.experiments=experiments;
        this.store=store;
        this.rm=rm;
    }

    private static String kind(String id,int round) { return "samples/"+id+"/"+round; }

    @GetMapping("/{id}/samples")
    History history(@PathVariable String id,@RequestParam int round) {
        var view=experiments.detail(id);
        check(round>=0 && round<view.rounds().size(),"BAD_ROUND");
        var r=view.rounds().get(round);
        var result=store.recent(kind(id,round),Point.class,MAX_POINTS+1);
        boolean truncated=result.size()>MAX_POINTS;
        if (truncated) result.removeLast();
        Collections.reverse(result);
        boolean live=view.ended()==null && r.tasks().stream().anyMatch(t->t.runId()!=null && t.ended()==null);
        String reason=!result.isEmpty() ? "" : r.start()==null?"NOT_STARTED":live?"WAITING":"NO_SAMPLES";
        return new History(id,round,live?"live":"history",System.currentTimeMillis(),PERIOD,truncated,reason,result);
    }

    @Scheduled(fixedRate=PERIOD)
    void sample() {
        var target=experiments.sampling();
        if (target==null) return;
        var point=capture(target);
        store.insert(kind(target.experiment(),target.round()),point.id(),point,Map.of());
    }

    Point capture(Sampling target) {
        long at=System.currentTimeMillis();
        var id=Datasets.id();
        try {
            return rm.timed(()->read(target,id,at));
        } catch (ResourceManager.Failure ex) {
            return missing(id,at,ex.check.status().name());
        }
    }

    private Point missing(String id,long at,String reason) {
        return new Point(id,at,System.currentTimeMillis(),Usage.absent(reason),Usage.absent(reason),List.of(),reason);
    }

    private Point read(Sampling target,String id,long at) {
        var binding=target.binding();
        var url=binding.url();
        if (!binding.cluster().equals(rm.id(url))) return missing(id,at,"SOURCE_CHANGED");
        Usage cluster,queue;
        try {
            var metrics=rm.read(url,"metrics").path("clusterMetrics");
            cluster=Usage.of(count(metrics,"allocatedMB"), count(metrics,"allocatedVirtualCores"),
                count(metrics,"appsRunning"),count(metrics,"appsPending"));
        } catch (ResourceManager.Failure ex) { cluster=Usage.absent(ex.check.status().name()); }
        try {
            queue=queue(rm.read(url,"scheduler").at("/scheduler/schedulerInfo"),target.queue());
        } catch (ResourceManager.Failure ex) { queue=Usage.absent(ex.check.status().name()); }
        var runs=new ArrayList<RunSample>();
        for (String run:target.runs()) {
            try {
                var data=rm.read(url,"apps?applicationTags=yp-"+run);
                runs.add(applications(data,run,binding));
            } catch (ResourceManager.Failure ex) {
                runs.add(new RunSample(run,List.of(),ex.check.status().name()));
            }
        }
        if (!binding.cluster().equals(rm.id(url))) return missing(id,at,"SOURCE_CHANGED");
        long received=System.currentTimeMillis();
        if (received<at) return missing(id,at,"CLOCK_CHANGE");
        return new Point(id,at,received,cluster,queue,runs,"");
    }

    static Usage queue(JsonNode scheduler,String name) {
        var matches=new ArrayList<JsonNode>();
        collect(scheduler,name,"",matches,0);
        if (matches.size()!=1) return Usage.absent(matches.isEmpty()?"QUEUE_MISSING":"QUEUE_AMBIGUOUS");
        var q=matches.getFirst();
        var resources=q.path("resourcesUsed");
        return Usage.of(count(resources,"memory"),count(resources,"vCores"),
            count(q,"numActiveApplications"),count(q,"numPendingApplications"));
    }

    static void collect(JsonNode node,String name,String parent,List<JsonNode> matches,int depth) {
        if (depth>32) throw new ResourceManager.Failure(ResourceManager.Status.INVALID_RESPONSE,200);
        String local=node.path("queueName").asText(depth==0?"root":"");
        String path=node.path("queuePath").asText(parent.isEmpty()?local:parent+"."+local);
        if (!local.isEmpty() && (local.equals(name)||path.equals(name))) matches.add(node);
        for (var child:node.at("/queues/queue")) collect(child,name,path,matches,depth+1);
    }

    private static Long time(JsonNode app,String field) {
        var t=count(app,field);
        return t==null || t==0 ? null : t;
    }

    static RunSample applications(JsonNode data,String run,WorkSpace.Binding binding) {
        var root=data.path("apps");
        var nodes=root.path("app");
        if (!nodes.isArray() && !(root.isNull() || root.isObject() && root.isEmpty()))
            return new RunSample(run,List.of(),"INVALID_RESPONSE");
        var apps=new TreeMap<String,Application>();
        for (var a:nodes) {
            if (!Jobs.matches(a,binding,"yp-"+run)) continue;
            var id=a.path("id").asText();
            var mb=count(a,"allocatedMB");
            var cores=count(a,"allocatedVCores");
            var containers=count(a,"runningContainers");
            var state=a.path("state").asText("UNKNOWN");
            var start=time(a,"startedTime");
            var finish=time(a,"finishedTime");
            boolean terminal=Set.of("FINISHED","FAILED","KILLED").contains(state);
            String reason=terminal?"TERMINAL":(mb==null || cores==null || containers==null)?"PARTIAL":"";
            // Persist only a recognized condition, never raw scheduler diagnostics.
            var diagnostic=a.path("diagnostics").asText("").toLowerCase(Locale.ROOT);
            boolean blocked="ACCEPTED".equals(state) && diagnostic.contains("am resource limit exceeded");
            apps.put(id,new Application(id,state,start,finish,mb,cores,containers,reason,blocked));
        }
        return new RunSample(run,List.copyOf(apps.values()),apps.isEmpty()?"NO_MATCH":"");
    }
}
