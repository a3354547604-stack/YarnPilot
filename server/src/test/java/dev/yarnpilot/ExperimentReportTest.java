package dev.yarnpilot;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.yarnpilot.Experiments.*;
import dev.yarnpilot.ResourceHistory.*;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ExperimentReportTest {
    @TempDir Path dir;
    final WorkSpace space=mock(WorkSpace.class);
    final ResourceManager rm=mock(ResourceManager.class);
    final Datasets datasets=mock(Datasets.class);
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();
    final String id=Datasets.id();
    final Instant now=Instant.ofEpochMilli(1_000_000);
    final String url="http://rm:8088";
    final PilotClient.Target target=new PilotClient.Target("ssh","client",22,"pilot","example","/user/pilot/jobs",url);
    final WorkSpace.Binding binding=new WorkSpace.Binding(target,"profile",url,"1234","hdfs://nn:9000",
        "pilot",now,Map.of(),true);
    WorkStore store;

    @BeforeEach void setup() throws Exception {
        store=new WorkStore(dir,json);
        when(space.profile()).thenReturn(new Settings.Profile("profile","local",url));
    }

    private Task task(String name,Jobs.App... apps){
        return new Task(name,"input",1,"digest",1,name,"SUCCEEDED","",1L,100L,List.of(apps));
    }
    @Test void countDistinctJobsAndExcludeTouchingIntervalsAndUnknownLaunches(){
        var a=new Jobs.App("a","FINISHED","SUCCEEDED",1L,40L,100,10L);
        var b=new Jobs.App("b","FINISHED","SUCCEEDED",2L,50L,100,20L);
        var c=new Jobs.App("c","FINISHED","SUCCEEDED",2L,80L,100,50L);
        var hive=task("daily",a,b);
        var r=new Round(2,1L,100L,99L,99L,List.of(hive,task("sales",c)),null,null);
        assertEquals(1,r.peakLaunchedJobs());
        assertFalse(r.launchOverlap());
        var concurrent=new Round(3,1L,100L,99L,99L,List.of(task("one",a),task("two",b),task("three",c)),null,null);
        assertEquals(2,concurrent.peakLaunchedJobs());
        assertTrue(concurrent.launchOverlap());
        var missing=new Jobs.App("d","FINISHED","SUCCEEDED",2L,80L,100);
        var incomplete=new Round(2,1L,100L,99L,99L,List.of(hive,task("sales",missing)),null,null);
        assertNull(incomplete.peakLaunchedJobs());
        assertNull(incomplete.launchOverlap());
    }

    @Test void capacityEstimatesOneAndThreeApplicationsWithoutAssumingDefaults() {
        var hint=new WorkSpace.Binding(target,"profile",url,"1234","hdfs://nn:9000","pilot",now,
            Map.of("mrAM","500","allocationStep","256"),true);
        var spec=new Spec("test","default",List.of(new Choice("keywords","a"),new Choice("access","b")),"access",2);
        var p=new Plan(id,spec,hint,List.of(),now);
        assertEquals(512L,Experiments.estimate(p,768L).requestMB());
        assertEquals(1L,Experiments.estimate(p,768L).slots());
        assertEquals(3L,Experiments.estimate(p,1536L).slots());
        assertNull(Experiments.estimate(p,null).slots());
        assertNull(Experiments.estimate(new Plan(id,spec,binding,List.of(),now),768L).slots());
        var hive=new Spec("test","default",List.of(new Choice("daily","a"),new Choice("sales","b")),"daily",2);
        assertNull(Experiments.estimate(new Plan(id,hive,hint,List.of(),now),1536L).slots());
    }

    @Test void preflightReportsSkippedRowsAndOrderTotals() {
        var expected=Samples.expected("orders","1,2026-01-01,A,100\n2,2026-01-01,A,-10\n3,2026-01-01,B,20").get("sales");
        var data=new Datasets.Data("x",binding.scope(),"orders.csv","orders",1,
            "a".repeat(64),9,3,null,"upload",Map.of("sales",expected),now,false);
        var spec=new Spec("test","default",List.of(new Choice("sales","x")),"sales",1);
        var p=new Plan(id,spec,binding,List.of(new Slot(data,expected,"a","b",List.of())),now);
        assertEquals(new Experiments.InputCheck("sales",3,1,2,120),Experiments.estimate(p,null).inputs().getFirst());
    }

    private ExperimentReport fixture(String state,String fault) {
        var choices=new ArrayList<Choice>();
        var slots=new ArrayList<Slot>();
        // The critical job waits in A, takes longer in B and still finishes earlier in B.
        for(String template:List.of("wordcount","daily")){
            boolean critical=template.equals("daily");
            String file=Datasets.id();
            choices.add(new Choice(template,file));
            var expected=new Samples.Expected(0,1,0,List.of("private-row"));
            var data=new Datasets.Data(file,binding.scope(),template,Samples.FORMATS.get(template),1,
                "a".repeat(64),9,1,null,"upload",Map.of(template,expected),now,false);
            var slot=new Slot(data,expected,Datasets.id(),Datasets.id(),List.of(Datasets.id(),Datasets.id()));
            slots.add(slot);
            for(int i=0;i<4;i++){
                boolean last=critical && i==3;
                if(last && fault.equals("NOT_SUBMITTED"))continue;
                var draft=new Jobs.Draft(template,template,last && fault.equals("INPUT_CHANGED")?"different":file,"default");
                var plan=new Jobs.Review(slot.id(i),draft,data,binding,"private-path",expected,null);
                var start=now.plusSeconds(60L*i);
                boolean serial=i%2==0;
                var submitted=critical && serial ? start.plusSeconds(6) : start;
                long elapsed=critical?(serial?5000:9000)+(i>=2?1:0):6000;
                var end=submitted.plusMillis(last && fault.equals("INVALID_TIME")?-1:elapsed);
                var apps=new ArrayList<Jobs.App>();
                for(int n=0;n<(critical?2:1);n++){
                    String app="application_1234_"+template.length()+i+n;
                    if(last && n==1){
                        if(fault.equals("MISSING_APP"))break;
                        if(fault.equals("APP_MISMATCH"))app=apps.getFirst().id();
                    }
                    apps.add(new Jobs.App(app,"FINISHED","SUCCEEDED",0,0,1));
                }
                var output=last && fault.equals("OUTPUT_MISMATCH")?List.of("wrong"):expected.lines();
                store.save("run",plan.id(),new Jobs.Run(plan,"SUCCEEDED",false,submitted,end,apps,
                    "private-log","",output));
            }
        }
        var spec=new Spec("test","default",choices,"daily",2,2,8,10);
        store.save("plan",id,new Plan(id,spec,binding,slots,now));
        var loads=new HashMap<Integer,ExperimentLoad>();
        var stages=new ArrayList<EnvironmentGuard.Stage>();
        if(!fault.equals("LEGACY"))for(int i=0;i<4;i++){
            var at=now.plusSeconds(60L*i);
            var window=new ArrayList<EnvironmentGuard.Sample>();
            for(int k=-2;k<=0;k++)window.add(EnvironmentGuardTest.idle(at.plusSeconds(k*2)));
            loads.put(i,window.getLast().load());
            stages.add(EnvironmentGuardTest.sealed(i,window));
        }
        store.save("environment/experiment",id,new EnvironmentGuard.Book(stages));
        store.save("experiment",id,new Batch(id,now,state.equals("RUNNING")?null:now.plusSeconds(200),state,"",loads));
        var jobs=new Jobs(space,datasets,store);
        when(space.environment("experiment")).thenReturn(new EnvironmentGuard(store,rm,"experiment"));
        var service=new Experiments(jobs,space,datasets,store);
        return new ExperimentReport(service,jobs,new ResourceHistory(service,store,rm));
    }

    @Test void legacyWithoutProofRetainsTimingsButNeverRecommends() {
        var r=fixture("SUCCEEDED","LEGACY").report(id);
        assertFalse(r.validation().comparable());
        assertTrue(r.validation().complete());
        assertEquals("OBSERVATION",r.validation().grade());
        assertTrue(r.validation().reasons().contains("ENV_LEGACY"));
        assertNull(r.summary().speedup());
        assertNotNull(r.rounds().getFirst().total().value());
    }

    @Test void verifiedHistoryRebuildsIndependentMediansWithoutReadingTheCluster() throws Exception {
        var api=fixture("SUCCEEDED","");
        var r=api.report(id);
        assertTrue(r.validation().comparable());
        assertEquals(8,r.validation().verified());
        assertEquals(8,r.checks().inputs());
        assertEquals(8,r.checks().outputs());
        assertEquals(11000.5,r.summary().total().serial().value());
        assertEquals(9000.5,r.summary().total().parallel().value());
        assertEquals(11000.5/9000.5,r.summary().speedup());
        assertEquals(1-9000.5/11000.5,r.summary().reduction());
        var daily=r.perJob().getLast();
        assertEquals(6000,daily.waitBeforeSubmit().savedMs());
        assertEquals(-4000,daily.duration().savedMs());
        assertEquals(2000,daily.delivery().savedMs());
        assertFalse(r.rounds().getFirst().onTime());
        assertTrue(r.rounds().getLast().onTime());
        assertTrue(r.missingMetrics().containsAll(List.of("NO_SAMPLES")));
        assertNull(r.rounds().getFirst().resources().cluster().memoryMB());
        assertEquals(8,r.evidenceRefs().stream().map(ExperimentReport.Evidence::ref).distinct().count());
        assertEquals(12,r.evidenceRefs().stream().mapToInt(e->e.applications().size()).sum());
        assertFalse(json.writeValueAsString(r).contains("private-"));
        assertEquals(r,api.report(id));
        verifyNoInteractions(rm,datasets);
    }

    @ParameterizedTest
    @ValueSource(strings={"INPUT_CHANGED","NOT_SUBMITTED","MISSING_APP","APP_MISMATCH","OUTPUT_MISMATCH","INVALID_TIME"})
    void oneBadRunBlocksTheWholeComparison(String fault) {
        var r=fixture("SUCCEEDED",fault).report(id);
        assertFalse(r.validation().comparable());
        assertTrue(r.validation().reasons().contains(fault));
        assertEquals(7,r.validation().verified());
        if(fault.equals("OUTPUT_MISMATCH")){
            assertEquals(8,r.checks().inputs());
            assertEquals(7,r.checks().outputs());
        }
        if(fault.equals("INPUT_CHANGED")){
            assertEquals(7,r.checks().inputs());
            assertEquals(7,r.checks().outputs());
        }
        assertNull(r.summary().speedup());
        assertNull(r.summary().critical().serial().value());
        assertNull(r.perJob().getFirst().duration().savedMs());
        assertNotNull(r.perJob().getFirst().observations().getFirst().times().duration().value());
    }

    @ParameterizedTest
    @ValueSource(strings={"CANCELLED","BUDGET_EXHAUSTED","FAILED"})
    void incompleteBatchesDoNotClaimBenefits(String state){
        var r=fixture(state,"NOT_SUBMITTED").report(id);
        assertTrue(r.validation().reasons().contains(state));
        assertNull(r.summary().reduction());
        assertEquals("NOT_SUBMITTED",r.perJob().getLast().observations().getLast().times().delivery().reason());
    }

    @Test void rejectsUnfinishedAndForeignHistory(){
        var api=fixture("RUNNING","");
        assertEquals("REPORT_NOT_READY",assertThrows(WorkError.class,()->api.report(id)).getMessage());
        when(space.profile()).thenReturn(new Settings.Profile("other","other",url));
        assertEquals("PLAN_MISSING",assertThrows(WorkError.class,()->api.report(id)).getMessage());
    }

    @Test void peaksAreIndependentAndExcludeInvalidSamples(){
        var absent=Usage.absent("QUEUE_MISSING");
        var good=Usage.of(128L,3L,1L,0L);
        var bad=Usage.of(999L,999L,0L,0L);
        var h=new History(id,0,"history",20000,2000,true,"",List.of(
            new Point("a",5000,5010,good,absent,List.of(),""),
            new Point("b",7000,7010,Usage.of(256L,null,1L,0L),good,List.of(),""),
            new Point("c",12000,12010,bad,bad,List.of(),"TIMEOUT"),
            new Point("d",14000,13000,bad,bad,List.of(),"")));
        var peaks=ExperimentReport.resources(h,0L,20000L);
        assertEquals(3,peaks.gaps());
        assertEquals(256L,peaks.cluster().memoryMB());
        assertEquals(3L,peaks.cluster().vcores());
        assertEquals(2,peaks.cluster().memoryPoints());
        assertEquals(1,peaks.cluster().corePoints());
        assertTrue(peaks.queue().reasons().containsAll(List.of("QUEUE_MISSING","CLOCK","TIMEOUT")));
        assertTrue(peaks.truncated());
    }
}
