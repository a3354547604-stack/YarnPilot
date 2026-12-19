package dev.yarnpilot;

import static java.nio.charset.StandardCharsets.UTF_8;
import static dev.yarnpilot.WorkError.check;
import java.time.Instant;
import java.util.*;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import dev.yarnpilot.WorkSpace.Binding;

@RestController
@RequestMapping("/api/v1/work/data")
final class Datasets {
    static final int MAX = 2097152;
    static final String CLIENT_HEADER = "X-YarnPilot-Client";
    record Data(String id, String scope, String name, String kind, int version, String sha, int size,
                int rows, Long seed, String generator, Map<String,Samples.Expected> expected, Instant created, boolean deleted) {
        Data removed() {
            return new Data(id,scope,name,kind,version,sha,size,rows,seed,generator,expected,created,true);
        }
    }
    record Upload(String name, String kind, String content) {}
    record Preview(String text, boolean truncated, String path, String sha, int blocks, int replication, Integer available, String permission) {}
    private final WorkStore store;
    private final WorkSpace space;
    Datasets(WorkStore store, WorkSpace space) { this.store=store; this.space=space; }

    static String sha(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    static String id() { return UUID.randomUUID().toString().replace("-",""); }

    static String tool(String name) {
        byte[] source = PilotClient.script(name+".java.txt").getBytes(UTF_8);
        return "artifact="+sha(source)+"\nmain="+name+"\nsrc="+PilotClient.encode(source)+"\n"+
            PilotClient.script("build.sh")+"\n";
    }

    String operation(Binding b, String action, Data data, String argument, byte[] upload) {
        StringBuilder script = new StringBuilder(b.begin()).append(tool("WorkspaceIO"));
        if (upload!=null) {
            script.append("temp=$(mktemp \"$cache/put.XXXXXXXX\")\ntrap 'rm -f \"$temp\"' EXIT\n")
                .append("base64 -d > \"$temp\" <<'DATA'\n").append(PilotClient.encode(upload)).append("\nDATA\n");
        }
        script.append("hadoop jar \"$jarfile\" WorkspaceIO \"$root\" ").append(b.fs()).append(" ")
            .append(b.actor()).append(" ").append(action);
        if (data!=null) script.append(" ").append(data.id()).append(" ").append(data.sha());
        if (upload!=null) script.append(" \"$temp\"");
        if (argument!=null) {
            check(argument.matches("[a-zA-Z0-9_.\\-/]+"), "BAD_ROOT");
            script.append(" ").append(argument);
        }
        return space.client.execute(b.target(),script.toString(),55);
    }

    List<Data> all(Binding b) {
        return store.list("dataset", Data.class).stream().filter(d -> b.scope().equals(d.scope())).toList();
    }
    Data get(Binding b,String id) {
        return all(b).stream().filter(d->!d.deleted() && d.id().equals(id)).findFirst()
            .orElseThrow(()->new WorkError("INPUT_MISSING"));
    }

    record Entry(String name,boolean folder,long bytes,String permission,long modified) {}

    static String relative(String path) {
        check(path!=null && path.length()<=512 && (path.isEmpty() ||
            path.matches("(inputs|runs)(/[a-zA-Z0-9_][a-zA-Z0-9_.-]*){0,8}")),"BAD_ROOT");
        return path.isEmpty()?null:path;
    }

    @GetMapping("/browse")
    List<Entry> browse(@RequestParam(defaultValue="") String path) {
        String relative=relative(path);
        return operation(space.require(),"browse",null,relative,null).lines().map(line->{
            var f=line.split("\t");
            return new Entry(f[0],Boolean.parseBoolean(f[1]),Long.parseLong(f[2]),f[3],Long.parseLong(f[4]));
        }).toList();
    }

    @GetMapping
    List<Data> list() {
        var binding = space.require();
        var ids = operation(binding,"list",null,null,null).lines().toList();
        return all(binding).stream().filter(d -> !d.deleted() && ids.contains(d.id())).toList();
    }

    @PostMapping("/generate")
    Data generate(@RequestBody Samples.Spec spec,
                  @RequestHeader(value=CLIENT_HEADER, required=false) String checked) {
        check(spec.kind()!=null,"BAD_FORMAT");
        return publish(spec.kind()+(spec.kind().equals("orders")?".csv":".txt"),spec.kind(),Samples.generate(spec),spec.seed(),checked);
    }

    @PostMapping
    Data upload(@RequestBody Upload input,
                @RequestHeader(value=CLIENT_HEADER, required=false) String checked) {
        check(input.content()!=null && input.content().length()<=2800000,"TOO_LARGE");
        byte[] bytes;
        try { bytes=Base64.getDecoder().decode(input.content()); }
        catch (IllegalArgumentException ex) { throw new WorkError("INVALID_INPUT"); }
        return publish(input.name(),input.kind(),bytes,null,checked);
    }

    private Binding writeTarget(String checked) {
        var b=space.require();
        check(b.checked().toString().equals(checked),"SOURCE_CHANGED");
        return b;
    }

    synchronized Data publish(String name, String kind, byte[] bytes, Long seed, String checked) {
        check(name!=null && name.matches("[\\p{L}0-9_-][\\p{L}0-9_. -]{0,79}"), "BAD_NAME");
        check(kind!=null && Set.of("words","search","logs","orders").contains(kind),"BAD_FORMAT");
        check(bytes.length>0 && bytes.length<=MAX, "TOO_LARGE");
        String text=new String(bytes,UTF_8);
        check(!text.isBlank() && !text.contains("\0") && Arrays.equals(bytes,text.getBytes(UTF_8)),"INVALID_INPUT");
        var b=writeTarget(checked);
        int version=1+all(b).stream().filter(d->d.name().equals(name)).mapToInt(Data::version).max().orElse(0);
        Data d=new Data(id(),b.scope(),name,kind,version,sha(bytes),bytes.length,(int)text.lines().count(),seed,
            seed==null?"upload":"seed-v1",Samples.expected(kind,text),Instant.now(),false);
        check("OK".equals(operation(b,"put",d,null,bytes)),"PUBLISH_FAILED");
        store.save("dataset", d.id(), d);
        return d;
    }

    byte[] read(Binding b, Data d) {
        byte[] content = Base64.getDecoder().decode(operation(b,"get",d,null,null));
        check(sha(content).equals(d.sha()),"INPUT_CHANGED");
        return content;
    }

    @GetMapping("/{id}")
    Preview preview(@PathVariable String id) {
        var b=space.require();
        var d=get(b,id);
        // The client verifies the complete file and transfers only a bounded prefix.
        var response=operation(b,"preview",d,null,null).split("\n",2);
        var meta=response[0].split(" ");
        int available=Integer.parseInt(meta[2]);
        var bytes=Base64.getDecoder().decode(response[1]);
        int limit=Math.min(16384,bytes.length);
        while(limit<bytes.length && limit>0 && (bytes[limit]&192)==128) limit--;
        String text=String.join("\n",new String(bytes,0,limit,UTF_8).lines().limit(100).toList());
        return new Preview(text,d.rows()>100 || bytes.length>limit,b.target().root()+"/inputs/"+id+"/data",d.sha(),
            Integer.parseInt(meta[0]), Integer.parseInt(meta[1]), available<0?null:available, meta[3]);
    }

    @GetMapping("/{id}/file")
    ResponseEntity<byte[]> download(@PathVariable String id) {
        var b=space.require();
        var d=get(b,id);
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM)
            .header("Content-Disposition", ContentDisposition.attachment().filename(d.name(),UTF_8).build().toString())
            .body(read(b,d));
    }

    @DeleteMapping("/{id}")
    synchronized Data remove(@PathVariable String id,@RequestParam String confirm,
                             @RequestHeader(value=CLIENT_HEADER, required=false) String checked) {
        var b=writeTarget(checked);
        var d=get(b,id);
        check(id.equals(confirm),"CONFIRM_REQUIRED");
        check(!store.list("reference",String.class).contains(id), "IN_USE");
        check("OK".equals(operation(b,"delete",d,null,null)),"DELETE_FAILED");
        store.save("dataset",id,d.removed());
        return d.removed();
    }
}
