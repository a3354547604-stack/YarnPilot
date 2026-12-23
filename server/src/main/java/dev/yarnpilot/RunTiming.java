package dev.yarnpilot;

import java.time.Instant;
import java.util.*;

/** Different clocks and overlapping stages must never be added together. */
final class RunTiming {
    record Event(Instant at,String state,String issue){}
    record Trace(Map<String,Long> stages,List<Event> events){
        static Trace empty(){return new Trace(Map.of(),List.of());}
        Trace note(String state,String issue){
            var last=events.isEmpty()?null:events.getLast();
            if(last!=null && last.state.equals(state) && Objects.equals(last.issue,issue))return this;
            var history=new ArrayList<>(events);
            if(history.size()>=32)history.remove(1);
            history.add(new Event(Instant.now(),state,issue));
            return new Trace(stages,List.copyOf(history));
        }
        Trace with(String key,long ms){
            if(ms<0)return this;
            var values=new LinkedHashMap<>(stages);
            values.put(key,ms);
            return new Trace(Map.copyOf(values),events);
        }
        Trace receipt(String[] lines){
            var result=this;
            for(int i=3;i<Math.min(lines.length,16);i++){
                if(!lines[i].matches("(pre|engine|read|post|submit|Map|Reduce)=[0-9]{1,12}"))continue;
                var pair=lines[i].split("=");
                result=result.with(pair[0],Long.parseLong(pair[1]));
            }
            return result;
        }
    }
    record Summary(Long elapsedMs,Long yarnMs,Long outsideMs,Long launchWaitMs,Trace trace){}
    record Detail(Summary run,ExecutionInputs.Costs input,String scope,String cleanupState){}

    static Summary summarize(Jobs.Run run){
        long start=run.submitted().toEpochMilli();
        Long elapsed=run.ended()==null || run.ended().isBefore(run.submitted())?null:
            run.ended().toEpochMilli()-start;
        Long yarn=union(run.apps(),false);
        Long wait=union(run.apps(),true);
        boolean contained=elapsed!=null && yarn!=null && run.apps().stream()
            .allMatch(a->a.started()>=start && a.finished()<=run.ended().toEpochMilli());
        return new Summary(elapsed,yarn,contained?elapsed-yarn:null,wait,run.trace());
    }

    // Waiting for launch includes scheduler and application master startup.
    static Long union(List<Jobs.App> apps,boolean wait){
        if(apps.isEmpty())return null;
        long ms=0,until=0;
        for(var a:apps.stream().sorted(Comparator.comparingLong(Jobs.App::started)).toList()){
            if(a.started()<=0 || a.finished()<a.started())return null;
            if(wait && (a.launched()==null || a.launched()<a.started() || a.launched()>a.finished()))return null;
            long end=wait?a.launched():a.finished();
            ms+=Math.max(0,end-Math.max(until,a.started()));
            until=Math.max(until,end);
        }
        return ms;
    }
}
