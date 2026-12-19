package dev.yarnpilot;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;

class JobsTest {
    @TempDir Path dir;
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();
    final String url="http://rm:8088";
    final PilotClient.Target target=new PilotClient.Target("ssh","client",22,"pilot","example","/user/pilot/jobs",url);
    final WorkSpace.Binding binding=new WorkSpace.Binding(target,"profile",url,"1234","hdfs://nn:9000",
        "pilot", Instant.now(),Map.of("hive","yes"),true);
    final ResourceManager rm=mock(ResourceManager.class);
    final PilotClient client=mock(PilotClient.class);
    final Datasets datasets=mock(Datasets.class);
    WorkSpace space;
    WorkStore store;
    Jobs jobs;

    @BeforeEach void setup() throws Exception {
        store=new WorkStore(dir,json);
        var settings=mock(SettingsController.class);
        when(settings.current()).thenReturn(new Settings.ConnectionState(new Settings.Profile("profile","test",url),null));
        space=spy(new WorkSpace(store,client,settings,rm));
        doReturn(binding).when(space).require();
        doNothing().when(space).verify(any());
        jobs=new Jobs(space,datasets,store);
    }

    String prepare(String template) {
        String kind=Samples.FORMATS.get(template);
        String file="a".repeat(32);
        var input=new Datasets.Data(file,binding.scope(),"input",kind,1,"a".repeat(64),9,1,null,"upload",
            Map.of(template,new Samples.Expected(0,1,0,List.of("apple\t1"))),Instant.now(),false);
        when(datasets.get(binding,file)).thenReturn(input);
        when(datasets.operation(eq(binding),eq("validate"),eq(input),anyString(),isNull())).thenReturn("OK");
        return jobs.review(new Jobs.Draft("test",template,file,"default")).id();
    }

    void response(String id,int count,String result) throws Exception {
        var tree=json.createObjectNode();
        var records=tree.putObject("apps").putArray("app");
        for (int i=0;i<count;i++) {
            records.addObject().put("id","application_1234_000"+i).put("user","pilot")
                .put("name","yp-"+id).put("applicationTags","yp-"+id).put("state","FINISHED").put("finalStatus","SUCCEEDED");
        }
        when(rm.read(url,"apps?applicationTags=yp-"+id)).thenReturn(tree);
        doReturn("DONE 123\n"+PilotClient.encode("log".getBytes(UTF_8))+"\n"+PilotClient.encode(result.getBytes(UTF_8)))
            .when(client).execute(eq(target),contains("read -r phase"),eq(18));
    }

    @Test void consumedReviewAndCancelledQueueSurviveRestart() {
        var id=prepare("wordcount");
        assertEquals(jobs.confirm(id),jobs.confirm(id));
        assertEquals("CANCELLED",jobs.stop(id).state());
        var restored=new Jobs(space,datasets,store);
        assertEquals("CANCELLED",restored.confirm(id).state());
        restored.reconcile(id);
        assertEquals(1,restored.list().size());
        verifyNoInteractions(client);
    }

    @Test void failedInsertRollsBackTheInputReference() {
        var id=prepare("wordcount");
        store.save("run",id,"occupied");
        assertThrows(WorkError.class,()->jobs.confirm(id));
        assertTrue(store.list("reference",String.class).isEmpty());
        assertTrue(jobs.list().isEmpty());
    }

    @Test void stopDuringPreflightPreventsHandoffEvenWhenChecksFail() {
        for (boolean failCheck: List.of(false,true)) {
            var id=prepare("wordcount");
            jobs.confirm(id);
            doAnswer(call -> {
                jobs.stop(id);
                if (failCheck) throw new WorkError("SOURCE_CHANGED");
                return null;
            }).when(space).verify(binding);
            jobs.reconcile(id);
            assertEquals("CANCELLED",new Jobs(space,datasets,store).confirm(id).state());
        }
        verifyNoInteractions(client);
    }

    @Test void observedApplicationSurvivesLostClientAndRestart() throws Exception {
        var id=prepare("daily");
        jobs.confirm(id);
        when(client.execute(eq(target),anyString(),eq(60))).thenReturn("OK");
        jobs.reconcile(id);
        response(id,1,"apple\t1");
        when(client.execute(eq(target),contains("read -r phase"),eq(18)))
            .thenThrow(new WorkError("SSH_FAILED"));
        jobs.reconcile(id);
        var restored=new Jobs(space,datasets,store);
        var pending=restored.confirm(id);
        assertEquals("UNKNOWN",pending.state());
        assertEquals("SSH_FAILED",pending.issue());
        assertEquals("application_1234_0000",pending.apps().getFirst().id());
        assertNull(pending.ended());
        response(id,2,"apple\t1");
        restored.reconcile(id);
        assertEquals("SUCCEEDED",restored.confirm(id).state());
        verify(client,times(1)).execute(eq(target),anyString(),eq(60));
    }

