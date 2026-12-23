package dev.yarnpilot;

import java.util.*;
import static dev.yarnpilot.WorkError.check;
import static dev.yarnpilot.Datasets.*;
import dev.yarnpilot.WorkSpace.Binding;

/** Called under the file admission monitor. A durable reservation precedes every handoff. */
final class ExecutionInputs {
    record Result(String status, int attempts, String reason) {}
    record Costs(long preparationMs,Long copyMs,Long cleanupMs){}
    record Pin(String owner,String kind,String key,String storage,List<Data> files,String state,Map<String,String> seals,
               Map<String,Result> cleanup,Costs costs) {
        Pin(String owner,String kind,String key,String storage,List<Data> files,String state,
            Map<String,String> seals,Map<String,Result> cleanup){
            this(owner,kind,key,storage,files,state,seals,cleanup,null);
        }
        Pin measured(Costs value){return new Pin(owner,kind,key,storage,files,state,seals,cleanup,value);}
        Pin state(String next){return new Pin(owner,kind,key,storage,files,next,seals,cleanup,costs);}
        Pin cleaning(){return new Pin(owner,kind,key,storage,files,"CLEANUP",seals,
            cleanup==null?new LinkedHashMap<>():new LinkedHashMap<>(cleanup),costs);}
        String copy(Data d){return ".temp/executions/"+key+"/"+d.id()+"/input";}
    }

    private final WorkStore store;
    private final Datasets files;
    private final WorkSpace space;
    ExecutionInputs(WorkStore store,Datasets files,WorkSpace space){
        this.store=store;
        this.files=files;
        this.space=space;
    }

    boolean busy(Binding b,Data d){
        return store.pending("execution_input",Pin.class).stream().anyMatch(p->p.storage.equals(b.storage()) &&
            !Set.of("RELEASED","CLEANUP").contains(p.state) && !finished(p) && p.files.stream().anyMatch(f->f.path().equals(d.path())));
    }

    private void save(Pin pin){store.save("execution_input",pin.kind+"-"+pin.owner,pin);}

    void prepare(String kind,String owner,Binding b,List<Data> sources){
        long start=System.nanoTime();
        long copied=0;
        boolean measured=true;
        var records=sources.stream().distinct().toList();
        for(Data d:records){
            check(files.get(b,d.id()).equals(d),"INPUT_CHANGED");
            files.available(b,d.path());
        }
        String key=kind+"-"+owner;
        var earlier=store.get("execution_input",key,Pin.class);
        if(earlier.isPresent() && !earlier.get().state.equals("RELEASED")){
            check(finished(earlier.get()),"FILE_IN_USE");
            check(!earlier.get().state.equals("CHECK") && release(earlier.get(),b),"OPERATION_RECOVERY_REQUIRED");
        }
        var pin=new Pin(owner,kind,id(),b.storage(),records,"PREPARING",new HashMap<>(),null);
        save(pin);
        try{
            for(Data d:records){
                String[] receipt=files.call(b,"freeze",args(pin,d)).split(" ",2);
                String seal=receipt[0];
                if(receipt.length==2 && receipt[1].matches("[0-9]{1,12}"))copied+=Long.parseLong(receipt[1]);
                else measured=false;
                check(seal.matches("[0-9]+:[0-9]+:[0-9]+"),"INPUT_CHANGED");
                pin.seals.put(d.id(),seal);
                save(pin);
            }
            save(pin.state("READY").measured(new Costs((System.nanoTime()-start)/1000000,measured?copied:null,null)));
        }catch(RuntimeException failure){
            save(pin.state("CLEANUP"));
            throw failure;
        }
    }

    static String args(Pin p,Data d){
        return token(d.path())+" "+d.sha()+" "+d.modified()+" "+token(p.copy(d));
    }

    static String audit(Pin p,Data d){
        if(p.seals==null)return args(p,d); // already accepted by an earlier build
        var seal=p.seals.get(d.id());
        check(seal!=null && seal.matches("[0-9]+:[0-9]+:[0-9]+"),"INPUT_CHANGED");
        return token(p.copy(d))+" "+d.sha()+" "+seal;
    }

    Pin require(String key,Binding b,Data d){
        var p=store.get("execution_input",key,Pin.class).orElseThrow(()->new WorkError("INPUT_CHANGED"));
        check(p.state.equals("READY") && p.storage.equals(b.storage()) && p.files.contains(d),"INPUT_CHANGED");
        return p;
    }

    private boolean finished(Pin p){
        return switch(p.kind){
            case "run" -> store.get("run",p.owner,Jobs.Run.class).map(r->r.ended()!=null).orElse(true);
            case "experiment" -> store.get("experiment",p.owner,Experiments.Batch.class).map(e->e.ended()!=null).orElse(true);
            case "optimization" -> store.get("optimization",p.owner,Optimizations.Search.class)
                .map(s->s.started()==null || s.ended()!=null).orElse(true);
            default -> false;
        };
    }

    private void collect(Pin p,Binding b,String path,String action,String args){
        Result prior=p.cleanup.get(path);
        if(prior!=null && !"RETRY".equals(prior.status))return;
        int attempts=prior==null?1:prior.attempts+1;
        Result result;
        try{
            check("OK".equals(files.call(b,action,token(path)+" "+args)),"DELETE_FAILED");
            result=new Result("DONE",attempts,"");
        }catch(WorkError ex){
            String issue=ex.getMessage();
            boolean review=Set.of("INPUT_CHANGED","BAD_ROOT","BAD_USER","SOURCE_CHANGED").contains(issue);
            result=new Result(review||attempts>=3?"CHECK":"RETRY",attempts,issue);
        }
        p.cleanup.put(path,result);
        save(p);
    }

    private boolean release(Pin original,Binding b){
        check(original.storage.equals(b.storage()),"SOURCE_CHANGED");
        long start=System.nanoTime();
        Pin p=original.cleaning();
        save(p);
        for(Data d:p.files){
            String seal=p.seals==null?"unknown":p.seals.getOrDefault(d.id(),"unknown");
            collect(p,b,p.copy(d),"release",d.sha()+" "+seal);
        }
        for(var r:store.protectedRuns(p.kind+"-"+p.owner)){
            var plan=r.plan();
            if("daily".equals(plan.draft().template()) && r.ended()!=null && plan.binding().storage().equals(b.storage())){
                collect(p,b,".temp/executions/"+plan.id()+"-work","hiveClean","-");
            }
        }
        boolean retry=p.cleanup.values().stream().anyMatch(r->r.status.equals("RETRY"));
        boolean review=p.cleanup.values().stream().anyMatch(r->r.status.equals("CHECK"));
        if(p.costs!=null){
            long prior=p.costs.cleanupMs==null?0:p.costs.cleanupMs;
            p=p.measured(new Costs(p.costs.preparationMs,p.costs.copyMs,prior+(System.nanoTime()-start)/1000000));
        }
        save(p.state(retry?"CLEANUP":review?"CHECK":"RELEASED"));
        return !retry && !review;
    }

    void sweep(){
        for(var p:store.pending("execution_input",Pin.class)){
            if(Set.of("RELEASED","CHECK").contains(p.state) || !finished(p))continue;
            var b=space.client().orElse(null);
            if(b==null || !p.storage.equals(b.storage()))continue;
            try{
                space.verify(b);
                release(p,b);
            }catch(WorkError unavailable){
                // Cluster or database unavailable. Keep the most recent durable per-object result.
            }
        }
    }
}
