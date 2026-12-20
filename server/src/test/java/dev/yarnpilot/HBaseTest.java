package dev.yarnpilot;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import dev.yarnpilot.HBaseArchive.*;
import dev.yarnpilot.HBaseRest.*;
import dev.yarnpilot.HBaseRows.*;
import java.net.InetSocketAddress;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class HBaseTest {
    @TempDir Path dir;
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();
    final WorkSpace space=mock(WorkSpace.class);
    final Jobs jobs=mock(Jobs.class);
    final Experiments experiments=mock(Experiments.class);
    final ResourceManager rm=mock(ResourceManager.class);
    final HBaseRest rest=mock(HBaseRest.class);
    final String token=Instant.EPOCH.toString(), url="http://hb.invalid";
    final WorkSpace.Binding binding=new WorkSpace.Binding(null,"profile","http://rm.invalid","123",null,
        "pilot",Instant.EPOCH,Map.of(),true);
    final Jobs.Review plan=new Jobs.Review("id",new Jobs.Draft("test","daily","input","default"),
        null,binding,"",null,null);
    final List<Jobs.App> apps=List.of(new Jobs.App("application_123_0001","FINISHED","SUCCEEDED",10,20,100),
        new Jobs.App("application_123_0002","FAILED","FAILED",20,30,100));
    final Jobs.Run run=new Jobs.Run(plan,"FAILED",false,Instant.ofEpochMilli(1),
        Instant.ofEpochMilli(42),apps,"private log","failure",List.of("private output"));
    final Probe probe=new Probe("2.5",HBaseRest.jobs("123"),HBaseRest.samples("123"),true,true);
    WorkStore store;
    HBaseRows rows;
    HBaseArchive service;

    @BeforeEach void setup() throws Exception {
        store=new WorkStore(dir,json);
        rows=spy(new HBaseRows(store,jobs,rm));
        service=new HBaseArchive(store,space,jobs,experiments,rows,rest);
        when(space.client()).thenReturn(Optional.of(binding));
        when(jobs.list()).thenReturn(List.of(run));
        when(jobs.find("id")).thenReturn(run);
        when(rest.probe(anyString(),eq("123"),anyBoolean())).thenReturn(probe);
    }

    @Test void oneRowPerHiveApplicationAndUnknownResourcesStayAbsent(){
        var src=service.status().sources().getFirst();
        var bundle=rows.build(src,"123");
        assertTrue(bundle.samples().isEmpty());
        assertEquals(2,bundle.applications().size());
        var first=bundle.applications().getFirst();
        assertEquals("HIVE#19700101T000000001Z#application_123_0001",first.key());
        assertEquals(42,first.version());
        assertEquals("10",first.cells().get("result:duration_ms"));
        assertEquals("SUCCEEDED",first.cells().get("result:final_status"));
        assertEquals("FAILED",first.cells().get("result:run_state"));
        assertNull(first.cells().get("resource:peak_allocated_mb"));
        assertEquals("NO_RUNNING_SAMPLE",first.cells().get("resource:peak_issue"));
        assertEquals("RM_COUNTER_UNAVAILABLE",first.cells().get("resource:counter_issue"));
        assertFalse(bundle.toString().contains("private"));
    }

    @Test void pausesRetriesAndReplaysFrozenSnapshotAfterRestart() throws Exception {
        var c=service.enable(token,new Endpoint(url+"/"));
        var choice=new Selection(c.scope(),"id");
        service.sync();
        assertTrue(service.status().tickets().isEmpty());
        service.pause(token,choice);
        assertEquals(service.enqueue(token,choice),service.enqueue(token,choice));
        service.sync();
        verify(rows,never()).build(any(),any());
        service.resume(token,choice);
        doThrow(new WorkError("HB_OFFLINE")).doNothing().when(rest).writeVerified(eq(url),eq(probe.jobs()),any(),any());
        service.sync();
        var retry=service.status().tickets().getFirst();
        assertEquals("HB_OFFLINE",retry.issue());
        assertTrue(retry.next()>System.currentTimeMillis());
        var reboot=new HBaseArchive(new WorkStore(dir,json),space,jobs,experiments,rows,rest);
        reboot.sync();
        assertEquals(retry,reboot.status().tickets().getFirst());
        reboot.enqueue(token,choice);
        reboot.sync();
        assertEquals("VERIFIED",reboot.status().tickets().getFirst().state());
        reboot.enqueue(token,choice);
        reboot.sync();
        verify(rows,times(1)).build(any(),any());
        assertEquals(1,reboot.status().tickets().size());
        assertEquals(3,reboot.status().tickets().getFirst().attempts());
        var payload=store.get("hb-data/"+c.scope(),"id",Bundle.class).orElseThrow();
        verify(rest,times(3)).writeVerified(eq(url),eq(probe.jobs()),eq(payload.applications()),any());
        var row=payload.applications().getFirst();
        when(rest.get(url,probe.jobs(),row.key())).thenReturn(row,new Row(row.key(),999,row.cells()));
        assertEquals("MATCH",reboot.get(c.scope(),row.key()).verification());
        assertEquals("MISMATCH",reboot.get(c.scope(),row.key()).verification());
    }

    @Test void readingOneSourceRequiresVerifiedArchiveAndFreshRemoteRows(){
        var c=service.enable(token,new Endpoint(url));
        var selection=new Selection(c.scope(),"id");
        service.enqueue(token,selection);
        assertEquals("HB_UNVERIFIED",assertThrows(WorkError.class,()->service.source(c.scope(),"id")).getMessage());
        verify(rest,never()).readVerified(any(),any(),any());
        service.sync();
        var frozen=store.get("hb-data/"+c.scope(),"id",Bundle.class).orElseThrow().applications();
        when(rest.readVerified(url,probe.jobs(),frozen)).thenReturn(frozen)
            .thenThrow(new WorkError("HB_OFFLINE"));
        assertEquals(frozen,service.source(c.scope(),"id").rows());
        assertEquals("HB_OFFLINE",assertThrows(WorkError.class,()->service.source(c.scope(),"id")).getMessage());
        assertThrows(WorkError.class,()->service.source(c.scope(),"missing"));
        assertThrows(WorkError.class,()->service.source("old","id"));
        verify(rest,times(2)).readVerified(any(),any(),any());
    }

    @Test void differentDestinationDoesNotInheritPendingWork(){
        assertThrows(WorkError.class,()->service.probe(token,new Endpoint("http://name@host/secret")));
        assertThrows(WorkError.class,()->service.enable("stale",new Endpoint(url)));
        verifyNoInteractions(rest);
        var first=service.enable(token,new Endpoint(url));
        var choice=new Selection(first.scope(),"id");
        service.enqueue(token,choice);
        var second=service.enable(token,new Endpoint("https://other.invalid"));
        service.sync();
        assertTrue(service.status().tickets().isEmpty());
        assertNotEquals(first.scope(),second.scope());
        assertThrows(WorkError.class,()->service.pause(token,choice));
        assertThrows(WorkError.class,()->service.enqueue(token,choice));
        assertThrows(WorkError.class,()->service.get(second.scope(),"MR#20260101T010101111Z#application_321_0001"));
        assertThrows(WorkError.class,()->service.scan(second.scope(),"MR",2,1));
        assertThrows(WorkError.class,()->service.scan(second.scope(),"OTHER",1,2));
        service.enable(token,new Endpoint(url));
        assertEquals("PENDING",service.status().tickets().getFirst().state());
    }

    @Test void interruptedSendingAndScanOverflow(){
        var config=service.enable(token,new Endpoint(url));
        store.save("hb-queue/"+config.scope(),"id",new Ticket("id","SENDING","",1,0,0,0,0));
        service.sync();
        assertEquals("VERIFIED",service.status().tickets().getFirst().state());
        assertEquals(2,service.status().tickets().getFirst().attempts());
        var row=new Row("test",42,Map.of("meta:app_id","a"));
        when(rest.scan(url,probe.jobs(),"MR#19700101T000000000Z#","MR#19700101T000000001Z#"))
            .thenReturn(Collections.nCopies(101,row));
        var page=service.scan(config.scope(),"MR",0,1);
        assertTrue(page.truncated());
        assertEquals(100,page.rows().size());
    }

    @Test void protocolUsesReadOnlyProbeThenCreatesMissingTablesAndRejectsMissingCells() throws Exception {
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var schemas=new java.util.concurrent.ConcurrentHashMap<String,String>();
        var data=new AtomicReference<String>();
        var readback=new AtomicReference<>("");
        server.createContext("/",x->{
            String path=x.getRequestURI().getPath(),value;
            if(path.equals("/version/cluster"))value=json.writeValueAsString(Map.of("Version","2.5.16"));
            else if(path.endsWith("/schema")){
                if(x.getRequestMethod().equals("POST"))schemas.put(path,new String(x.getRequestBody().readAllBytes(),UTF_8));
                value=schemas.get(path);
            }else if(path.endsWith("/batch")){
                data.set(new String(x.getRequestBody().readAllBytes(),UTF_8));
                value="ok";
            }else value=readback.get().isEmpty()?data.get():readback.get();
            byte[] body=(value==null?"":value).getBytes(UTF_8);
            x.sendResponseHeaders(value==null?404:200,body.length);
            try(var out=x.getResponseBody()){out.write(body);}
        });
        server.start();
        try{
            var client=new HBaseRest(json);
            String host="http://127.0.0.1:"+server.getAddress().getPort();
            assertFalse(client.probe(host,"123",false).jobsReady());
            assertTrue(schemas.isEmpty());
            assertTrue(client.probe(host,"123",true).samplesReady());
            assertEquals(2,schemas.size());
            var row=new Row("MR#key",1234,Map.of("meta:app_id","测试"));
            client.writeVerified(host,probe.jobs(),List.of(row),()->{});
            assertEquals(row,client.get(host,probe.jobs(),row.key()));
            var changed=new Row(row.key(),row.version()+1,row.cells());
            assertEquals("HB_MISMATCH",assertThrows(WorkError.class,()->
                client.readVerified(host,probe.jobs(),List.of(changed))).getMessage());
            assertEquals("HB_KEY_CONFLICT",assertThrows(WorkError.class,()->
                client.writeVerified(host,probe.jobs(),List.of(row,row),()->fail("no write"))).getMessage());
            var keys=java.util.stream.IntStream.range(0,17).mapToObj(i->
                new Row("MR#"+i,100+i,Map.of("meta:app_id","app"+i))).toList();
            var calls=new java.util.concurrent.atomic.AtomicInteger();
            client.writeVerified(host,probe.jobs(),keys,calls::incrementAndGet);
            assertEquals(2,calls.get());
            readback.set(json.writeValueAsString(Map.of("Row",List.of())));
            assertEquals("HB_MISMATCH",assertThrows(WorkError.class,()->
                client.writeVerified(host,probe.jobs(),List.of(row),()->{})).getMessage());
            schemas.put("/"+probe.jobs()+"/schema","{}");
            assertEquals("HB_SCHEMA",assertThrows(WorkError.class,()->client.probe(host,"123",true)).getMessage());
            assertEquals("{}",schemas.get("/"+probe.jobs()+"/schema"));
        }finally{server.stop(0);}
    }
}
