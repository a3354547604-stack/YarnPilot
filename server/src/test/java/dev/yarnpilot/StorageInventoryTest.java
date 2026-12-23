package dev.yarnpilot;

import static dev.yarnpilot.Datasets.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;

class StorageInventoryTest {
    @TempDir Path dir;
    final WorkSpace.Binding binding=new WorkSpace.Binding(
        new PilotClient.Target("local","",0,"","","/work","http://rm:8088"),
        "p","http://rm:8088","42","hdfs://nn:9000","pilot",Instant.now(),Map.of(),true);
    final String root="F 10000 5000\nS "+token(".")+" 200 400 4 3 12 1000 123 -\n";
    WorkStore store;
    @BeforeEach void init() throws Exception{
        store=new WorkStore(dir,new ObjectMapper().findAndRegisterModules());
    }
    String stat(String path){return "S "+token(path)+" 20 40 1 0 -1 -1 456 78\n";}
    StorageInventory.Result scan(String rows){return new StorageInventory.Scan(root+rows).report(binding,store);}

    @Test void pagingChecksRevisionScopeAndNames(){
        var space=mock(WorkSpace.class);
        when(space.require()).thenReturn(binding);
        var files=spy(new Datasets(store,space));
        var data=new Data("selection",binding.storage(),"a","words",0,"sha",5,1,null,"upload",null,
            Instant.now(),false,new Meta("stable","inputs/a",11,"upload","pilot","rw",8L));
        store.save("file","stable",data);
        assertEquals(List.of(),store.pageRecords("elsewhere",List.of("a")));
        String row=token("a")+"\tfalse\t5\trw\t11\t"+token("pilot")+"\t8\n";
        doReturn(row+"PAGE 1:2:3 "+token("a"),"PAGE 1:2:3 -","PAGE 1:3:3 -","PAGE 1:2:3 -")
            .when(files).call(eq(binding),eq("page"),anyString());
        var first=files.page("inputs","",1);
        assertEquals(List.of(data),first.items());
        assertNull(files.page("inputs",first.next(),1).next());
        assertThrows(WorkError.class,()->files.page("inputs",first.next(),1));
        assertThrows(WorkError.class,()->files.page("outputs",first.next(),1));
        assertThrows(WorkError.class,()->files.page("inputs","bad;cursor",1));
        assertThrows(WorkError.class,()->files.page("inputs","",501));
        verify(files,never()).directory(any(),any());
    }

