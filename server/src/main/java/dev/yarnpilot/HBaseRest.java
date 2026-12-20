package dev.yarnpilot;

import com.fasterxml.jackson.databind.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.stereotype.Component;

import static dev.yarnpilot.WorkError.check;
import static java.nio.charset.StandardCharsets.UTF_8;

// HBase REST JSON protocol. Only fixed table names and application-owned paths are accepted.
@Component
final class HBaseRest {
    record Row(String key,long version,Map<String,String> cells) {}
    record Probe(String version,String jobs,String samples,boolean jobsReady,boolean samplesReady) {}
    private final ObjectMapper json;
    HBaseRest(ObjectMapper json) { this.json=json; }

    static String jobs(String cluster) { return "cf_job_metrics_"+cluster; }
    static String samples(String cluster) { return "cf_resource_samples_"+cluster; }

    private JsonNode request(String root,String path,String method,Object body,boolean optional) {
        HttpURLConnection c=null;
        try {
            c=(HttpURLConnection)URI.create(root+path).toURL().openConnection(Proxy.NO_PROXY);
            c.setConnectTimeout(2800);
            c.setReadTimeout(9000);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestMethod(method);
            c.setRequestProperty("Accept","application/json");
            if(body!=null) {
                byte[] bytes=json.writeValueAsBytes(body);
                c.setRequestProperty("Content-Type","application/json");
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(bytes.length);
                try(var out=c.getOutputStream()){ out.write(bytes); }
            }
            int code=c.getResponseCode();
            if(optional && code==404) return null;
            check(code!=401 && code!=403,"HB_DENIED");
            check(code>=200 && code<300,"HB_HTTP");
            if(body!=null) return null;
            try(var in=c.getInputStream()) {
                byte[] bytes=in.readNBytes(4*1024*1024+1);
                check(bytes.length>0 && bytes.length<=4*1024*1024,"HB_RESPONSE");
                var result=json.readTree(bytes);
                check(result!=null && result.isObject(),"HB_RESPONSE");
                return result;
            }
        } catch(SocketTimeoutException e) {throw new WorkError("HB_TIMEOUT");}
          catch(com.fasterxml.jackson.core.JsonProcessingException | IllegalArgumentException e) {throw new WorkError("HB_RESPONSE");}
          catch(IOException ex) {throw new WorkError("HB_OFFLINE");}
        finally { if(c!=null)c.disconnect(); }
    }

    Probe probe(String root,String cluster,boolean create) {
        check(cluster.matches("[0-9]+"),"SOURCE_CHANGED");
        String version=request(root,"/version/cluster","GET",null,false).path("Version").asText();
        check(version.startsWith("2."),"HB_VERSION");
        String jobs=jobs(cluster), samples=samples(cluster);
        boolean a=schema(root,jobs,List.of("meta","result","resource"),create);
        boolean b=schema(root,samples,List.of("metric"),create);
        return new Probe(version,jobs,samples,a,b);
    }

    private boolean schema(String root,String table,List<String> families,boolean create) {
        String path="/"+table+"/schema";
        var existing=request(root,path,"GET",null,true);
        if(existing==null && !create) return false;
        if(existing==null){
            var columns=families.stream().map(f->Map.of("name",f,"VERSIONS","1")).toList();
            request(root,path,"POST",Map.of("name",table,"ColumnSchema",columns),false);
            existing=request(root,path,"GET",null,false);
        }
        Set<String> names=new HashSet<>();
        for(var f:existing.path("ColumnSchema")) names.add(f.path("name").asText());
        check(existing.path("name").asText().equals(table) && names.containsAll(families),"HB_SCHEMA");
        return true;
    }

    private static String encode(String text){return Base64.getEncoder().encodeToString(text.getBytes(UTF_8));}
    private static String decode(JsonNode field){
        check(field.isTextual(),"HB_RESPONSE");
        try{return new String(Base64.getDecoder().decode(field.asText()),UTF_8);}
        catch(IllegalArgumentException e){throw new WorkError("HB_RESPONSE");}
    }
    private static String escape(String value) {return URLEncoder.encode(value,StandardCharsets.UTF_8);}

    private List<Row> read(String root,String path,boolean optional){
        var data=request(root,path,"GET",null,optional);
        if(data==null)return List.of();
        check(data.path("Row").isArray(),"HB_RESPONSE");
        var rows=new ArrayList<Row>();
        for(var item:data.path("Row")){
            var cells=new TreeMap<String,String>();
            long version=-1;
            for(var cell:item.path("Cell")){
                long ts=cell.path("timestamp").asLong(-1);
                check(ts>=0 && (version==-1 || version==ts),"HB_VERSION_CONFLICT");
                version=ts;
                check(cells.put(decode(cell.path("column")),decode(cell.path("$")))==null,"HB_RESPONSE");
            }
            check(!cells.isEmpty(),"HB_RESPONSE");
            rows.add(new Row(decode(item.path("key")),version,cells));
        }
        return rows;
    }

    Row get(String root,String table,String key){
        var rows=read(root,"/"+table+"/"+escape(key),true);
        check(!rows.isEmpty(),"HB_ROW_MISSING");
        check(rows.size()==1 && key.equals(rows.getFirst().key),"HB_RESPONSE");
        return rows.getFirst();
    }

    List<Row> scan(String root,String table,String from,String to){
        var rows=read(root,"/"+table+"/*?startrow="+escape(from)+"&endrow="+escape(to)+"&limit=101",false);
        check(rows.stream().allMatch(r->r.key.compareTo(from)>=0 && r.key.compareTo(to)<0),"HB_RESPONSE");
        return rows;
    }

    private static final int BATCH_SIZE=16;

    private static void uniqueKeys(List<Row> rows){
        check(rows.stream().map(Row::key).distinct().count()==rows.size(),"HB_KEY_CONFLICT");
    }

    // Read actual cells, even when a local snapshot is available. Never return a partial match.
    List<Row> readVerified(String root,String table,List<Row> expected){
        uniqueKeys(expected);
        List<Row> result=new ArrayList<>();
        for(int start=0;start<expected.size();start+=BATCH_SIZE){
            var page=expected.subList(start,Math.min(start+BATCH_SIZE,expected.size()));
            var query=new StringJoiner("&","/"+table+"/multiget?","");
            for(Row row:page)query.add("row="+escape(row.key));
            var actual=new HashMap<String,Row>();
            for(Row row:read(root,query.toString(),false))
                check(actual.put(row.key,row)==null,"HB_MISMATCH");
            for(Row row:page){
                Row current=actual.remove(row.key);
                check(row.equals(current),"HB_MISMATCH");
                result.add(current);
            }
            check(actual.isEmpty(),"HB_MISMATCH");
        }
        return result;
    }

    // Retries preserve both the row key and every cell timestamp.
    void writeVerified(String root,String table,List<Row> rows,Runnable guard){
        uniqueKeys(rows);
        for(int start=0;start<rows.size();start+=BATCH_SIZE){
            var page=rows.subList(start,Math.min(start+BATCH_SIZE,rows.size()));
            var payload=json.createObjectNode();
            var values=payload.putArray("Row");
            for(Row row:page){
                var cells=values.addObject().put("key",encode(row.key)).putArray("Cell");
                row.cells.forEach((key,value)->cells.addObject().put("column",encode(key))
                    .put("timestamp",row.version).put("$",encode(value)));
            }
            guard.run();
            request(root,"/"+table+"/batch","PUT",payload,false);
            readVerified(root,table,page);
        }
    }
}
