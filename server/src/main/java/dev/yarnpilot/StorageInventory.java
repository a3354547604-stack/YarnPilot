package dev.yarnpilot;

import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Instant;
import java.util.*;
import org.springframework.web.bind.annotation.*;
import static dev.yarnpilot.WorkError.check;
import dev.yarnpilot.WorkStore.Output;

/** A point-in-time observation, never an authorization to modify an object. */
@RestController
@RequestMapping("/api/v1/work")
final class StorageInventory {
    record Size(long logical,long space,long files,long directories,long namesQuota,long spaceQuota,long modified,String inode){}
    record Item(String path,String state,String reason,int attempts,String reference,String name,String runId,Long localBytes){}
    record Result(Instant at,Long capacity,Long remaining,Map<String,Size> sizes,Map<String,String> issues,
                  List<Item> temporary,List<Output> outputs,Map<String,String> availability){}
    private final WorkSpace space;
    private final Datasets files;
    private final WorkStore store;
    private final java.util.concurrent.atomic.AtomicBoolean scanning=new java.util.concurrent.atomic.AtomicBoolean();
    StorageInventory(WorkSpace space,Datasets files,WorkStore store){
        this.space=space;this.files=files;this.store=store;
    }

    @GetMapping("/storage")
    Result inventory(@RequestHeader(Datasets.CLIENT_HEADER) String checked){
        check(scanning.compareAndSet(false,true),"CLIENT_BUSY");
        try{
            var b=space.require();
            check(b.checked().toString().equals(checked),"SOURCE_CHANGED");
            var scan=new Scan(files.call(b,"inventory",""));
            var result=scan.report(b,store);
            check(space.client().filter(b::equals).isPresent(),"SOURCE_CHANGED");
            return result;
        }finally{scanning.set(false);}
    }

