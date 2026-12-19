package dev.yarnpilot;

import dev.yarnpilot.HBaseRest.Row;
import dev.yarnpilot.Jobs.*;
import dev.yarnpilot.ResourceHistory.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.stereotype.Component;

import static dev.yarnpilot.WorkError.check;

@Component
final class HBaseRows {
    record Bundle(List<Row> applications,List<Row> samples) {}
    record Source(String id,String name,boolean experiment,long ended,List<List<String>> rounds) {}
    private static final DateTimeFormatter UTC=DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmssSSS'Z'",Locale.ROOT)
        .withZone(ZoneOffset.UTC);
    private final WorkStore store;
    private final Jobs jobs;
    private final ResourceManager rm;

    HBaseRows(WorkStore store,Jobs jobs,ResourceManager rm) {
        this.store=store;
        this.jobs=jobs;
        this.rm=rm;
    }

    static String prefix(String type,long time) {
        check("MR".equals(type)||"HIVE".equals(type),"HB_RANGE");
        check(time>=0 && time<=253402300799999L,"HB_RANGE");
        return type+"#"+UTC.format(Instant.ofEpochMilli(time))+"#";
    }

    private static void put(Map<String,String> m,String key,Object value) {
        if(value!=null) m.put(key,value.toString());
    }

    private static class Peak {
        Long mb,cores,observed;
        int samples;
        void observe(Application app,long received) {
            if (!app.state().equals("RUNNING")) return;
            if(observed==null || received<observed)observed=received;
            if(app.memoryMB()!=null)mb=mb==null?app.memoryMB():Math.max(mb,app.memoryMB());
            if(app.vcores()!=null)cores=cores==null?app.vcores():Math.max(cores,app.vcores());
            if(app.memoryMB()!=null || app.vcores()!=null)samples++;
        }
    }

    Bundle build(Source source,String cluster) {
        List<Row> apps=new ArrayList<>(), samples=new ArrayList<>();
        for(int i=0;i<source.rounds.size();i++){
            var peaks=new HashMap<String,Peak>();
            if(source.experiment) {
                if(source.rounds.get(i).isEmpty())continue;
                String queue=jobs.find(source.rounds.get(i).getFirst()).plan().draft().queue();
                var points=store.list("samples/"+source.id+"/"+i,Point.class);
                Collections.reverse(points);
                for(var point:points){
                    samples.add(sample(source.id,i,cluster,point,"cluster",cluster,point.cluster(),null,null));
                    samples.add(sample(source.id,i,cluster,point,"queue",queue,point.queue(),null,null));
                    for(var run:point.runs()) for(var app:run.apps()){
                        peaks.computeIfAbsent(app.id(),ignored->new Peak()).observe(app,point.received());
                        samples.add(sample(source.id,i,cluster,point,"application",app.id(),null,app,run.runId()));
                    }
                }
            }
            for(String id:source.rounds.get(i)){
                var run=jobs.find(id);
                check(run!=null && run.ended()!=null && run.plan().binding().cluster().equals(cluster),"SOURCE_CHANGED");
                for(App app:run.apps())
                    apps.add(application(source.experiment?source.id:null,i,run,app,peaks.getOrDefault(app.id(),new Peak())));
            }
        }
        check(!apps.isEmpty(),"HB_NO_APPS");
        return new Bundle(apps,samples);
    }

