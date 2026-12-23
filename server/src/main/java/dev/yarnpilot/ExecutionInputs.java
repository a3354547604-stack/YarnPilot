package dev.yarnpilot;

import java.util.*;
import static dev.yarnpilot.WorkError.check;
import static dev.yarnpilot.Datasets.*;
import dev.yarnpilot.WorkSpace.Binding;

/** Called under the file admission monitor. A durable reservation precedes every handoff. */
final class ExecutionInputs {
    record Pin(String owner,String kind,String key,String storage,List<Data> files,String state,Map<String,String> seals) {
        Pin state(String next){return new Pin(owner,kind,key,storage,files,next,seals);}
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
        var records=sources.stream().distinct().toList();
        for(Data d:records){
            check(files.get(b,d.id()).equals(d),"INPUT_CHANGED");
            files.available(b,d.path());
        }
        String key=kind+"-"+owner;
        var earlier=store.get("execution_input",key,Pin.class);
        if(earlier.isPresent() && !earlier.get().state.equals("RELEASED")){
            check(finished(earlier.get()),"FILE_IN_USE");
            release(earlier.get(),b);
        }
        var pin=new Pin(owner,kind,id(),b.storage(),records,"PREPARING",new HashMap<>());
        save(pin);
        try{
            for(Data d:records){
                String seal=files.call(b,"freeze",args(pin,d));
                check(seal.matches("[0-9]+:[0-9]+:[0-9]+"),"INPUT_CHANGED");
                pin.seals.put(d.id(),seal);
                save(pin);
            }
            save(pin.state("READY"));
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

    private void release(Pin p,Binding b){
        check(p.storage.equals(b.storage()),"SOURCE_CHANGED");
        save(p.state("CLEANUP"));
        for(Data d:p.files)
            check("OK".equals(files.call(b,"release",token(p.copy(d))+" "+d.sha()+" "+
                (p.seals==null?"-":p.seals.getOrDefault(d.id(),"unknown")))),"DELETE_FAILED");
        if(p.files.stream().anyMatch(d->"orders".equals(d.kind()))){
            for(var r:store.list("run",Jobs.Run.class)){
                var plan=r.plan();
                if((p.kind+"-"+p.owner).equals(plan.protection()) && "daily".equals(plan.draft().template()) &&
                   r.ended()!=null && plan.binding().storage().equals(b.storage())){
                    check("OK".equals(files.call(b,"hiveClean",token(".temp/executions/"+plan.id()+"-work")+" -")),"DELETE_FAILED");
                }
            }
        }
        save(p.state("RELEASED"));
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
                // Don't keep retrying a changed or unknown file on every scheduler tick.
                if(Set.of("INPUT_CHANGED","BAD_ROOT").contains(unavailable.getMessage()))save(p.state("CHECK"));
            }
        }
    }
}
