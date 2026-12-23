package dev.yarnpilot;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.yarnpilot.EnvironmentGuard.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class EnvironmentGuardTest {
    static final Policy rule=new Policy(3,2000,60000);
    static final Base base=new Base("1234",2,4096,4,"default","100/100/512");
    static Sample idle(Instant t){
        return new Sample(new ExperimentLoad(t,0L,0L,0L,0L,2L,""),base,3L,0L,4096L,4L,0L,0L,0L,"");
    }
    static Stage sealed(int i,List<Sample> window){
        var last=window.getLast();
        var at=last.load().at();
        return new Stage(i,rule,window.getFirst().load().at(),at,3,"",window.getFirst(),last,window,at,0L,
            at.plusSeconds(5),2,"",at.plusSeconds(7));
    }
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();
    final Clock clock=mock(Clock.class);
    final Instant t=Instant.parse("2026-01-01T00:00:00Z");
    @TempDir Path dir;
    WorkStore store;
    EnvironmentGuard guard;
    @BeforeEach void setup() throws Exception {
        store=new WorkStore(dir,json);
        guard=new EnvironmentGuard(store,null,"experiment",rule,clock);
    }
    ExperimentLoad submit(int sec,Sample s){
        when(clock.instant()).thenReturn(t.plusSeconds(sec));
        return guard.admit("test",0,s);
    }
    int streak(){return guard.book("test").last().streak();}

    @Test void eachCheckReadsThroughHttpAndConfirmsIdentityAfterMetrics() throws Exception {
        var server=com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        var reads=new java.util.concurrent.atomic.AtomicInteger();
        var metrics=new java.util.concurrent.atomic.AtomicInteger();
        var cached=new java.util.concurrent.atomic.AtomicBoolean();
        server.createContext("/ws/v1/cluster/",exchange->{
            try(exchange){
                String path=exchange.getRequestURI().getPath();
                if(!String.valueOf(exchange.getRequestHeaders().getFirst("Cache-Control")).contains("no-cache"))
                    cached.set(true);
                if(path.endsWith("/metrics") && metrics.incrementAndGet()==1){
                    exchange.sendResponseHeaders(503,-1);
                    return;
                }
                String body=path.endsWith("/info")
                    ? "{\"clusterInfo\":{\"id\":"+(reads.incrementAndGet()==5?5678:1234)+"}}"
                    : path.endsWith("/scheduler") ? """
                      {"scheduler":{"schedulerInfo":{"queueName":"default","numApplications":0,
                       "resourcesUsed":{"memory":0,"vCores":0},"state":"RUNNING","absoluteCapacity":100,"absoluteMaxCapacity":100}}}
                      """ : """
                      {"clusterMetrics":{"appsRunning":0,"appsPending":0,"allocatedMB":0,"allocatedVirtualCores":0,
                       "activeNodes":2,"availableMB":4096,"availableVirtualCores":4,"totalMB":4096,
                       "totalVirtualCores":4,"containersAllocated":0,"appsSubmitted":1,"unhealthyNodes":0}}
                      """;
                byte[] data=body.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200,data.length);
                exchange.getResponseBody().write(data);
            }
        });
        server.start();
        try {
            var binding=mock(WorkSpace.Binding.class);
            when(binding.url()).thenReturn("http://127.0.0.1:"+server.getAddress().getPort());
            when(binding.cluster()).thenReturn("1234");
            var plan=new Experiments.Plan("id",new Experiments.Spec("test","default",List.of(),"",2),binding,List.of(),t);
            var probe=new EnvironmentGuard(store,new ResourceManager(json),"experiment",rule,clock);
            assertEquals("HTTP_ERROR",probe.sample(plan).reason());
            assertEquals("",probe.sample(plan).reason());
            assertEquals("SOURCE_CHANGED",probe.sample(plan).reason());
            assertEquals(3,metrics.get());
            assertFalse(cached.get());
        } finally {
            server.stop(0);
        }
    }

    @Test void shortSubmissionBetweenIdleSnapshotsResetsStreak(){
        submit(0,idle(t));
        submit(2,idle(t.plusSeconds(2)));
        var x=idle(t.plusSeconds(4));
        assertNull(submit(4,new Sample(x.load(),base,4L,0L,4096L,4L,0L,0L,0L,"")));
        assertEquals(1,streak());
    }

    @Test void repeatedCachedAndStaleSamplesCannotQualify(){
        assertNull(submit(0,idle(t)));
        assertNull(submit(2,idle(t)));
        assertEquals(1,streak());
        assertNull(submit(4,idle(t)));
        assertEquals(0,streak());
        assertNull(submit(6,idle(t.plusSeconds(6))));
        assertNull(submit(8,idle(t.plusSeconds(8))));
        assertNotNull(submit(10,idle(t.plusSeconds(10))));
        assertFalse(guard.book("test").last().trusted());
    }
    @Test void recoveryRestartsStreakAndPreservesTimeout(){
        submit(0,idle(t));submit(2,idle(t.plusSeconds(2)));
        guard=new EnvironmentGuard(store,null,"experiment",rule,clock);
        assertNull(submit(4,idle(t.plusSeconds(4))));
        assertEquals(1,streak());
        assertEquals("ENV_TIMEOUT",submit(60,idle(t.plusSeconds(60))).reason());
    }
    @Test void busyOrMissingResetsButDoesNotAdmit(){
        for(String issue:List.of("BUSY","PARTIAL","TIMEOUT","NODE_HEALTH","QUEUE_UNKNOWN")){
            submit(0,idle(t));
            var s=new Sample(ExperimentLoad.absent(issue,t.plusSeconds(2)),null,null,null,null,null,null,null,null,issue);
            assertNull(submit(2,s));
            assertEquals(0,streak());
        }
        assertEquals("SOURCE_CHANGED",submit(4,new Sample(ExperimentLoad.absent("SOURCE_CHANGED",t.plusSeconds(4)),
            null,null,null,null,null,null,null,null,"SOURCE_CHANGED")).reason());
    }
    @Test void changedQueueOrNodesCannotMatchFirstRound(){
        var window=List.of(idle(t),idle(t.plusSeconds(2)),idle(t.plusSeconds(4)));
        store.save("environment/experiment","test",new Book(List.of(sealed(0,window))));
        for(var b:List.of(new Base("1234",1,4096,4,"default","100/100/512"),
                new Base("1234",2,4096,4,"default","50/100/512"))){
            var at=t.plusSeconds(20);
            when(clock.instant()).thenReturn(at);
            assertNull(guard.admit("test",1,new Sample(idle(at).load(),b,5L,0L,4096L,4L,0L,0L,0L,"")));
            assertEquals("ENV_MISMATCH",guard.book("test").last().reason());
        }
    }
    @Test void observedExternalSubmissionDisqualifiesEvenVerifiedOutput(){
        var at=t.plusSeconds(6);
        when(clock.instant()).thenReturn(at);
        var end=new Sample(idle(at).load(),base,5L,0L,4096L,4L,0L,0L,0L,"");
        var probe=new EnvironmentGuard(store,null,"experiment",rule,clock){
            @Override Sample sample(Experiments.Plan plan){return end;}
        };
        var jobs=mock(Jobs.class);
        var apps=List.of(new Jobs.App("app","FINISHED","SUCCEEDED",1,5,100));
        when(jobs.find("run")).thenReturn(new Jobs.Run(null,"SUCCEEDED",false,t,at,apps,"","",List.of()));
        for(int sec=0;sec<=4;sec+=2){
            when(clock.instant()).thenReturn(t.plusSeconds(sec));
            probe.admit("x",0,idle(t.plusSeconds(sec)));
        }
        when(clock.instant()).thenReturn(at);
        probe.observe("x",null,List.of("run"),jobs);
        assertEquals("ENV_ACTIVITY",probe.book("x").problem());
        assertFalse(probe.book("x").trusted(List.of(idle(t.plusSeconds(4)).load())));
    }

    @Test void queueAndClusterMustBothBeIdle() throws Exception {
        var q=json.readTree("""
            {"queueName":"default","numApplications":0,"resourcesUsed":{"memory":0,"vCores":0},
             "state":"RUNNING","absoluteCapacity":100,"absoluteMaxCapacity":100}
            """);
        var m=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree("""
            {"appsRunning":0,"appsPending":0,"allocatedMB":0,"allocatedVirtualCores":0,"activeNodes":2,
             "availableMB":4096,"availableVirtualCores":4,"totalMB":4096,"totalVirtualCores":4,
             "containersAllocated":0,"appsSubmitted":1,"unhealthyNodes":0}
            """);
        assertEquals("",EnvironmentGuard.parse("1234","default",q,m,t).reason());
        assertEquals("BUSY",EnvironmentGuard.parse("1234","default",q,m.put("containersAllocated",1),t).reason());
        m.remove("availableMB");
        assertEquals("PARTIAL",EnvironmentGuard.parse("1234","default",q,m,t).reason());
        assertEquals("QUEUE_UNKNOWN",EnvironmentGuard.parse("1234","unknown",q,m,t).reason());
    }
}
