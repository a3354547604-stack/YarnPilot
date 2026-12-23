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
        store.save("binding","active",binding);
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
            records.addObject().put("id","application_1234_"+(Integer.toUnsignedLong(id.hashCode())*10+i)).put("user","pilot")
                .put("name","yp-"+id).put("applicationTags","yp-"+id).put("state","FINISHED").put("finalStatus","SUCCEEDED");
        }
        when(rm.read(url,"apps?applicationTags=yp-"+id)).thenReturn(tree);
        doReturn("DONE 123\n"+PilotClient.encode("log".getBytes(UTF_8))+"\n"+PilotClient.encode(result.getBytes(UTF_8)))
            .when(client).execute(eq(target),contains("read -r phase"),eq(18));
    }

    @Test void downgradeOnlyTheCurrentIdleClientAndRetainHistory() {
        store.save("binding","active",binding);
        var access=new ClientAccess(space,datasets,store);
        String version=binding.checked().toString();
        assertEquals("SOURCE_CHANGED",assertThrows(WorkError.class,()->access.disable("stale")).getMessage());
        String id=prepare("wordcount");
        jobs.confirm(id);
        assertEquals("RUN_ACTIVE",assertThrows(WorkError.class,()->access.disable(version)).getMessage());
        assertEquals(binding,space.client().orElseThrow());
        jobs.stop(id);
        assertFalse(access.disable(version).get("enabled"));
        assertTrue(space.client().isEmpty());
        assertEquals("CANCELLED",new Jobs(space,datasets,store).find(id).state());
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

    @Test void activeManualRunKeepsItsConnectionAndBindingUntilTerminal() throws Exception {
        var settings=mock(SettingsStore.class);
        var original=space.profile();
        when(settings.profile()).thenReturn(original);
        when(settings.save(any(Settings.Draft.class))).thenReturn(original);
        var controller=new SettingsController(settings,rm,store);
        var id=jobs.confirm(prepare("wordcount")).plan().id();
        var other=new Settings.Draft("other","http://other:8088");
        assertEquals("RUN_ACTIVE",assertThrows(WorkError.class,()->controller.save(other)).getMessage());
        assertEquals("RUN_ACTIVE",assertThrows(WorkError.class,controller::clear).getMessage());
        doReturn(binding).when(space).test(target);
        assertEquals("RUN_ACTIVE",assertThrows(WorkError.class,()->space.save(target,null,null,null)).getMessage());
        assertEquals(original,controller.current().connection());
        verify(settings,never()).clear();
        verify(settings,never()).save(any(Settings.Draft.class));
        controller.save(new Settings.Draft("renamed",url));
        jobs.stop(id);
        space.save(target,null,null,null);
        controller.clear();
        assertNull(controller.current().connection());
    }

    @Test void enablingRequiresTheReviewedClusterAndCurrentClientVersion() {
        doReturn(binding).when(space).test(target);
        var version=binding.checked().toString();
        for (var expected : List.of(
                new String[]{"other","1234",version},
                new String[]{"profile","9876",version},
                new String[]{"profile","1234",null},
                new String[]{"profile","1234","stale"})) {
            var error=assertThrows(WorkError.class,()->space.save(target,expected[0],expected[1],expected[2]));
            assertEquals("SOURCE_CHANGED",error.getMessage());
            assertEquals(binding,space.client().orElseThrow());
        }
        assertEquals(binding,space.save(target,"profile","1234",version));
        store.disableClient(binding.profile());
        assertEquals(binding,space.save(target,"profile","1234",null));
    }

    @Test void disablingDuringClientProbeCannotBeOverwrittenByLateSave() {
        doAnswer(call->{store.disableClient(binding.profile());return binding;}).when(space).test(target);
        assertEquals("SOURCE_CHANGED",assertThrows(WorkError.class,()->
            space.save(target,"profile","1234",binding.checked().toString())).getMessage());
        assertTrue(space.client().isEmpty());
    }

    @Test void bindingCannotBeReplacedBetweenReviewCheckAndEnqueue() {
        var id=prepare("wordcount");
        // The server already verified the client when another tab reconfigured it.
        doAnswer(call->{store.disableClient(binding.profile());return binding;}).when(space).require();
        assertEquals("SOURCE_CHANGED",assertThrows(WorkError.class,()->jobs.confirm(id)).getMessage());
        assertTrue(jobs.list().isEmpty());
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
        assertEquals("application_1234_"+(Integer.toUnsignedLong(id.hashCode())*10),pending.apps().getFirst().id());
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

    @Test void monitorOnlyLinksRecordedApplicationsInTheSameClusterAndProfile() throws Exception {
        String id = prepare("wordcount");
        jobs.confirm(id);
        when(client.execute(eq(target), anyString(), eq(60))).thenReturn("OK");
        jobs.reconcile(id);
        response(id, 1, "apple\t1");
        var app = (com.fasterxml.jackson.databind.node.ObjectNode)
            rm.read(url, "apps?applicationTags=yp-" + id).at("/apps/app/0");
        assertNull(jobs.monitorRun("profile", "1234", app));
        jobs.reconcile(id);
        assertEquals(new Snapshot.RunRef(id, "test"), jobs.monitorRun("profile", "1234", app));
        assertNull(jobs.monitorRun("other", "1234", app));
        assertNull(jobs.monitorRun("profile", "9999", app));
        assertNull(jobs.monitorRun("profile", "1234", app.deepCopy().put("user", "someone")));
        assertNull(jobs.monitorRun("profile", "1234", app.deepCopy().put("applicationTags", "")));
        assertNull(jobs.monitorRun("profile", "1234", app.deepCopy().put("id", "application_1234_9999")));
        assertNull(jobs.monitorRun("profile", "1234", app.deepCopy().put("name", "external")));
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
        when(client.transfer(eq(target),anyString(),eq(180),any(),isNull())).thenReturn("1234 88");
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

    Experiments experimentService;
    final String token="d".repeat(32);
    final String checked=binding.checked().toString();

    private Optimizations optimizer;
    private ExperimentReport reports;
    private final String searchId="5".repeat(32);
    private Optimizations.Draft draft(int max) {
        return new Optimizations.Draft(token,
            new Tuning.Rules(List.of(1,2),1,"BATCH",2,null,150,600,max,5),0,null);
    }
    private void reloadSearch(){
        jobs=new Jobs(space,datasets,store);
        optimizer=new Optimizations(store,space,jobs,datasets,experimentService,reports);
    }
    private void verifiedExperiment(){
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        experimentService=spy(experimentService);
        var view=mock(Experiments.View.class);
        when(view.state()).thenReturn("SUCCEEDED");
        when(view.comparable()).thenReturn(true);
        doReturn(view).when(experimentService).detail(token);
        reports=mock(ExperimentReport.class);
        var verified=mock(ExperimentReport.Report.class);
        when(verified.validation()).thenReturn(new ExperimentReport.Validation(true,6,6,List.of()));
        when(reports.report(token)).thenReturn(verified);
        reloadSearch();
    }

    @Test void reviewHasNoSideEffectsAndRejectsChangedInputsOrUnverifiedSource(){
        verifiedExperiment();
        assertThrows(WorkError.class,()->optimizer.save(searchId,"stale",draft(6)));
        var first=optimizer.save(searchId,checked,draft(6));
        assertEquals(first,optimizer.save(searchId,checked,draft(6)));
        assertThrows(WorkError.class,()->optimizer.save(searchId,checked,draft(5)));
        optimizer.tick();
        store.requireIdle();
        assertTrue(jobs.list().isEmpty());
        when(reports.report(token).validation()).thenReturn(new ExperimentReport.Validation(false,3,6,List.of("FAILED")));
        assertThrows(WorkError.class,()->optimizer.save(Datasets.id(),checked,draft(6)));
        when(datasets.operation(eq(binding),eq("validate"),any(),anyString(),isNull())).thenReturn("CHANGED");
        assertEquals("INPUT_CHANGED",assertThrows(WorkError.class,()->optimizer.start(searchId)).getMessage());
        assertNull(optimizer.detail(searchId).search().started());
    }

    @Test void searchFreezesOtherSubmissionsRecoversAndStopsWithoutDuplicates(){
        verifiedExperiment();
        var single=prepare("wordcount");
        optimizer.save(searchId,checked,draft(6));
        var other=Datasets.id();
        optimizer.save(other,checked,draft(6));
        var started=optimizer.start(searchId);
        assertEquals(started,optimizer.start(searchId));
        assertThrows(WorkError.class,store::requireIdle);
        assertThrows(WorkError.class,()->jobs.confirm(single));
        assertThrows(WorkError.class,()->optimizer.start(other));
        optimizer.tick();
        var inFlight=optimizer.detail(searchId);
        assertEquals(1,jobs.list().size());
        reloadSearch();
        optimizer.tick();
        assertEquals(inFlight,optimizer.detail(searchId));
        assertEquals(1,jobs.list().size());
        assertEquals("CANCELLED",optimizer.stop(searchId).search().state());
        assertEquals("CANCELLED",optimizer.start(searchId).search().state());
        store.requireIdle();
        reloadSearch();
        optimizer.tick();
        assertEquals(1,jobs.list().size());
        assertThrows(WorkError.class,()->optimizer.change(searchId,new Optimizations.Change(0,null)));
        assertEquals("REVIEW_EXPIRED",assertThrows(WorkError.class,()->jobs.confirm(single)).getMessage());
        assertEquals("QUEUED",jobs.confirm(prepare("wordcount")).state());
        assertThrows(WorkError.class,()->optimizer.start(other));
    }

    @Test void searchDoesNotRefillRoundBudgetOnRestart(){
        verifiedExperiment();
        optimizer.save(searchId,checked,draft(1));
        optimizer.start(searchId);
        optimizer.tick();
        jobs.stop(jobs.list().getFirst().plan().id());
        optimizer.tick();
        reloadSearch();
        optimizer.tick();
        var result=optimizer.detail(searchId);
        assertEquals("BUDGET_EXHAUSTED",result.search().state());
        assertEquals("CANCELLED",result.candidates().getFirst().issue());
        assertEquals(1,jobs.list().size());
        assertNull(result.verdict());
        store.requireIdle();
    }

    @Test void queuedJobDoesNotLaunchBeforeStopRecovery(){
        verifiedExperiment();
        optimizer.save(searchId,checked,draft(6));
        optimizer.start(searchId);
        optimizer.tick();
        String run=jobs.list().getFirst().plan().id();
        var interrupted=optimizer.detail(searchId).search().change("STOPPING","CANCELLED",null);
        store.save("optimization",searchId,interrupted);
        reloadSearch();
        jobs.reconcile(run);
        assertEquals("CANCELLED",jobs.find(run).state());
        verify(client,never()).execute(eq(target),anyString(),eq(60));
        optimizer.tick();
        assertEquals("CANCELLED",optimizer.detail(searchId).search().state());
        assertFalse(experimentService.history().getFirst().optimizing());
    }

    @Test void interruptedExperimentStopBlocksItsQueuedSlotBeforeSchedulerRecovers(){
        var manual=jobs.confirm(prepare("wordcount")).plan().id();
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        experimentService.tick();
        var run=experimentService.detail(token).rounds().getFirst().tasks().getFirst().runId();
        var batch=store.get("experiment",token,Experiments.Batch.class).orElseThrow();
        store.save("experiment",token,batch.change("STOPPING","",false));
        jobs=new Jobs(space,datasets,store);
        jobs.reconcile(run);
        assertEquals("CANCELLED",jobs.find(run).state());
        verify(client,never()).execute(eq(target),anyString(),eq(60));
        jobs.reconcile(manual);
        assertEquals("SUBMITTING",jobs.find(manual).state());
        verify(client).execute(eq(target),contains("run="+manual),eq(60));
    }

    @Test void emptyRecoveredTrialRequiresFreshLoad(){
        verifiedExperiment();
        Instant t0=Instant.now().minusSeconds(80);
        var ids=List.of(Datasets.id(),Datasets.id(),Datasets.id());
        var trial=new Tuning.Trial("SEARCH",1,ids,new ExperimentLoad(t0,0L,0L,0L,0L,2L,""),t0,null,null,null,"");
        store.save("optimization",searchId,new Optimizations.Search(searchId,draft(6),t0,t0,null,"RUNNING","",List.of(trial)));
        var load=json.createObjectNode();
        load.putObject("clusterMetrics").put("appsRunning",0).put("appsPending",0)
            .put("allocatedMB",0).put("allocatedVirtualCores",0).put("activeNodes",0);
        when(rm.read(url,"metrics")).thenReturn(load);
        reloadSearch();
        optimizer.tick();
        assertEquals(0,jobs.list().size(),"No nodes now");
        assertEquals("INCOMPLETE",optimizer.detail(searchId).search().state());
    }
    private List<String> verifiedRuns(int round, Instant at) {
        var plan=experimentService.owned(token);
        var ids=List.of(Datasets.id(),Datasets.id(),Datasets.id());
        for(int k=0;k<ids.size();k++){
            var slot=plan.slots().get(k);
            var template=plan.spec().tasks().get(k).template();
            var draft=new Jobs.Draft("test",template,slot.data().id(),plan.spec().queue());
            var review=new Jobs.Review(ids.get(k),draft,slot.data(),binding,"out",slot.expected(),null);
            var apps=new ArrayList<Jobs.App>();
            for(int n=0;n<("daily".equals(template)?2:1);n++)
                apps.add(new Jobs.App("application_1234_"+round+k+n,"FINISHED","SUCCEEDED",0,0,100));
            store.save("run",ids.get(k),new Jobs.Run(review,"SUCCEEDED",false,at,
                at.plusMillis(50),apps,"","",slot.expected().lines()));
        }
        return ids;
    }

    @Test void completedTrialsSurviveRestartPastTimeout(){
        verifiedExperiment();
        var trials=new ArrayList<Tuning.Trial>();
        var rules=draft(6).rules();
        var begin=Instant.now().minusSeconds(660);
        for(int i=0;i<6;i++){
            var step=Tuning.next(rules,trials);
            var start=begin.plusSeconds(10*i);
            var load=new ExperimentLoad(start,0L,0L,0L,0L,2L,"");
            trials.add(new Tuning.Trial(step.phase(),step.limit(),verifiedRuns(i,start),load,start,start.plusSeconds(2),
                step.limit()==1?100L:50L,50L,""));
        }
        store.save("optimization",searchId,new Optimizations.Search(searchId,draft(6),begin,begin,null,"RUNNING","",trials));
        reloadSearch();
        optimizer.tick();
        assertEquals("FINISHED",optimizer.detail(searchId).search().state());
        assertEquals(2,optimizer.detail(searchId).verdict().winner());
    }
    @Test void failedRoundCannotLaunchRestoredQueuedSibling(){
        verifiedExperiment();
        Instant start=Instant.now().minusSeconds(40);
        var ids=List.of(Datasets.id(),Datasets.id(),Datasets.id());
        var plan=experimentService.owned(token); var slot=plan.slots().get(0);
        var trial=new Tuning.Trial("SEARCH",2,ids,new ExperimentLoad(start,0L,0L,0L,0L,2L,""),start,null,null,null,"OUTPUT_MISMATCH");
        store.save("optimization",searchId,new Optimizations.Search(searchId,draft(6),start,start,null,"RUNNING","",List.of(trial)));
        var runId=ids.getFirst();var choice=plan.spec().tasks().getFirst();
        var draft=new Jobs.Draft("word",choice.template(),slot.data().id(),plan.spec().queue());
        jobs.enqueue(new Jobs.Review(runId,draft,slot.data(),plan.binding(),
            plan.binding().target().root()+"/runs/"+runId+"/output",slot.expected(),null));
        reloadSearch();
        jobs.reconcile(runId);
        assertEquals("CANCELLED",jobs.find(runId).state());
    }

    @Test void replayUsesTerminalReceiptsEvenWhenRecoveryIsPastDeadline(){
        verifiedExperiment();
        var start=Instant.now().minusSeconds(700);
        var ids=List.of(Datasets.id(),Datasets.id(),Datasets.id());
        var plan=experimentService.owned(token);
        var trial=new Tuning.Trial("REPLAY",1,ids,new ExperimentLoad(start,0L,0L,0L,0L,2L,""),
            start,null,null,null,"");
        var replay=new Optimizations.Draft(token,draft(6).rules(),1,1);
        store.save("optimization",searchId,new Optimizations.Search(searchId,replay,start,start,null,"RUNNING","",List.of(trial)));
        for(int i=0;i<ids.size();i++){
            var slot=plan.slots().get(i);
            var choice=plan.spec().tasks().get(i);
            var draft=new Jobs.Draft("test",choice.template(),slot.data().id(),plan.spec().queue());
            var review=new Jobs.Review(ids.get(i),draft,slot.data(),binding,"out",slot.expected(),null);
            var apps=new ArrayList<Jobs.App>();
            for(int j=0;j<("daily".equals(choice.template())?2:1);j++)
                apps.add(new Jobs.App("application_1234_00"+i+j,"FINISHED","SUCCEEDED",0,0,100));
            store.save("run",ids.get(i),new Jobs.Run(review,"SUCCEEDED",false,start.plusSeconds(2*i),
                start.plusSeconds(2*i+1),apps,"","",slot.expected().lines()));
        }
        reloadSearch();
        optimizer.tick();
        var search=optimizer.detail(searchId).search();
        assertEquals("FINISHED",search.state());
        assertEquals(5000L,search.trials().getFirst().elapsedMs());
        assertEquals(3,jobs.list().size());
        store.requireIdle();
    }

    @Test void missingExecutableIsDefinitivelyNotSubmitted() throws Exception {
        String id=prepare("wordcount");
        Jobs.Review source=jobs.confirm(id).plan();
        var local=new PilotClient.Target("local","",0,"","",target.root(),target.manager());
        var b=new WorkSpace.Binding(local,"profile",url,"1234","hdfs://nn:9000","pilot", Instant.now(),Map.of("hive","yes"),true);
        var plan=new Jobs.Review(id,source.draft(),source.data(),b,source.output(),source.expected(),null);
        store.save("run",id,new Jobs.Run(plan,"QUEUED",false,Instant.now(),null,List.of(),"","",List.of()));
        java.nio.file.Files.writeString(dir.resolve("local-client.json"),"[\"yp-local-client-that-does-not-exist\"]");
        var settings=mock(SettingsController.class);
        when(settings.current()).thenReturn(new Settings.ConnectionState(new Settings.Profile("profile","test",url),null));
        var ws=spy(new WorkSpace(store,new PilotClient(dir,json),settings,rm));
        doNothing().when(ws).verify(any());
        jobs=new Jobs(ws,datasets,store);
        jobs.reconcile(id);
        assertEquals("CLIENT_START_FAILED",jobs.find(id).issue());
        assertEquals("FAILED",jobs.find(id).state(),jobs.find(id).issue());
    }

    private List<String> brokenInputs(String trigger){
        verifiedExperiment();
        var plan=experimentService.owned(token);
        var now=Instant.now();
        var start=now.minusSeconds(trigger.equals("TOTAL_TIMEOUT")?700:trigger.equals("ROUND_TIMEOUT")?180:10);
        var ids=List.of(Datasets.id(),Datasets.id(),Datasets.id());
        var trial=new Tuning.Trial("SEARCH",2,ids,new ExperimentLoad(start,0L,0L,0L,0L,2L,""),start,
                trigger.equals("HISTORY")?now:null,null,null,trigger.equals("HISTORY")?"ROUND_TIMEOUT":"");
        store.save("optimization",searchId,new Optimizations.Search(searchId,draft(6),start,start,
            trigger.equals("HISTORY")?now:null,trigger.equals("HISTORY")?"FINISHED":"RUNNING","",List.of(trial)));
        var slot=plan.slots().getFirst();
        var ref=new Jobs.Review(ids.getFirst(),new Jobs.Draft("test",plan.spec().tasks().getFirst().template(),
            slot.data().id(),"default"),slot.data(),binding,"out",slot.expected(),null,"optimization-"+searchId);
        store.save("run",ref.id(),new Jobs.Run(ref,"FAILED",false,start,now,List.of(),"",
            trigger.equals("CANCELLED")?"INPUT_MISSING":"INPUT_CHANGED",List.of()));
        reloadSearch();
        return ids;
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"ROUND_TIMEOUT","TOTAL_TIMEOUT","CANCELLED","HISTORY"})
    void invalidInputDominatesConcurrentStopsAndReplay(String trigger){
        var ids=brokenInputs(trigger);
        if(trigger.equals("CANCELLED"))optimizer.stop(searchId);
        optimizer.tick();
        reloadSearch();
        optimizer.tick();
        var result=optimizer.detail(searchId);
        assertEquals("FAILED",result.search().state());
        assertEquals("INPUT_CHANGED",result.search().issue());
        assertEquals(1,result.search().trials().size());
        assertNull(jobs.find(ids.get(1)));
        assertTrue(result.candidates().isEmpty());
        assertNull(result.verdict());
        assertThrows(WorkError.class,()->optimizer.change(searchId,new Optimizations.Change(0,null)));
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"YP_INPUT_UNVERIFIED,INPUT_CHANGED","YP_AUDIT_UNAVAILABLE,INPUT_UNVERIFIED"})
    void stoppedClientCannotHideAuditFailure(String marker,String expected) throws Exception {
        var id=prepare("wordcount");
        jobs.confirm(id);
        var r=jobs.find(id);
        store.save("run",id,r.update("STOPPING",List.of(),"","",List.of()).stop());
        jobs=new Jobs(space,datasets,store);
        response(id,0,"");
        doReturn("STOPPED 123\n"+PilotClient.encode((marker+"\n").getBytes(UTF_8)))
            .when(client).execute(eq(target),contains("read -r phase"),eq(18));
        jobs.reconcile(id);
        assertEquals("FAILED",jobs.find(id).state());
        assertEquals(expected,jobs.find(id).issue());
    }

    @Test void expiredSearchNeverEnqueuesAfterRestart(){
        verifiedExperiment();
        store.save("optimization",searchId,new Optimizations.Search(searchId,draft(6),Instant.EPOCH,
            Instant.EPOCH,null,"RUNNING","",List.of()));
        reloadSearch();
        optimizer.tick();
        assertEquals("TOTAL_TIMEOUT",optimizer.detail(searchId).search().state());
        assertTrue(jobs.list().isEmpty());
    }

    @Test void interruptedRoundOverTimeoutStopsItsPendingSlots(){
        verifiedExperiment();
        var row=new Tuning.Trial("SEARCH",1,List.of(Datasets.id(),Datasets.id(),Datasets.id()),
            new ExperimentLoad(Instant.EPOCH,0L,0L,0L,0L,2L,""),Instant.now().minusSeconds(180),null,null,null,"");
        store.save("optimization",searchId,new Optimizations.Search(searchId,draft(1),Instant.now().minusSeconds(190),
            Instant.now().minusSeconds(180),null,"RUNNING","",List.of(row)));
        reloadSearch();
        optimizer.tick();
        assertEquals("ROUND_TIMEOUT",optimizer.detail(searchId).search().trials().getFirst().issue());
        optimizer.tick();
        assertEquals("BUDGET_EXHAUSTED",optimizer.detail(searchId).search().state());
        assertTrue(jobs.list().isEmpty());
    }

    @Test void confirmAdoptRestoreAndReplayAreSeparateSteps(){
        verifiedExperiment();
        var trials=new ArrayList<Tuning.Trial>();
        var rules=draft(6).rules();
        var load=new ExperimentLoad(Instant.EPOCH,0L,0L,0L,0L,2L,"");
        for(int i=0;i<6;i++){
            var step=Tuning.next(rules,trials);
            trials.add(new Tuning.Trial(step.phase(),step.limit(),verifiedRuns(i,Instant.EPOCH),load,Instant.EPOCH,Instant.now(),
                step.limit()==1?100L:50L,50L,""));
        }
        store.save("optimization",searchId,new Optimizations.Search(searchId,draft(6),Instant.EPOCH,
            Instant.EPOCH,Instant.now(),"FINISHED","",trials));
        reloadSearch();
        var adopt=new Optimizations.Change(0,null);
        var policy=optimizer.change(searchId,adopt);
        assertEquals(2,policy.version(2).limit());
        assertThrows(WorkError.class,()->optimizer.change(searchId,adopt));
        var review=Datasets.id();
        optimizer.save(review,checked,new Optimizations.Draft(token,rules,2,2));
        assertEquals(1,optimizer.change(searchId,new Optimizations.Change(2,1)).version(3).limit());
        assertThrows(WorkError.class,()->optimizer.start(review));
        reloadSearch();
        assertEquals(3,optimizer.list(token).versions().size());
        var replay=Datasets.id();
        optimizer.save(replay,checked,new Optimizations.Draft(token,rules,3,2));
        optimizer.tick();
        assertEquals(18,jobs.list().size());
        optimizer.start(replay);
        optimizer.tick();
        assertEquals(20,jobs.list().size());
        optimizer.stop(replay);
        assertNull(optimizer.detail(replay).verdict());
    }

    Experiments.Spec prepareExperiment() {
        doReturn(Optional.of(binding)).when(space).client();
        when(rm.timed(any())).thenAnswer(call->((java.util.concurrent.Callable<?>)call.getArgument(0)).call());
        when(rm.id(url)).thenReturn(binding.cluster());
        var load=json.createObjectNode();
        load.putObject("clusterMetrics").put("appsRunning",0).put("appsPending",0)
            .put("allocatedMB",0).put("allocatedVirtualCores",0).put("activeNodes",2);
        when(rm.read(url,"metrics")).thenReturn(load);
        var tasks=new ArrayList<Experiments.Choice>();
        for(var template: List.of("wordcount","keywords","daily")) {
            var id=Datasets.id();
            var data=new Datasets.Data(id,binding.scope(),template+".txt",Samples.FORMATS.get(template),1,
                "a".repeat(64),9,1,null,"upload",Map.of(template,
                  new Samples.Expected(0,1,0,List.of("apple\t1"))),Instant.now(),false);
            when(datasets.get(binding,id)).thenReturn(data);
            when(datasets.operation(eq(binding),eq("validate"),eq(data),anyString(),isNull())).thenReturn("OK");
            tasks.add(new Experiments.Choice(template,id));
        }
        when(client.execute(eq(target),anyString(),eq(60))).thenReturn("OK");
        // Exercise dispatch independently of the scheduled sampler (covered by EnvironmentGuardTest).
        var guard=mock(EnvironmentGuard.class);
        var book=mock(EnvironmentGuard.Book.class);
        var sealed=mock(EnvironmentGuard.Stage.class);
        when(sealed.sealed()).thenReturn(Instant.EPOCH);
        when(book.last()).thenReturn(sealed);
        when(book.rounds()).thenReturn(Collections.nCopies(10,sealed));
        when(book.problem()).thenReturn("");
        when(book.trusted(anyList())).thenAnswer(call->"MATCHED".equals(ExperimentLoad.compare(call.getArgument(0))));
        when(guard.book(anyString())).thenReturn(book);
        when(guard.canContinue(anyString(),anyInt())).thenReturn(true);
        when(guard.poll(anyString(),any())).thenAnswer(call->{
            var x=ExperimentLoad.capture(rm,binding);
            return new EnvironmentGuard.Sample(x,null,null,null,null,null,null,null,null,x.reason());
        });
        when(guard.admit(anyString(),anyInt(),any())).thenAnswer(call->((EnvironmentGuard.Sample)call.getArgument(2)).load());
        doReturn(guard).when(space).environment(anyString());
        experimentService=new Experiments(jobs,space,datasets,store);
        return new Experiments.Spec("course","default",List.copyOf(tasks),"daily",2);
    }

    void finishTask(int round, int index, String row) throws Exception {
        var task=experimentService.detail(token).rounds().get(round).tasks().get(index);
        String id=task.runId();
        assertNotNull(id);
        jobs.reconcile(id);
        response(id,task.template().equals("daily")?2:1,row);
        jobs.reconcile(id);
        experimentService.tick();
    }

    @Test void runOriginsComeFromScheduledIdsAndKeepTheLegacyShape() {
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        experimentService.tick();
        var history=new RunHistory(jobs,experimentService,mock(Optimizations.class));
        var entry=history.list().getFirst();
        assertEquals(new RunHistory.Origin("EXPERIMENT",token,spec.name(),null,1,1),entry.origin());
        var response=json.valueToTree(entry);
        assertEquals(entry.run().plan().id(),response.at("/plan/id").asText());
        assertEquals(token,response.at("/origin/experiment").asText());
        assertFalse(json.valueToTree(jobs.list().getFirst()).has("origin"));
        assertTrue(experimentService.plansFor("another-profile").isEmpty());
    }

    @Test void searchOriginSurvivesRestartAndManualRunsHaveNoParent() {
        verifiedExperiment();
        optimizer.save(searchId,checked,draft(6));
        optimizer.start(searchId);
        optimizer.tick();
        reloadSearch();
        var history=new RunHistory(jobs,experimentService,optimizer);
        var parent=history.list().getFirst().origin();
        assertEquals("OPTIMIZATION",parent.kind());
        assertEquals(searchId,parent.optimization());
        assertEquals(1,parent.round());
        assertTrue(optimizer.searchesFor(Set.of("other")).isEmpty());
        optimizer.stop(searchId);
        var manual=jobs.confirm(prepare("wordcount"));
        assertNull(history.list().stream().filter(x->x.run().equals(manual)).findFirst().orElseThrow().origin());
    }

    @Test void plansAreImmutableAndStartingTwiceKeepsOneBatch() {
        var spec=prepareExperiment();
        var first=experimentService.save(token,checked,spec);
        assertEquals(first,experimentService.save(token,checked,spec));
        assertTrue(jobs.list().isEmpty());
        var changed=new Experiments.Spec("changed","default",spec.tasks(),"daily",2);
        assertThrows(WorkError.class,()->experimentService.save(token,checked,changed));
        var next=Datasets.id();
        experimentService.save(next,checked,changed);
        experimentService.start(token);
        assertThrows(WorkError.class,()->experimentService.start(next));
        assertThrows(WorkError.class,store::requireIdle);
        assertEquals(3,store.list("reference",String.class).size());
        experimentService.tick();
        experimentService.start(token);
        experimentService.tick();
        assertEquals(1,jobs.list().size());
        assertEquals("CANCELLED",experimentService.stop(token).state());
        assertEquals("CANCELLED",experimentService.stop(token).state());
        assertEquals("CANCELLED",jobs.list().getFirst().state());
        assertNull(experimentService.detail(token).speedup());
        assertDoesNotThrow(store::requireIdle);
        verifyNoInteractions(client);
    }

    @Test void serialThenBoundedParallelRecoversFromPersistedSlots() throws Exception {
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        experimentService.tick();
        finishTask(0,0,"apple\t1");
        jobs=new Jobs(space,datasets,store);
        experimentService=new Experiments(jobs,space,datasets,store);
        experimentService.tick();
        assertEquals(2,jobs.list().size());
        finishTask(0,1,"apple\t1");
        assertEquals(3,jobs.list().size());
        finishTask(0,2,"apple\t1");
        assertEquals(5,jobs.list().size());
        finishTask(1,1,"apple\t1");
        assertEquals(6,jobs.list().size());
        finishTask(1,0,"apple\t1");
        finishTask(1,2,"apple\t1");
        var result=experimentService.detail(token);
        assertEquals("SUCCEEDED",result.state());
        var a=result.rounds().getFirst();
        var b=result.rounds().getLast();
        assertEquals(2,b.tasks().getLast().apps().size());
        assertEquals(a.elapsedMs(),a.criticalMs());
        assertEquals((double)a.elapsedMs()/b.elapsedMs(),result.speedup());
        assertEquals(1.0-(double)b.elapsedMs()/a.elapsedMs(),result.reduction());
        assertEquals(6,jobs.list().stream().map(r->r.plan().output()).distinct().count());
        for(int i=1;i<3;i++) assertTrue(a.tasks().get(i).submitted()>=a.tasks().get(i-1).ended());
        assertEquals(result,experimentService.start(token));
        verify(client,times(6)).execute(eq(target),anyString(),eq(60));
    }

    @Test void failedSerialStopsNewSlotsAndIncompleteHasNoSpeedup() throws Exception {
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        experimentService.tick();
        finishTask(0,0,"apple\t2");
        experimentService.tick();
        var result=experimentService.detail(token);
        assertEquals("INCOMPLETE",result.state());
        assertNull(result.speedup());
        assertEquals("OUTPUT_MISMATCH",result.issue());
        assertEquals(1,jobs.list().size());
        assertDoesNotThrow(store::requireIdle);
    }

    @Test void failedParallelJobWaitsForSiblingAndSkipsRemainingSlots() throws Exception {
        experimentServicePlanWithDailyFirst();
        for(int i=0;i<3;i++) finishTask(0,i,"apple\t1");
        var a=experimentService.detail(token).rounds().getFirst();
        assertEquals(a.tasks().getFirst().ended()-a.start(),a.criticalMs());
        finishTask(1,0,"apple\t2");
        var waiting=experimentService.detail(token);
        assertEquals("DRAINING",waiting.state());
        assertNull(waiting.rounds().getLast().criticalMs());
        assertThrows(WorkError.class,store::requireIdle);
        finishTask(1,1,"apple\t1");
        var result=experimentService.detail(token);
        assertEquals("INCOMPLETE",result.state());
        assertNull(result.speedup());
        assertNull(result.rounds().getLast().tasks().getLast().runId());
        assertEquals(5,jobs.list().size());
        assertDoesNotThrow(store::requireIdle);
    }

    private void experimentServicePlanWithDailyFirst() {
        var spec=prepareExperiment();
        var reordered=new Experiments.Spec(spec.name(),spec.queue(),spec.tasks().reversed(),"daily",2);
        experimentService.save(token,checked,reordered);
        experimentService.start(token);
        experimentService.tick();
    }

    @Test void stoppingAnInFlightJobWaitsForTheClient() throws Exception {
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        experimentService.tick();
        String id=jobs.list().getFirst().plan().id();
        jobs.reconcile(id);
        assertEquals("STOPPING",experimentService.stop(token).state());
        assertTrue(jobs.find(id).stopping());
        jobs=new Jobs(space,datasets,store);
        experimentService=new Experiments(jobs,space,datasets,store);
        response(id,0,"");
        doReturn("STOPPED 0").when(client).execute(eq(target),contains("cancel=yes"),eq(18));
        jobs.reconcile(id);
        experimentService.tick();
        assertEquals("CANCELLED",experimentService.detail(token).state());
        assertEquals(1,jobs.list().size());
        verify(client,times(1)).execute(eq(target),anyString(),eq(60));
    }

    private void repeated(int budget) {
        var base=prepareExperiment();
        var spec=new Experiments.Spec("test","default",base.tasks(),"daily",2,2,budget,30);
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        experimentService.tick();
    }

    @Test void twoPairsPersistAcrossRestartWithOneSamplePerRound() throws Exception {
        repeated(12);
        for(int round=0;round<4;round++) {
            if (round==1) {
                when(rm.read(url,"metrics")).thenReturn(json.readTree("""
                    {"clusterMetrics":{"appsRunning":1,"appsPending":0,"allocatedMB":128,
                        "allocatedVirtualCores":1,"activeNodes":2}}
                    """));
            }
            for(int i=0;i<3;i++) finishTask(round,i,"apple\t1");
            jobs=new Jobs(space,datasets,store);
            experimentService=new Experiments(jobs,space,datasets,store);
            experimentService.tick();
        }
        var result=experimentService.detail(token);
        assertEquals("SUCCEEDED",result.state());
        assertEquals(12,result.used());
        assertEquals(12,jobs.list().stream().map(r->r.plan().output()).distinct().count());
        assertEquals(4,result.rounds().size());
        assertTrue(result.rounds().stream().allMatch(r->Boolean.TRUE.equals(r.onTime())));
        assertEquals("VARIED",result.loadComparison());
        assertEquals(0L,result.rounds().get(0).load().running());
        assertEquals(1L,result.rounds().get(2).load().running());
        assertNull(result.serialMedian());
        assertNull(result.speedup());
        verify(rm,times(4)).read(url,"metrics");
    }

    @Test void budgetDoesNotRefillAtRestartOrStartPartialParallelSiblings() throws Exception {
        repeated(4);
        for(int i=0;i<3;i++) finishTask(0,i,"apple\t1");
        assertEquals(4,jobs.list().size());
        jobs=new Jobs(space,datasets,store);
        experimentService=new Experiments(jobs,space,datasets,store);
        experimentService.start(token);
        experimentService.tick();
        assertThrows(WorkError.class,store::requireIdle);
        assertEquals(4,jobs.list().size());
        finishTask(1,0,"apple\t1");
        var result=experimentService.detail(token);
        assertEquals("BUDGET_EXHAUSTED",result.state());
        assertEquals(4,result.used());
        assertNull(result.speedup());
        assertNull(result.serialMedian());
        assertNull(result.rounds().get(1).tasks().get(1).runId());
        assertNull(result.rounds().get(2).load());
        assertDoesNotThrow(store::requireIdle);
        verify(rm,times(2)).read(url,"metrics");
    }

    @Test void inputRangesAndMediansAreExplicit() {
        var base=prepareExperiment();
        for(int[] bad:new int[][]{{0,1,30},{6,1,30},{1,0,30},{2,13,30},{1,1,0},{1,1,86401}}) {
            var spec=new Experiments.Spec("test","default",base.tasks(),"daily",2,bad[0],bad[1],bad[2]);
            assertThrows(WorkError.class,()->experimentService.save(token,checked,spec));
        }
        assertEquals(11.0,Experiments.median(List.of(11L,100L,9L)));
        assertEquals(11.5,Experiments.median(List.of(10L,13L)));
        assertNull(Experiments.median(Arrays.asList(null,13L)));
        assertEquals(1,base.repeats());
        assertEquals(6,base.budget());
    }

    @Test void loadFailurePreservesTheCauseAndMissingFieldsDoNotBecomeZero() throws Exception {
        var spec=prepareExperiment();
        when(rm.read(url,"metrics")).thenThrow(new ResourceManager.Failure(ResourceManager.Status.DENIED,403));
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        experimentService.tick();
        var sample=ExperimentLoad.capture(rm,binding);
        assertEquals("DENIED",sample.reason());
        assertNull(sample.running());
        assertEquals(0,jobs.list().size());
        var partial=ExperimentLoad.parse(json.readTree("{\"appsRunning\":0,\"appsPending\":-1}"),Instant.now());
        assertEquals("PARTIAL",partial.reason());
        assertEquals(0L,partial.running());
        assertNull(partial.pending());
        assertEquals("UNKNOWN",ExperimentLoad.compare(List.of(sample,partial)));
    }

    @Test void stoppingDuringObservationDoesNotHandOffAnyJob() throws Exception {
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        experimentService.start(token);
        var entered=new java.util.concurrent.CountDownLatch(1);
        var resume=new java.util.concurrent.CountDownLatch(1);
        when(rm.read(url,"metrics")).thenAnswer(call->{
            entered.countDown();
            resume.await(5,java.util.concurrent.TimeUnit.SECONDS);
            return json.createObjectNode();
        });
        var thread=Thread.startVirtualThread(experimentService::tick);
        try {
            assertTrue(entered.await(3,java.util.concurrent.TimeUnit.SECONDS));
            assertEquals("CANCELLED",experimentService.stop(token).state());
        } finally {
            resume.countDown();
            thread.join();
        }
        assertEquals(0,jobs.list().size());
    }

    @Test void resourceHistoryPreservesIdsMissingReasonsAndPerRoundScope() throws Exception {
        var spec=prepareExperiment();
        experimentService.save(token,checked,spec);
        var sampler=new ResourceHistory(experimentService,store,rm);
        assertNull(experimentService.sampling());
        assertEquals("NOT_STARTED",sampler.history(token,0).reason());
        assertThrows(WorkError.class,()->sampler.history(token,2));
        assertThrows(WorkError.class,()->sampler.history("absent",0));
        experimentService.start(token);
        experimentService.tick();
        var active=experimentService.sampling();
        var id=active.runs().getFirst();
        when(rm.read(url,"scheduler")).thenThrow(new ResourceManager.Failure(ResourceManager.Status.DENIED,403));
        when(rm.read(url,"apps?applicationTags=yp-"+id)).thenReturn(json.readTree("{\"apps\":{}}"));
        sampler.sample();
        var live=sampler.history(token,0);
        assertEquals("live",live.source());
        var first=live.points().getFirst();
        assertEquals(0L,first.cluster().memoryMB());
        assertNull(first.queue().memoryMB());
        assertEquals("DENIED",first.queue().reason());
        assertEquals("NO_MATCH",first.runs().getFirst().reason());
        for(int i=0;i<3;i++) finishTask(0,i,"apple\t1");
        jobs=new Jobs(space,datasets,store);
        experimentService=new Experiments(jobs,space,datasets,store);
        var restored=new ResourceHistory(experimentService,new WorkStore(dir,json),rm);
        assertEquals(List.of(first),restored.history(token,0).points());
        assertEquals("history",restored.history(token,0).source());
        assertEquals(1,experimentService.sampling().round());
        when(rm.id(url)).thenReturn("other");
        restored.sample();
        var second=restored.history(token,1).points().getFirst();
        assertEquals("SOURCE_CHANGED",second.reason());
        assertTrue(second.runs().isEmpty());
        assertNull(second.cluster().memoryMB());
        assertEquals(List.of(first),restored.history(token,0).points());
        experimentService.stop(token);
        assertNull(experimentService.sampling());
    }

    @Test void queueHistoryRequiresUniqueMatchAndPreservesPartialReadings() throws Exception {
        var q=json.readTree("""
            {"queueName":"root","queues":{"queue":[
              {"queueName":"a","queues":{"queue":[{"queueName":"jobs","resourcesUsed":{"memory":0,"vCores":-1}}]}},
              {"queueName":"b","queues":{"queue":[{"queueName":"jobs","resourcesUsed":{"memory":128,"vCores":2},
                "numActiveApplications":1,"numPendingApplications":0}]}}]}}
            """);
        assertEquals("QUEUE_AMBIGUOUS",ResourceHistory.queue(q,"jobs").reason());
        assertEquals("QUEUE_MISSING",ResourceHistory.queue(q,"other").reason());
        var a=ResourceHistory.queue(q,"root.a.jobs");
        assertEquals(0L,a.memoryMB());
        assertNull(a.vcores());
        assertEquals("PARTIAL",a.reason());
        var b=ResourceHistory.queue(q,"root.b.jobs");
        assertEquals(128L,b.memoryMB());
        assertEquals(2L,b.vcores());
        assertEquals("",b.reason());
    }

    @Test void perApplicationHistoryRejectsForeignAppsAndDoesNotZeroMissingMetrics() throws Exception {
        var data=json.createObjectNode();
        var array=data.putObject("apps").putArray("app");
        var name="yp-"+token;
        for(int i=0;i<5;i++) {
            array.addObject().put("id","application_1234_000"+i).put("state",i==0?"FINISHED":"RUNNING")
                .put("name",i==2?"bad":name).put("user",i==3?"other":"pilot")
                .put("applicationTags",i==4?name+"x":name).put("allocatedMB",i==0?-1:512)
                .put("startedTime",123).put("finishedTime",i==0?234:0)
                .put("allocatedVCores",1).put("runningContainers",1);
        }
        var rows=ResourceHistory.applications(data,token,binding).apps();
        assertEquals(2,rows.size());
        assertEquals("TERMINAL",rows.getFirst().reason());
        assertNull(rows.getFirst().memoryMB());
        assertEquals(234L,rows.getFirst().finished());
        assertEquals(512L,rows.getLast().memoryMB());
        assertNull(rows.getLast().finished());
        assertEquals(123L,rows.getLast().started());
        var entry=(com.fasterxml.jackson.databind.node.ObjectNode)array.get(1);
        entry.put("state","ACCEPTED").put("diagnostics","Queue's AM resource limit exceeded. private-text");
        var app=ResourceHistory.applications(data,token,binding).apps().getLast();
        assertTrue(app.amBlocked());
        assertFalse(json.writeValueAsString(app).contains("private-text"));
        entry.put("diagnostics","awaiting scheduling");
        assertFalse(ResourceHistory.applications(data,token,binding).apps().getLast().amBlocked());
    }

    @Test void experimentRejectsInvalidLimitsAndStaleBindings() {
        var spec=prepareExperiment();
        assertThrows(WorkError.class,()->experimentService.save(token,checked,
            new Experiments.Spec("bad","default",spec.tasks(),"daily",4)));
        assertThrows(WorkError.class,()->experimentService.save(token,checked,
            new Experiments.Spec("bad","default",spec.tasks(),"missing",2)));
        assertThrows(WorkError.class,()->experimentService.save(token,"stale",spec));
        experimentService.save(token,checked,spec);
        doReturn(Optional.empty()).when(space).client();
        assertThrows(WorkError.class,()->experimentService.start(token));
        assertTrue(jobs.list().isEmpty());
    }
}