    @Test void noSecondDispatchAfterLostReceipt() throws Exception {
        var id=prepare("wordcount");
        jobs.confirm(id);
        when(client.execute(eq(target),anyString(),eq(60))).thenThrow(new WorkError("CLIENT_TIMEOUT"));
        assertThrows(WorkError.class,()->jobs.reconcile(id));
        var restored=new Jobs(space,datasets,store);
        response(id,1,"apple\t1");
        restored.reconcile(id);
        assertEquals("SUCCEEDED",restored.list().getFirst().state());
        verify(client,times(1)).execute(eq(target),anyString(),eq(60));
    }

    @Test void rejectedOutputAndRetryKeepSeparateSnapshots() throws Exception {
        var id=prepare("wordcount");
        jobs.confirm(id);
        when(client.execute(eq(target),anyString(),eq(60))).thenReturn("OK");
        jobs.reconcile(id);
        response(id,1,"apple\t2");
        jobs.reconcile(id);
        var failed=jobs.stop(id);
        assertEquals("FAILED",failed.state());
        assertEquals("OUTPUT_MISMATCH",failed.issue());
        var second=jobs.confirm(prepare("wordcount"));
        assertNotEquals(failed.plan().output(),second.plan().output());
        assertEquals(failed,jobs.confirm(id));
    }

    @Test void hiveRequiresBothApplications() throws Exception {
        var id=prepare("daily");
        jobs.confirm(id);
        when(client.execute(eq(target),anyString(),eq(60))).thenReturn("OK");
        jobs.reconcile(id);
        response(id,1,"apple\t1");
        jobs.reconcile(id);
        assertEquals("UNKNOWN",jobs.list().getFirst().state());
        var rmApps=(com.fasterxml.jackson.databind.node.ArrayNode)rm.read(url,"apps?applicationTags=yp-"+id).at("/apps/app");
        rmApps.add(rmApps.get(0).deepCopy());
        jobs.reconcile(id);
        assertEquals("UNKNOWN",jobs.list().getFirst().state());
        assertEquals(1,jobs.list().getFirst().apps().size());
        response(id,2,"apple\t1");
        jobs.reconcile(id);
        assertEquals(2,jobs.list().getFirst().apps().size());
        assertEquals("SUCCEEDED",jobs.list().getFirst().state());
    }

    @Test void missingOrChangedClientDoesNotDispatch() {
        var token=prepare("wordcount");
        doThrow(new WorkError("SOURCE_CHANGED")).when(space).require();
        assertThrows(WorkError.class,()->jobs.confirm(token));
        assertThrows(WorkError.class,()->jobs.confirm("bogus"));
        assertTrue(jobs.list().isEmpty());
        verifyNoInteractions(client);
    }

    @Test void staleDataPageCannotWriteToAnotherClient() {
        var data=new Datasets(store,space);
        var file=new Datasets.Upload("words.txt","words",PilotClient.encode("blue".getBytes(UTF_8)));
        for (String stale : Arrays.asList(null,binding.checked().minusSeconds(1).toString())) {
            assertEquals("SOURCE_CHANGED",assertThrows(WorkError.class,
                ()->data.upload(file,stale)).getMessage());
            assertEquals("SOURCE_CHANGED",assertThrows(WorkError.class,
                ()->data.generate(new Samples.Spec("orders",1,42),stale)).getMessage());
            assertEquals("SOURCE_CHANGED",assertThrows(WorkError.class,
                ()->data.remove("id","id",stale)).getMessage());
        }
        verifyNoInteractions(client);
        when(client.execute(eq(target),anyString(),eq(55))).thenReturn("OK");
        var saved=data.upload(file,binding.checked().toString());
        assertEquals(saved,data.get(binding,saved.id()));
        assertTrue(data.remove(saved.id(),saved.id(),binding.checked().toString()).deleted());
    }

    @Test void rejectsUnsupportedTargetsAndQueues() {
        for(String root: List.of("/","/tmp","/user/../etc","/user/pilot;id","/user/pilot/.")){
            var t=new PilotClient.Target("ssh","client",22,"pilot","example",root,url);
            assertThrows(WorkError.class,t::validate);
        }
        assertThrows(WorkError.class,()->new PilotClient.Target("ssh","client",22,"root","lab","/user/test",url).validate());
        assertThrows(WorkError.class,()->new PilotClient.Target("ssh","client",22,"pilot","../test","/user/test",url).validate());
        assertThrows(WorkError.class,()->jobs.review(new Jobs.Draft("x","wordcount","id","default;echo")));
    }
}