    private Row application(String experiment,int round,Run run,App app,Peak peak) {
        check(run.submitted()!=null && app.terminal(),"HB_INCOMPLETE");
        check(app.id().matches("application_"+run.plan().binding().cluster()+"_[0-9]+"),"HB_INCOMPLETE");
        var draft=run.plan().draft();
        var binding=run.plan().binding();
        String type=draft.template().equals("daily")?"HIVE":"MR";
        long submitted=run.submitted().toEpochMilli();
        String key=prefix(type,submitted)+app.id();
        var c=new TreeMap<String,String>();
        put(c,"meta:app_id",app.id());
        put(c,"meta:cluster_id",binding.cluster());
        put(c,"meta:run_id",run.plan().id());
        put(c,"meta:experiment_id",experiment);
        if(experiment!=null){
            put(c,"meta:round",round);
            put(c,"meta:strategy",round%2==0?"SERIAL":"PARALLEL");
        }
        put(c,"meta:job_type",type);
        put(c,"meta:template",draft.template());
        put(c,"meta:queue",draft.queue());
        put(c,"meta:submitted_ms",submitted);
        put(c,"result:state",app.state());
        put(c,"result:final_status",app.result());
        put(c,"result:run_state",run.state());
        put(c,"result:time_source","PLATFORM_SUBMITTED/YARN_STARTED_FINISHED");
        if(app.started()>0) put(c,"result:started_ms",app.started());
        if(app.finished()>0) put(c,"result:finished_ms",app.finished());
        if(app.started()>0 && app.finished()>=app.started()) put(c,"result:duration_ms",app.finished()-app.started());
        else put(c,"result:time_issue","NATIVE_TIME_MISSING");
        put(c,"result:observed_running_ms",peak.observed);
        if(peak.observed!=null && app.started()>0 && peak.observed>=app.started())
            put(c,"result:wait_estimate_ms",peak.observed-app.started());
        put(c,"resource:peak_allocated_mb",peak.mb);
        put(c,"resource:peak_vcores",peak.cores);
        put(c,"resource:sample_count",peak.samples);
        if(peak.mb==null || peak.cores==null)put(c,"resource:peak_issue","NO_RUNNING_SAMPLE");
        // Counters may have aged out of the RM. Never replace them with a sampled peak.
        try {
            var raw=rm.timed(()->rm.read(binding.url(),"apps/"+app.id()).path("app"));
            if(raw!=null && Jobs.matches(raw,binding,"yp-"+run.plan().id()) &&
                app.id().equals(raw.path("id").asText()) && raw.path("finishedTime").asLong()==app.finished()){
                put(c,"resource:memory_seconds",Snapshot.count(raw,"memorySeconds"));
                put(c,"resource:vcore_seconds",Snapshot.count(raw,"vcoreSeconds"));
            }
        } catch(ResourceManager.Failure ignored) { /* see missing reason below */ }
        if(!c.containsKey("resource:memory_seconds") || !c.containsKey("resource:vcore_seconds"))
            put(c,"resource:counter_issue","RM_COUNTER_UNAVAILABLE");
        return new Row(key,run.ended().toEpochMilli(),c);
    }

    private static Row sample(String experiment,int round,String cluster,Point p,String kind,String object,
                              Usage usage,Application app,String run) {
        String key=cluster+"#"+kind+"#"+object+"#"+UTC.format(Instant.ofEpochMilli(p.at()))+"#"+p.id();
        var c=new TreeMap<String,String>();
        put(c,"metric:experiment_id",experiment);
        put(c,"metric:round",round);
        put(c,"metric:at",p.at());
        put(c,"metric:received",p.received());
        put(c,"metric:sample_id",p.id());
        put(c,"metric:source","YARN");
        if(usage!=null){
            put(c,"metric:allocated_mb",usage.memoryMB());
            put(c,"metric:vcores",usage.vcores());
            put(c,"metric:running",usage.running());
            put(c,"metric:pending",usage.pending());
            if(!usage.reason().isEmpty()) put(c,"metric:reason",usage.reason());
        }else{
            put(c,"metric:run_id",run);
            put(c,"metric:state",app.state());
            put(c,"metric:allocated_mb",app.memoryMB());
            put(c,"metric:vcores",app.vcores());
            put(c,"metric:containers",app.containers());
            if(!app.reason().isEmpty())put(c,"metric:reason",app.reason());
        }
        return new Row(key,p.at(),c);
    }
}
