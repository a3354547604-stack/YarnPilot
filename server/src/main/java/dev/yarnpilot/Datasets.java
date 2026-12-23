package dev.yarnpilot;

import static java.nio.charset.StandardCharsets.UTF_8;
import static dev.yarnpilot.WorkError.check;
import java.time.Instant;
import java.util.*;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.scheduling.annotation.Scheduled;
import jakarta.servlet.http.HttpServletResponse;
import dev.yarnpilot.WorkSpace.Binding;

@RestController
@RequestMapping("/api/v1/work")
final class Datasets {
    static final int MAX=2097152, UPLOAD_MAX=64*1024*1024;
    static final String CLIENT_HEADER="X-YarnPilot-Client";
    record Meta(String fileId,String path,long modified,String source,String owner,String permission,Long inode) {
        Meta(String fileId,String path,long modified,String source,String owner,String permission){
            this(fileId,path,modified,source,owner,permission,null);
        }
    }
    // id is an immutable selection token. fileId survives managed edits and renames.
    record Data(String id,String scope,String name,String kind,int version,String sha,long size,
                int rows,Long seed,String generator,Map<String,Samples.Expected> expected,Instant created,boolean deleted,Meta meta) {
        Data(String id,String scope,String name,String kind,int version,String sha,long size,
             int rows,Long seed,String generator,Map<String,Samples.Expected> expected,Instant created,boolean deleted){
            this(id,scope,name,kind,version,sha,size,rows,seed,generator,expected,created,deleted,null);
        }
        String path(){return meta==null?"inputs/"+id+"/data":meta.path;}
        long modified(){return meta==null?0:meta.modified;}
        Data summary(){
            return new Data(id,scope,name,kind,version,sha,size,rows,seed,generator,null,created,deleted,meta);
        }
        String identity(){return meta==null?id:meta.fileId;}
        Data marked(Meta info,boolean removed) {
            return new Data(id,scope,name,kind,version,sha,size,rows,seed,generator,expected,created,removed,info);
        }
        String inode(){return meta==null || meta.inode==null?"-":meta.inode.toString();}
        Data observed(long timestamp,String owner,String permission){
            return marked(new Meta(identity(),path(),timestamp,meta.source,owner,permission,meta.inode),deleted);
        }
        Data staged(long timestamp,long inode){
            return marked(new Meta(identity(),path(),timestamp,meta.source,meta.owner,meta.permission,inode),deleted);
        }
    }
    record Upload(String name,String kind,String content){}
    record Preview(String text,boolean truncated,String path,String sha,int blocks,int replication,
                   Integer available,String permission,long modified,String owner,long size,boolean busy,String runId,String runName){}
    record Entry(String name,boolean folder,long bytes,String permission,long modified,String owner,long inode){}
    record Edit(String name,String kind,String template){
        Edit(String name,String kind){this(name,kind,null);}
    }
    record Operation(String id,String action,Data before,Data after,String status) {
        Operation state(String state){return new Operation(id,action,before,after,state);}
    }
    record LocalStage(String request,String storage,String name,String status) {}
    record Candidate(String name,String from,String to,String status){}
    private final WorkStore store;
    private final WorkSpace space;
    final ExecutionInputs inputs;
    Datasets(WorkStore store,WorkSpace space){
        this.store=store;
        this.space=space;
        inputs=new ExecutionInputs(store,this,space);
        // A single service owns a data directory. Never remove a previous process's file.
        for(LocalStage s:store.pending("upload_stage",LocalStage.class)){
            store.save("upload_stage",s.name,new LocalStage(s.request,s.storage,s.name,"CHECK"));
        }
    }
    static String sha(byte[] bytes){
        try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}
        catch(NoSuchAlgorithmException e){throw new IllegalStateException(e);}
    }
    static String id(){return UUID.randomUUID().toString().replace("-","");}
    static String token(String name){return PilotClient.encode(name.getBytes(UTF_8));}
    static String decode(String s){return new String(Base64.getDecoder().decode(s),UTF_8);}
    static String tool(String name) {
        byte[] source=PilotClient.script(name+".java.txt").getBytes(UTF_8);
        return "artifact="+sha(source)+"\nmain="+name+"\nsrc="+PilotClient.encode(source)+"\n"+
            PilotClient.script("build.sh")+"\n";
    }
    static String script(Binding b,String op,String args){
        return b.begin()+tool("WorkspaceIO")+"hadoop jar \"$jarfile\" WorkspaceIO \"$root\" "+b.fs()+" "+b.actor()+" "+op+" "+args;
    }
    String call(Binding b,String op,String args){
        return space.client.execute(b.target(),script(b,op,args),55);
    }
    static String output(String group,String template,String id,Instant at){
        check(Set.of("jobs","experiments","optimizations").contains(group),"BAD_ROOT");
        String stamp=java.time.format.DateTimeFormatter.ofPattern("uuuu-MM-dd/HHmmss",Locale.ROOT)
            .withZone(java.time.ZoneOffset.UTC).format(at);
        return "outputs/"+group+"/"+stamp+"-"+template+"-"+id.substring(0,Math.min(12,id.length()));
    }
    String operation(Binding b,String action,Data data,String argument,byte[] ignored){
        check("validate".equals(action),"BAD_OPERATION");
        return call(b,action,token(data.path())+" "+data.sha+" "+data.modified()+" "+token(argument.startsWith("outputs/")?argument:"outputs/"+argument));
    }
    private static boolean legacy(Binding b,Data d){
        if(d.meta!=null || !d.id.matches("[a-f0-9]{32}"))return false;
        var parts=d.scope.split("\\|",-1);
        return parts.length==4 && parts[0].equals(b.url()) && parts[2].equals(b.fs()) && parts[3].equals(b.target().root());
    }
    List<Data> all(Binding b){
        var list=new ArrayList<Data>();
        for(Data d:store.list("file",Data.class)) if(b.storage().equals(d.scope)&&!d.deleted)list.add(d);
        for(Data d:store.list("dataset",Data.class)) if(legacy(b,d)&&!d.deleted)list.add(d);
        return list;
    }
    Data get(Binding b,String id){
        return all(b).stream().filter(d->d.id.equals(id)).findFirst().orElseThrow(()->new WorkError("INPUT_MISSING"));
    }
    static String name(String value){
        check(value!=null && value.matches("[\\p{L}0-9_-][\\p{L}0-9_. -]{0,99}") &&
            value.equals(value.strip()) && value.getBytes(UTF_8).length<=255,"BAD_NAME");
        return value;
    }
    static String relative(String path){
        check(path!=null && path.length()<=1024 && (path.isEmpty() ||
            path.matches("(inputs|runs|outputs)(/[\\p{L}0-9_\\-][\\p{L}0-9_. \\-]{0,254}){0,8}")),"BAD_ROOT");
        return path.isEmpty()?null:path;
    }
    List<Entry> directory(Binding b,String path){
        var arg=relative(path);
        return call(b,"browse",arg==null?"":token(arg)).lines().map(Datasets::entry).toList();
    }
    static Entry entry(String line){
            var f=line.split("\t");
            check(f.length==7,"CLIENT_FAILED");
            return new Entry(decode(f[0]),Boolean.parseBoolean(f[1]),Long.parseLong(f[2]),f[3],Long.parseLong(f[4]),decode(f[5]),Long.parseLong(f[6]));
    }
    @GetMapping("/data/browse")
    List<Entry> browse(@RequestParam(defaultValue="") String path){return directory(space.require(),path);}

    private static Data external(Binding b,Entry e,Data prior,String dir){
        var id="external-"+sha((b.storage()+"|"+dir+"|"+e.name+"|"+e.modified+"|"+e.bytes+"|"+e.inode).getBytes(UTF_8));
        return new Data(id,b.storage(),e.name,"",0,"",e.bytes,0,null,"external",null,Instant.ofEpochMilli(e.modified),false,
            new Meta(prior==null?id:prior.identity(),dir+"/"+e.name,e.modified,e.folder?"folder":
                !dir.equals("inputs")?"readonly":prior==null?"external":"changed",e.owner,e.permission,e.inode==0?null:e.inode));
    }

    List<Data> catalog(Binding b,boolean includeExternal){
        Map<String,Entry> entries=new LinkedHashMap<>();
        for(Entry e:directory(b,"inputs"))entries.put(e.name,e);
        return merge(b,entries,all(b),includeExternal);
    }
    private List<Data> merge(Binding b,Map<String,Entry> entries,List<Data> records,boolean includeExternal){
        List<Data> result=new ArrayList<>(),older=new ArrayList<>();
        for(Data d:records){
            if(d.meta==null){
                if(!legacy(b,d))continue;
                var dir=entries.get(d.id);
                if(dir!=null && dir.folder){older.add(d);entries.remove(d.id);}
            }else{
                var entry=entries.remove(d.name);
                if(entry==null)continue;
                if(entry.folder){
                    if(includeExternal)result.add(external(b,entry,null,"inputs"));
                    continue;
                }
                if(entry.bytes==d.size && entry.modified==d.modified() && (d.meta.inode==null || d.meta.inode==entry.inode))result.add(d);
                else if(includeExternal)result.add(external(b,entry,d,"inputs"));
            }
        }
        if(includeExternal) for(var entry:entries.values())result.add(external(b,entry,null,"inputs"));
        result.addAll(older);
        return result;
    }

    @GetMapping("/data")
    List<Data> list(){return catalog(space.require(),false);}
    List<Data> folder(Binding b,String path){
        if(path.equals("inputs"))return catalog(b,true);
        check(relative(path)!=null,"BAD_ROOT");
        return directory(b,path).stream().map(e->external(b,e,null,path)).toList();
    }
    record Page(List<Data> items,String next){}
    @GetMapping(value="/files",params="cursor")
    Page page(@RequestParam(defaultValue="inputs") String path,@RequestParam String cursor,
              @RequestParam(defaultValue="200") int limit){
        check(relative(path)!=null && limit>0 && limit<=500,"BAD_SIZE");
        var b=space.require();
        String[] parts=cursor.split(":",-1);
        check(cursor.isEmpty() || (parts.length==2 && parts[0].matches("[a-f0-9]{64}") &&
            parts[1].matches("[A-Za-z0-9+/]{1,1024}={0,2}")),"DIRECTORY_CHANGED");
        String after=cursor.isEmpty()?"-":parts[1];
        var lines=call(b,"page",token(path)+" "+after+" "+limit).lines().toList();
        check(!lines.isEmpty() && lines.size()<=limit+1,"CLIENT_FAILED");
        String[] end=lines.getLast().split(" ");
        check(end.length==3 && end[0].equals("PAGE"),"CLIENT_FAILED");
        String key=b.storage()+"|"+path+"|"+end[1]+"|";
        check(cursor.isEmpty() || parts[0].equals(sha((key+after).getBytes(UTF_8))),"DIRECTORY_CHANGED");
        String next=end[2].equals("-")?null:sha((key+end[2]).getBytes(UTF_8))+":"+end[2];
        var entries=new LinkedHashMap<String,Entry>();
        for(int i=0;i<lines.size()-1;i++){
            var e=entry(lines.get(i));
            entries.put(e.name,e);
        }
        var items=path.equals("inputs")?
            merge(b,entries,store.pageRecords(b.storage(),List.copyOf(entries.keySet())),true):
            entries.values().stream().map(e->external(b,e,null,path)).toList();
        return new Page(items.stream().map(d->{
            if(d.id.startsWith("external-") && !d.meta.source.equals("folder")){
                String tag=Base64.getUrlEncoder().withoutPadding().encodeToString(d.name.getBytes(UTF_8));
                return new Data(d.id+"."+tag,d.scope,d.name,d.kind,d.version,d.sha,d.size,d.rows,d.seed,d.generator,
                    null,d.created,false,d.meta);
            }
            return d.summary();
        }).toList(),next);
    }
    @GetMapping(value="/files",params="!cursor")
    List<Data> files(@RequestParam(defaultValue="inputs") String path,@RequestParam(defaultValue="0") int offset,@RequestParam(defaultValue="200") int limit){
        check(offset>=0 && limit>0 && limit<=500,"BAD_SIZE");
        return folder(space.require(),path).stream().skip(offset).limit(limit).map(Data::summary).toList();
    }
    @GetMapping("/files/conflict")
    Map<String,Object> conflict(@RequestParam String name){
        var b=space.require();
        name(name);
        for(var f:catalog(b,true)){
            if(f.name.equals(name) && f.meta!=null)return Map.of("file",f,"busy",inputs.busy(b,f),
                "managed",Set.of("upload","generated").contains(f.meta.source));
        }
        return Map.of();
    }

    @GetMapping("/files/migration-preview")
    List<Candidate> migration(){
        var b=space.require();
        var listing=directory(b,"inputs");
        var old=all(b).stream().filter(d->d.meta==null).toList();
        return old.stream().map(d->{
            boolean present=listing.stream().anyMatch(e->e.folder&&e.name.equals(d.id));
            boolean conflict=listing.stream().anyMatch(e->e.name.equals(d.name)) ||
                old.stream().filter(x->x.name.equals(d.name)).count()>1;
            String state=!present?"MISSING":conflict?"CONFLICT":"COPY";
            if(present && !conflict){
                try {
                    name(d.name);
                    var actual=stat(b,d.path());
                    if(actual==null)state="MISSING";
                    else if(!actual[0].equals(d.sha))state="CHANGED";
                }catch(WorkError failure){state="CHECK";}
            }
            return new Candidate(d.name,d.path(),"inputs/"+d.name,state);
        }).toList();
    }

    String executionScript(Jobs.Review plan){
        check(plan.protection()!=null,"INPUT_CHANGED");
        var pin=inputs.require(plan.protection(),plan.binding(),plan.data());
        var audits=pin.files().stream().map(d->ExecutionInputs.audit(pin,d)).toList();
        var output=plan.output().substring(plan.binding().target().root().length()+1);
        check(output.matches("outputs/(?:(jobs|experiments|optimizations)/[0-9]{4}-[0-9]{2}-[0-9]{2}/)?[a-z0-9-]+"),"BAD_ROOT");
        return "checkMode="+(pin.seals()==null?"auditAll":"auditCopies")+"\ncopy="+pin.copy(plan.data())+"\nchecks='"+String.join(" ",audits)+"'\noutput="+output+"\n";
    }

    record InputStatus(String state,String currentId,String name,Long size,String path){}
    InputStatus status(Jobs.Review plan){
        Data recorded=plan.data();
        String original=plan.binding().target().root()+"/"+recorded.path();
        var current=space.client().orElse(null);
        if(current==null || !current.storage().equals(plan.binding().storage()))
            return new InputStatus("UNAVAILABLE",null,null,null,original);
        space.verify(current);
        Data entry=all(current).stream().filter(d->d.identity().equals(recorded.identity())).findFirst().orElse(null);
        if(entry==null)return new InputStatus("MISSING",null,null,null,original);
        var actual=stat(current,entry.path());
        if(actual==null)return new InputStatus("MISSING",null,null,null,original);
        boolean usable=(entry.inode().equals("-") || entry.inode().equals(actual[3])) && actual[0].equals(entry.sha) && (entry.modified()==0 || actual[1].equals(""+entry.modified()));
        String state=!usable || !actual[0].equals(recorded.sha) ? "CHANGED" :
            !entry.path().equals(recorded.path())?"RENAMED":"SAME";
        return new InputStatus(state,usable?entry.id:null,entry.name,Long.parseLong(actual[2]),original);
    }

    Binding writeTarget(String checked) {
        var b=space.require();
        check(b.checked().toString().equals(checked),"SOURCE_CHANGED");
        return b;
    }
    private Data byName(Binding b,String name){
        return all(b).stream().filter(d->d.meta!=null && d.name.equals(name)).findFirst().orElse(null);
    }
    private void writable(Binding b,Data d){
        check(d.meta!=null && Set.of("upload","generated").contains(d.meta.source),"EXTERNAL_FILE");
        check(!inputs.busy(b,d),"FILE_IN_USE");
    }
    void protect(String kind,String owner,Binding b,List<Data> files){inputs.prepare(kind,owner,b,files);}
    @Scheduled(fixedDelay=12000,initialDelay=8000)
    synchronized void sweep(){inputs.sweep();}

    void available(Binding b,String path){
        for(Operation op:store.pending("file_operation",Operation.class)){
            if(!op.after.scope.equals(b.storage()) || !Set.of("PENDING","CHECK").contains(op.status))continue;
            check(!op.after.path().equals(path)&&(op.before==null||!op.before.path().equals(path)),"OPERATION_RECOVERY_REQUIRED");
        }
    }
    private String[] stat(Binding b,String path){
        String s=call(b,"stat",token(path));
        return s.equals("MISSING")?null:s.split(" ");
    }
    private void complete(Operation op,Data actual){
        store.commit(new WorkStore.Entry("file",actual.identity(),actual),
            new WorkStore.Entry("file_operation",op.id,new Operation(op.id,op.action,op.before,actual,"DONE")));
    }
    // Crash after HDFS publication but before SQLite commit. Never repeat a destructive request.
    @Scheduled(fixedDelay=30000,initialDelay=3000)
    synchronized void recover(){
        var pending=store.pending("file_operation",Operation.class).stream().filter(op->op.status.equals("PENDING")).toList();
        if(pending.isEmpty())return;
        var b=space.require();
        for(var op:pending)if(op.after.scope.equals(b.storage())){
            try{reconcile(b,op);}
            catch(WorkError retry){ /* Keep this operation pending without blocking unrelated paths. */ }
        }
    }
    private void reconcile(Binding b,Operation op){
        var post=op.after;
        var current=stat(b,post.path());
        var prior=op.before;
        var renamed=op.action.equals("rename");
        var old=renamed?stat(b,prior.path()):current;
        boolean matches=current!=null && !post.inode().equals("-") && post.inode().equals(current[3]) &&
            current[0].equals(post.sha) && current[1].equals(""+post.modified()) && Long.parseLong(current[2])==post.size;
        if(post.deleted && current==null)complete(op,post);
        else if(!post.deleted && matches && (!renamed || old==null))
            complete(op,post.observed(Long.parseLong(current[1]),post.meta.owner,post.meta.permission));
        else {
            boolean unchanged=prior==null?current==null:old!=null && old[0].equals(prior.sha) &&
                old[1].equals(""+prior.modified()) && (prior.inode().equals("-") || prior.inode().equals(old[3])) &&
                (!renamed || current==null);
            // The remote publisher may still be active after a timeout. Never discard a staged
            // object on recovery or assume an unchanged target means the rename cannot still occur.
            if(op.action.equals("publish") && (!post.inode().equals("-") ||
                    stat(b,".temp/uploads/"+op.id)!=null))unchanged=false;
            store.save("file_operation",op.id,op.state(unchanged?"ABORTED":"CHECK"));
        }
    }

    private Data change(Binding b,String action,Data before,Data after,Path upload,String key){
        available(b,after.path());
        if(before!=null)available(b,before.path());
        var op=new Operation(key,action,before,after,"PENDING");
        store.insert("file_operation",op.id,op,Map.of());
        String args=token(after.path())+" "+after.sha;
        try{
            if(action.equals("publish")){
                String stage=token(".temp/uploads/"+op.id);
                String command=script(b,"stage",stage+" "+after.sha).replace("hadoop jar \"$jarfile\" WorkspaceIO",
                    "base64 -d <<'YP_END_PAYLOAD' | hadoop jar \"$jarfile\" WorkspaceIO");
                String receipt=space.client.transfer(b.target(),command,180,upload,null);
                check(receipt.matches("[0-9]+ [1-9][0-9]*"),"CLIENT_FAILED");
                String[] fields=receipt.split(" ");
                after=after.staged(Long.parseLong(fields[0]),Long.parseLong(fields[1]));
                op=new Operation(key,action,before,after,"PENDING");
                store.save("file_operation",key,op);
                args+=" "+stage+" "+after.inode()+" "+after.modified();
                String prior=before==null?"- 0 -":before.sha+" "+before.modified()+" "+before.inode();
                check("OK".equals(call(b,"publish",args+" "+prior)),"CLIENT_FAILED");
            }else{
                String tail=action.equals("rename")?" "+token(after.path()):"";
                check("OK".equals(call(b,action,token(before.path())+" "+before.sha+" "+before.modified()+
                    tail+" "+before.inode())),"CLIENT_FAILED");
            }
        }catch(WorkError ex){
            if(Set.of("FILE_EXISTS","INPUT_CHANGED","INPUT_MISSING","BAD_ROOT","FILE_BUSY","HDFS_QUOTA","HDFS_CAPACITY").contains(ex.getMessage())){
                if(action.equals("publish") && after.inode().equals("-")){
                    // No file ID was received. Leave the operation pending for non-destructive
                    // reconciliation even when the client reported a quota error.
                    throw ex;
                }
                if(action.equals("publish")){
                    try{
                        check("OK".equals(call(b,"discardStage",args)),"DELETE_FAILED");
                    }catch(WorkError unknown){
                        store.save("file_operation",op.id,op.state("CHECK"));
                        throw ex;
                    }
                }
                store.save("file_operation",op.id,op.state("ABORTED"));
            }
            throw ex;
        }
        complete(op,after);
        return after;
    }

    @PostMapping({"/data/generate","/files/generate"})
    Data generate(@RequestBody Samples.Spec spec,@RequestHeader(value=CLIENT_HEADER,required=false) String checked){
        return generateAs(spec,checked,null,null,null);
    }
    @PostMapping("/files/generate-as")
    Data generateAs(@RequestBody Samples.Spec spec,@RequestHeader(CLIENT_HEADER) String checked,
                    @RequestParam(required=false) String name,@RequestParam(required=false) String replace,
                    @RequestHeader(value="Idempotency-Key",required=false) String key){
        check(spec.kind()!=null,"BAD_FORMAT");
        String target=name==null?spec.kind()+(spec.kind().equals("orders")?".csv":".txt"):name;
        return spool(target,spec.kind(),new ByteArrayInputStream(Samples.generate(spec)),spec.seed(),checked,replace,key);
    }
    @PostMapping("/data")
    Data upload(@RequestBody Upload input,@RequestHeader(value=CLIENT_HEADER,required=false) String checked){
        check(input.content()!=null && input.content().length()<=2800000,"TOO_LARGE");
        byte[] bytes;
        try{bytes=Base64.getDecoder().decode(input.content());}
        catch(IllegalArgumentException ex){throw new WorkError("INVALID_INPUT");}
        check(bytes.length<=MAX,"TOO_LARGE");
        return spool(input.name(),input.kind(),new ByteArrayInputStream(bytes),null,checked,null,null);
    }
    @PostMapping(value="/files/upload",consumes="application/octet-stream")
    Data stream(@RequestParam String name,@RequestParam String kind,@RequestHeader(CLIENT_HEADER) String checked,
                @RequestParam(required=false) String replace,@RequestHeader("Idempotency-Key") String key,InputStream bytes){
        return spool(name,kind,bytes,null,checked,replace,key);
    }
    Path stagingFile() throws IOException {
        Files.createDirectories(store.staging);
        check(!Files.isSymbolicLink(store.staging),"LOCAL_STAGING_FAILED");
        return store.staging.resolve("yp-upload-"+id()+".part");
    }
    private Data spool(String name,String kind,InputStream bytes,Long seed,String checked,String replace,String key){
        name(name);
        check(kind!=null && Samples.FORMATS.containsValue(kind),"BAD_FORMAT");
        var target=writeTarget(checked);
        String request=key==null?id():key;
        check(request.matches("[a-f0-9]{32}"),"BAD_INPUT");
        try{
            Path tmp=stagingFile();
            String local=tmp.getFileName().toString();
            store.insert("upload_stage",local,new LocalStage(request,target.storage(),local,"WRITING"),Map.of());
            Files.createFile(tmp);
            try{
                var hash=MessageDigest.getInstance("SHA-256");
                long size=0;
                try(var out=new DigestOutputStream(Files.newOutputStream(tmp,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS),hash)){
                    byte[] buffer=new byte[65536];
                    for(int n;(n=bytes.read(buffer))!=-1;){
                        size+=n;
                        check(size<=UPLOAD_MAX,"TOO_LARGE");
                        try {out.write(buffer,0,n);}
                        catch(IOException failure){throw new WorkError("LOCAL_STAGING_FAILED");}
                    }
                }
                check(size>0,"INVALID_INPUT");
                int rows=0;
                if(size<=MAX){
                    String text=Files.readString(tmp,UTF_8);
                    check(!text.isBlank() && !text.contains("\0"),"INVALID_INPUT");
                    rows=(int)text.lines().count();
                }
                String sha=HexFormat.of().formatHex(hash.digest());
                synchronized(this){
                    var b=writeTarget(checked);
                    check(b.storage().equals(target.storage()),"SOURCE_CHANGED");
                    var prev=store.get("file_operation",request,Operation.class);
                    if(prev.isPresent()){
                        var op=prev.get();
                        var saved=op.after;
                        check(op.action.equals("publish") && saved.scope.equals(b.storage()) && saved.name.equals(name)
                            && saved.sha.equals(sha) && saved.kind.equals(kind) && Objects.equals(saved.seed,seed)
                            && Objects.equals(replace,op.before==null?null:op.before.id),"KEY_REUSED");
                        check(op.status.equals("DONE"),"OPERATION_RECOVERY_REQUIRED");
                        check(store.get("file",saved.identity(),Data.class)
                            .filter(d->!d.deleted && d.id.equals(saved.id)).isPresent(),"FILE_CHANGED");
                        return saved;
                    }
                    Data old=byName(b,name);
                    if(replace==null){
                        if(old!=null){
                            check(stat(b,old.path())==null,"FILE_EXISTS");
                            check(!inputs.busy(b,old),"FILE_IN_USE");
                            available(b,old.path());
                            store.save("file",old.identity(),old.marked(old.meta,true));
                            old=null;
                        }
                    }
                    else{
                        check(old!=null && old.id.equals(replace),"FILE_CHANGED");
                        writable(b,old);
                    }
                    var meta=new Meta(old==null?id():old.identity(),"inputs/"+name,0,seed==null?"upload":"generated",b.actor(),"r--r-----");
                    var d=new Data(id(),b.storage(),name,kind,0,sha,size,rows,seed,seed==null?"upload":"seed-v1",null,Instant.now(),false,meta);
                    return change(b,"publish",old,d,tmp,request);
                }
            }finally{
                Files.deleteIfExists(tmp);
                store.finishStage(local);
            }
        } catch(java.nio.charset.CharacterCodingException invalid){throw new WorkError("INVALID_INPUT");}
        catch(java.nio.file.FileSystemException ex){throw new WorkError("LOCAL_STAGING_FAILED");}
        catch(IOException|NoSuchAlgorithmException ex){throw new WorkError("PUBLISH_FAILED");}
    }

    @PostMapping("/files/{id}/rename")
    synchronized Data rename(@PathVariable String id,@RequestHeader(CLIENT_HEADER) String checked,@RequestBody Edit edit){
        var b=writeTarget(checked);
        var d=get(b,id);
        writable(b,d);
        var name=name(edit.name);
        check(byName(b,name)==null,"FILE_EXISTS");
        var meta=new Meta(d.identity(),"inputs/"+name,d.modified(),d.meta.source,d.meta.owner,d.meta.permission,d.meta.inode);
        var updated=new Data(id(),d.scope,name,d.kind,0,d.sha,d.size,d.rows,d.seed,d.generator,d.expected,Instant.now(),false,meta);
        return change(b,"rename",d,updated,null,id());
    }
    @DeleteMapping({"/data/{id}","/files/{id}"})
    synchronized Data remove(@PathVariable String id,@RequestParam String confirm,@RequestHeader(value=CLIENT_HEADER,required=false) String checked){
        var b=writeTarget(checked);
        var d=get(b,id);
        check(id.equals(confirm),"CONFIRM_REQUIRED");
        writable(b,d);
        return change(b,"delete",d,d.marked(d.meta,true),null,id());
    }
    @GetMapping("/files/{id}/usage")
    Map<String,Boolean> usage(@PathVariable String id){
        var b=space.require();
        return Map.of("busy",inputs.busy(b,get(b,id)));
    }
    @PostMapping("/files/{id}/register")
    synchronized Data register(@PathVariable String id,@RequestBody Edit edit,@RequestHeader(CLIENT_HEADER) String checked){
        var b=writeTarget(checked);
        var d=resolve(b,id);
        check(d.meta!=null && edit.kind!=null && Samples.FORMATS.containsValue(edit.kind),"BAD_FORMAT");
        check(Set.of("external","changed").contains(d.meta.source),"FILE_CHANGED");
        name(d.name);
        available(b,d.path());
        var old=byName(b,d.name);
        if(old!=null)check(!inputs.busy(b,old),"FILE_IN_USE");
        check(d.size<=MAX,"TOO_LARGE");
        byte[] bytes=Base64.getDecoder().decode(call(b,"get",token(d.path())));
        String text=new String(bytes,UTF_8);
        check(!text.isBlank()&&!text.contains("\0")&&Arrays.equals(bytes,text.getBytes(UTF_8)),"INVALID_INPUT");
        String template=edit.template==null?Samples.FORMATS.entrySet().stream()
            .filter(e->e.getValue().equals(edit.kind)).findFirst().orElseThrow().getKey():edit.template;
        check(edit.kind.equals(Samples.FORMATS.get(template)),"BAD_FORMAT");
        Samples.verified(template,text);
        var actual=stat(b,d.path());
        check(actual!=null && d.inode().equals(actual[3]) && sha(bytes).equals(actual[0]) && d.modified()==Long.parseLong(actual[1]),"FILE_CHANGED");
        var meta=new Meta(old==null?id():old.identity(),d.path(),d.modified(),"registered",d.meta.owner,d.meta.permission,Long.parseLong(actual[3]));
        var data=new Data(id(),b.storage(),d.name,edit.kind,0,actual[0],bytes.length,(int)text.lines().count(),null,"external",
            null,Instant.now(),false,meta);
        store.save("file",meta.fileId,data);
        return data;
    }
    Data resolve(Binding b,String id){return resolve(b,id,"inputs");}
    Data resolve(Binding b,String id,String dir){
        if(id.startsWith("external-") && id.contains(".")){
            check(relative(dir)!=null && id.matches("external-[a-f0-9]{64}[.][A-Za-z0-9_-]{1,512}"),"FILE_CHANGED");
            int dot=id.indexOf('.');
            String name;
            try{name=new String(Base64.getUrlDecoder().decode(id.substring(dot+1)),UTF_8);}
            catch(IllegalArgumentException ex){throw new WorkError("FILE_CHANGED");}
            check(!name.contains("/") && !name.startsWith(".snapshot") && !name.equals(".temp"),"BAD_ROOT");
            var e=entry(call(b,"entry",token(dir+"/"+name)).strip());
            var d=external(b,e,null,dir);
            check(d.id.equals(id.substring(0,dot)),"FILE_CHANGED");
            return d;
        }
        if(id.startsWith("external-"))return folder(b,dir).stream().filter(d->d.id.equals(id)).findFirst()
            .orElseThrow(()->new WorkError("FILE_CHANGED"));
        return get(b,id);
    }
    byte[] read(Binding b,Data d){
        byte[] content=Base64.getDecoder().decode(call(b,"get",token(d.path())));
        check(sha(content).equals(d.sha),"INPUT_CHANGED");
        return content;
    }
    @GetMapping("/files/{id}")
    Data detail(@PathVariable String id){return resolve(space.require(),id);}
    @GetMapping({"/data/{id}","/files/{id}/preview"})
    Preview preview(@PathVariable String id,@RequestParam(defaultValue="inputs") String dir){
        var b=space.require();
        var d=resolve(b,id,dir);
        var response=call(b,"preview",token(d.path())).split("\n",2);
        var meta=response[0].split(" ");
        int available=Integer.parseInt(meta[2]);
        var bytes=response.length>1?Base64.getDecoder().decode(response[1]):new byte[0];
        int limit=Math.min(16384,bytes.length);
        while(limit<bytes.length && limit>0 && (bytes[limit]&192)==128)limit--;
        String prefix=new String(bytes,0,limit,UTF_8);
        String text=String.join("\n",prefix.lines().limit(100).toList());
        long modified=Long.parseLong(meta[4]),size=Long.parseLong(meta[6]);
        check(size==d.size && (d.modified()==0 || modified==d.modified()),"FILE_CHANGED");
        String parent=d.path().substring(0,d.path().lastIndexOf('/'));
        var source=(parent.startsWith("outputs/")||parent.startsWith("runs/")) ?
            store.outputOwner(b.target().root()+"/"+parent,b.storage()).map(Jobs.Run::plan).orElse(null) : null;
        return new Preview(text,size>limit||prefix.lines().limit(101).count()>100,b.target().root()+"/"+d.path(),d.sha,
            Integer.parseInt(meta[0]),Integer.parseInt(meta[1]),available<0?null:available,meta[3],modified,decode(meta[5]),size,inputs.busy(b,d),
            source==null?null:source.id(),source==null?null:source.draft().name());
    }
    @GetMapping({"/data/{id}/file","/files/{id}/download"})
    void download(@PathVariable String id,@RequestParam(defaultValue="inputs") String dir,HttpServletResponse response)throws IOException{
        var b=space.require();
        var d=resolve(b,id,dir);
        response.setContentType("application/octet-stream");
        response.setHeader("Content-Disposition",ContentDisposition.attachment().filename(d.name,UTF_8).build().toString());
        response.setContentLengthLong(d.size);
        space.client.transfer(b.target(),script(b,"download",token(d.path())+" "+(d.sha.isEmpty()?"-":d.sha)+" "+d.modified()+" "+d.size),600,null,response.getOutputStream());
    }
}