    static final class Scan {
        Long capacity,remaining;
        final Map<String,Size> sizes=new LinkedHashMap<>();
        final Map<String,String> issues=new LinkedHashMap<>();
        final Set<String> listed=new HashSet<>(),known=new HashSet<>();
        final List<Item> items=new ArrayList<>();
        final Map<String,String> availability=new LinkedHashMap<>();
        final List<Output> outputs=new ArrayList<>();
        Scan(String data){
            try{
                for(String line:data.lines().toList()){
                    String[] f=line.split(" ");
                    switch(f[0]){
                        case "F" -> {capacity=Long.valueOf(f[1]);remaining=Long.valueOf(f[2]);}
                        case "S" -> sizes.put(Datasets.decode(f[1]),new Size(
                            Long.parseLong(f[2]),Long.parseLong(f[3]),Long.parseLong(f[4]),Long.parseLong(f[5]),
                            Long.parseLong(f[6]),Long.parseLong(f[7]),Long.parseLong(f[8]),f[9]));
                        case "E" -> listed.add(Datasets.decode(f[1]));
                        case "X" -> {
                            String path=Datasets.decode(f[1]);
                            if("CAPACITY".equals(f[2]))issues.put("@cluster",f[2]);
                            else if("MISSING".equals(f[2]) && Set.of("inputs","outputs","runs",".temp").contains(path))
                                listed.add(path);
                            else issues.put(path,f[2]);
                        }
                        default -> throw new WorkError("CLIENT_FAILED");
                    }
                }
                check(sizes.containsKey(".")||issues.containsKey("."),"CLIENT_FAILED");
            }catch(IllegalArgumentException|IndexOutOfBoundsException ex){throw new WorkError("CLIENT_FAILED");}
        }
        static String parent(String path){
            int n=path.lastIndexOf('/');
            return n<0?".":path.substring(0,n);
        }
        String presence(String path){
            if(sizes.containsKey(path))return "PRESENT";
            for(String p=path;!p.equals(".");p=parent(p)){
                if(issues.containsKey(p)||sizes.containsKey(p))return "UNKNOWN";
                if(listed.contains(parent(p))||listed.contains(p))return "MISSING";
            }
            return "UNKNOWN";
        }
        <T> List<T> limited(List<T> rows,String kind){
            if(rows.size()<=500)return rows;
            issues.put("@"+kind,"LIMIT");
            return rows.subList(0,500);
        }
        void add(String path,String state,String reason,int attempts,String reference,String name,String runId){
            known.add(path);
            availability.put(path,presence(path));
            items.add(new Item(path,state,reason,attempts,reference,name,runId,null));
        }
        void local(Datasets.LocalStage s,Path staging){
            String path="uploads/"+s.name();
            Long bytes=null;
            String status="UNKNOWN";
            if(s.name().matches("yp-upload-[a-f0-9]{32}\\.part") && !Files.isSymbolicLink(staging)){
                try{
                    var attrs=Files.readAttributes(staging.resolve(s.name()),BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
                    if(attrs.isRegularFile()){bytes=attrs.size();status="PRESENT";}
                }catch(NoSuchFileException absent){status="MISSING";}
                catch(IOException|SecurityException unavailable){ /* leave unknown */ }
            }
            availability.put(path,status);
            items.add(new Item(path,s.status(),"LOCAL",0,s.request(),"",null,bytes));
        }
        void pin(ExecutionInputs.Pin pin){
            String ref=pin.kind()+"-"+pin.owner();
            var results=pin.cleanup()==null?Map.<String,ExecutionInputs.Result>of():pin.cleanup();
            var objects=new LinkedHashMap<String,String>();
            for(var file:pin.files())objects.put(pin.copy(file),file.name());
            results.keySet().forEach(p->objects.putIfAbsent(p,"Hive"));
            for(var e:objects.entrySet()){
                String path=e.getKey();
                var r=results.get(path);
                if(r!=null && r.status().equals("DONE"))continue;
                boolean hive=path.endsWith("-work");
                String state=r==null?pin.state():r.status();
                String reason=r==null?"":r.reason();
                if(!hive){
                    var d=pin.files().stream().filter(f->pin.copy(f).equals(path)).findFirst().orElseThrow();
                    String seal=pin.seals()==null?null:pin.seals().get(d.id());
                    var size=sizes.get(path);
                    if(seal==null && state.equals("CHECK") && reason.isEmpty())reason="NO_SEAL";
                    if(seal!=null && size!=null && (!seal.startsWith(size.inode()+":"+size.modified()+":") ||
                            size.logical()!=d.size())){
                        state="CHECK";reason="INPUT_CHANGED";
                    }
                    if(state.equals("READY") && "MISSING".equals(presence(path))){state="CHECK";reason="INPUT_MISSING";}
                }
                add(path,state,reason,r==null?0:r.attempts(),ref,e.getValue(),
                    pin.kind().equals("run") && outputs.stream().anyMatch(o->o.id().equals(pin.owner()))?pin.owner():null);
            }
        }
        void output(Output row,String root){
            if(!row.path().startsWith(root+"/"))return;
            String path=row.path().substring(root.length()+1);
            if(!path.startsWith("outputs/")&&!path.startsWith("runs/"))return;
            outputs.add(new Output(row.id(),row.name(),row.template(),path,row.batch(),row.state(),row.ended()));
            availability.put(path,presence(path));
            if("daily".equals(row.template())){
                String hive=".temp/executions/"+row.id()+"-work";
                if(sizes.containsKey(hive) && !known.contains(hive))
                    add(hive,row.ended()?"CHECK":"ACTIVE","HIVE",0,row.batch(),row.name(),row.id());
            }
        }
        void unlinked(){
            for(String path:sizes.keySet()){
                if(path.matches("runs/[^/]+|outputs/(?!jobs$|experiments$|optimizations$)[^/]+|outputs/[^/]+/[^/]+/[^/]+")
                    && !availability.containsKey(path)){
                    outputs.add(new Output(null,"","",path,null,"UNLINKED",true));
                    availability.put(path,"PRESENT");
                }
                if(!path.startsWith(".temp/") || known.contains(path) ||
                    Set.of(".temp/executions",".temp/uploads").contains(path))continue;
                // An untracked subtree is one finding. For known copies, surface extra siblings separately.
                if(known.stream().anyMatch(k->k.startsWith(path+"/") || path.startsWith(k+"/")))continue;
                add(path,"UNLINKED","NO_RECORD",0,null,"",null);
            }
        }
        Result report(WorkSpace.Binding b,WorkStore store){
            String scope=b.storage();
            for(var row:limited(store.inventoryRuns(b),"runs"))output(row,b.target().root());
            for(var p:limited(store.inventoryRecords("execution_input",ExecutionInputs.Pin.class,scope),"pins")){
                if(p.cleanup()!=null)items.removeIf(item->{
                    var result=p.cleanup().get(item.path());
                    return result!=null && !"DONE".equals(result.status());
                });
                pin(p);
            }
            for(var op:limited(store.inventoryRecords("file_operation",Datasets.Operation.class,scope),"operations")){
                String path=op.action().equals("publish")?".temp/uploads/"+op.id():op.after().path();
                add(path,op.status(),op.action(),0,op.id(),op.after().name(),null);
            }
            for(var stage:limited(store.inventoryRecords("upload_stage",Datasets.LocalStage.class,scope),"local"))
                local(stage,store.staging);
            unlinked();
            if(items.size()>1000){
                issues.put("@objects","LIMIT");
                items.sort(Comparator.comparing(i->!"CHECK".equals(i.state())));
                items.subList(1000,items.size()).clear();
            }
            return new Result(Instant.now(),capacity,remaining,sizes,issues,items,outputs,availability);
        }
    }
}