    @Test void rootTotalsSurviveInaccessibleAndTruncatedDetails(){
        var s=new StorageInventory.Scan(root+"X "+token("outputs")+" DENIED\nX "+token(".temp")+" LIMIT\nE "+token(".")+"\n");
        assertEquals("UNKNOWN",s.presence("outputs/jobs/missing"));
        assertEquals("UNKNOWN",s.presence(".temp/uploads/a"));
        assertEquals("MISSING",s.presence("runs/absent"));
        var result=s.report(binding,store);
        var total=result.sizes().get(".");
        assertEquals(400,total.space());assertEquals(200,total.logical());
        assertEquals(1000,total.spaceQuota());assertEquals(12,total.namesQuota());
        assertEquals(7,total.directories()+total.files());
        assertEquals(5000,result.remaining());assertFalse(result.sizes().containsKey("outputs"));
    }
    @Test void localPendingAndUnknownObjectsCannotBeChangedByReads() throws Exception {
        String name="yp-upload-"+id()+".part";
        Files.createDirectories(store.staging);
        var path=Files.writeString(store.staging.resolve(name),"test");
        var row=new LocalStage("request",binding.storage(),name,"WRITING");
        store.save("upload_stage",name,row);
        store.save("upload_stage","other",new LocalStage("secret","different",name,"CHECK"));
        store.save("upload_stage","unsafe",new LocalStage("unsafe",binding.storage(),"../work.sqlite","CHECK"));
        var result=scan(stat(".temp/uploads/unknown"));
        assertEquals(3,result.temporary().size());
        assertTrue(result.temporary().stream().anyMatch(i->i.state().equals("WRITING") && i.localBytes()==4));
        assertTrue(result.temporary().stream().anyMatch(i->"unsafe".equals(i.reference()) && i.localBytes()==null));
        assertTrue(result.temporary().stream().anyMatch(i->i.state().equals("UNLINKED")));
        assertEquals(row,store.get("upload_stage",name,LocalStage.class).orElseThrow());
        assertEquals("test",Files.readString(path));
    }
    @Test void perObjectEvidenceAndHiveExtrasRemainVisible(){
        String hive=".temp/executions/"+id()+"-work";
        var pin=new ExecutionInputs.Pin(id(),"run",id(),binding.storage(),List.of(),"CHECK",Map.of(),
            Map.of(hive,new ExecutionInputs.Result("CHECK",3,"BAD_ROOT")));
        store.save("execution_input","pin",pin);
        var r=scan(stat(hive)+stat(hive+"/stage/extra"));
        assertEquals(1,r.temporary().size());var row=r.temporary().getFirst();
        assertEquals(3,row.attempts());assertEquals("BAD_ROOT",row.reason());
        assertEquals("78",r.sizes().get(hive+"/stage/extra").inode());
        assertEquals(pin,store.get("execution_input","pin",ExecutionInputs.Pin.class).orElseThrow());
    }
    @Test void legacyCheckWithoutSealAndReplacedCopyAreNotActive(){
        var d=new Data(id(),binding.storage(),"a","words",0,"abc",20,1,null,"upload",null,Instant.now(),false);
        var first=new ExecutionInputs.Pin(id(),"experiment",id(),binding.storage(),List.of(d),"CHECK",null,null);
        var second=new ExecutionInputs.Pin(id(),"experiment",id(),binding.storage(),List.of(d),"READY",Map.of(d.id(),"98:456:5"),null);
        store.save("execution_input","first",first);store.save("execution_input","second",second);
        var result=scan(stat(second.copy(d))+stat(first.copy(d)));
        assertTrue(result.temporary().stream().allMatch(i->i.state().equals("CHECK")));
        assertEquals(Set.of("INPUT_CHANGED","NO_SEAL"),result.temporary().stream()
            .map(StorageInventory.Item::reason).collect(java.util.stream.Collectors.toSet()));
    }
    @Test void onlySameWorkspaceAndKnownOutputCanLinkToHistory(){
        String output="outputs/jobs/2026-12-22/a";
        for(String who:List.of("pilot","other")){
            var source=new WorkSpace.Binding(binding.target(),"p",binding.url(),"123",binding.fs(),who,Instant.now(),Map.of(),true);
            var plan=Map.of("binding",source,"output","/work/"+output,"draft",Map.of("name",who,"template","daily"));
            store.save("run",who,Map.of("plan",plan,"ended","done","state","SUCCEEDED"));
        }
        var result=scan("E "+token("outputs/jobs/2026-12-22")+"\n"+stat("outputs/jobs/2026-12-22/b"));
        assertEquals(2,result.outputs().size());assertEquals("pilot",result.outputs().getFirst().id());
        assertEquals("MISSING",result.availability().get(output));
        assertNull(result.outputs().getLast().id());
    }
    @Test void staleClientIsRejectedBeforeListingAndAfterSwitch(){
        var space=mock(WorkSpace.class);var files=mock(Datasets.class);
        when(space.require()).thenReturn(binding);
        var api=new StorageInventory(space,files,store);
        assertThrows(WorkError.class,()->api.inventory("stale"));verifyNoInteractions(files);
        when(files.call(binding,"inventory","")).thenReturn(root);
        when(space.client()).thenReturn(Optional.empty());
        assertThrows(WorkError.class,()->api.inventory(binding.checked().toString()));
        when(space.client()).thenReturn(Optional.of(binding));
        assertEquals(400,api.inventory(binding.checked().toString()).sizes().get(".").space());
    }
    @Test void failedClientResponseNeverBecomesZeroUsage(){
        assertThrows(WorkError.class,()->new StorageInventory.Scan("F 100 50\n"));
        assertThrows(WorkError.class,()->new StorageInventory.Scan("S xxx -"));
    }
}
