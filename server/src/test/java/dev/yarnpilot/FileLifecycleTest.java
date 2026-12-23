package dev.yarnpilot;

import static dev.yarnpilot.Datasets.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayInputStream;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;

class FileLifecycleTest {
    @TempDir Path tmp;
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();
    final String url="http://rm:8088";
    final PilotClient.Target target=new PilotClient.Target("ssh","client",22,"pilot","test","/work/a",url);
    final WorkSpace.Binding b=new WorkSpace.Binding(target,"profile",url,"123","hdfs://nn:9000",
        "pilot",Instant.now(),Map.of(),true);
    final String checked=b.checked().toString();
    final PilotClient client=mock(PilotClient.class);
    WorkStore db;
    WorkSpace space;
    Datasets files;
    Jobs jobs;

    @BeforeEach void setup() throws Exception {
        db=new WorkStore(tmp,json);
        var settings=mock(SettingsController.class);
        when(settings.current()).thenReturn(new Settings.ConnectionState(new Settings.Profile("profile","test",url),null));
        space=spy(new WorkSpace(db,client,settings,mock(ResourceManager.class)));
        db.save("binding","active",b);
        doReturn(b).when(space).require();
        doNothing().when(space).verify(any());
        files=new Datasets(db,space);
        jobs=new Jobs(space,files,db);
        when(client.transfer(eq(target),anyString(),eq(180),any(),isNull())).thenReturn("123 88");
        when(client.execute(eq(target),anyString(),eq(55))).thenReturn("OK");
        when(client.execute(eq(target),contains(" get "),eq(55))).thenReturn(token("blue green\n"));
        when(client.execute(eq(target),contains(" freeze "),eq(55))).thenReturn("99:123:456");
    }
    Data write(String name,String content,String replace,String key){
        return files.stream(name,"words",checked,replace,key,new ByteArrayInputStream(content.getBytes()));
    }
    Data input(){return write("days.txt","blue green\n",null,id());}
    void rejected(String code, org.junit.jupiter.api.function.Executable action){
        assertEquals(code,assertThrows(WorkError.class,action).getMessage());
    }
    @Test void revisionsAreConditionalAndIdempotent(){
        String key=id();
        var d=write("input 1.txt","a",null,key);
        assertEquals(d,write("input 1.txt","a",null,key));
        rejected("KEY_REUSED",()->write("other.txt","a",null,key));
        var next=write(d.name(),"b",d.id(),id());
        assertEquals(d.identity(),next.identity());
        assertNotEquals(d.id(),next.id());
        rejected("FILE_CHANGED",()->write("input 1.txt","a",null,key));
        rejected("FILE_CHANGED",()->write(d.name(),"c",d.id(),id()));
        var renamed=files.rename(next.id(),checked,new Edit("新输入.txt",null));
        assertEquals("inputs/新输入.txt",renamed.path());
        assertEquals(next.identity(),renamed.identity());
        rejected("INPUT_MISSING",()->files.remove(next.id(),next.id(),checked));
        verify(client,times(2)).transfer(eq(target),anyString(),eq(180),any(),isNull());
    }

    @Test void recoveryObservesTheResultWithoutRetryingPublication(){
        Data old=input();
        String key=id();
        when(client.transfer(eq(target),anyString(),eq(180),any(),isNull())).thenReturn("456 99");
        doThrow(new WorkError("CLIENT_TIMEOUT")).when(client).execute(eq(target),contains(" publish "),eq(55));
        rejected("CLIENT_TIMEOUT",()->write(old.name(),"blue",old.id(),key));
        rejected("OPERATION_RECOVERY_REQUIRED",()->files.remove(old.id(),old.id(),checked));
        when(client.execute(eq(target),contains(" stat "),eq(55))).thenReturn(sha("blue".getBytes())+" 456 4 99");
        var restarted=new Datasets(db,space);
        restarted.recover();
        restarted.recover();
        assertEquals("DONE",db.get("file_operation",key,Operation.class).orElseThrow().status());
        assertEquals(456,restarted.all(b).getFirst().modified());
        verify(client,times(2)).transfer(eq(target),anyString(),eq(180),any(),isNull());
    }

    @Test void localDiskFailureDoesNotReachHdfs() throws Exception {
        var failing=spy(files);
        doThrow(new java.nio.file.FileSystemException("tmp",null,"No space left on device")).when(failing).stagingFile();
        rejected("LOCAL_STAGING_FAILED",()->failing.stream("days.txt","words",checked,null,id(),
            new ByteArrayInputStream("blue".getBytes())));
        assertTrue(db.list("file_operation",Operation.class).isEmpty());
        verifyNoInteractions(client);
    }

    @Test void conflictingRecoveryLocksOnlyTheAffectedPath(){
        var d=input();
        String key=id();
        when(client.transfer(eq(target),anyString(),eq(180),any(),isNull())).thenReturn("456 99");
        doThrow(new WorkError("CLIENT_TIMEOUT")).when(client).execute(eq(target),contains(" publish "),eq(55));
        rejected("CLIENT_TIMEOUT",()->write(d.name(),"changed",d.id(),key));
        when(client.execute(eq(target),contains(" stat "),eq(55))).thenReturn(sha("changed".getBytes())+" 456 7 331");
        files.recover();
        assertEquals("CHECK",db.get("file_operation",key,Operation.class).orElseThrow().status());
        rejected("OPERATION_RECOVERY_REQUIRED",()->files.remove(d.id(),d.id(),checked));
        files.available(b,"inputs/another.txt");
    }

    @Test void quotaAndStagingFailureDoNotLoseTheOriginalOrLaunchWork(){
        Data old=input();
        when(client.transfer(eq(target),anyString(),eq(180),any(),isNull())).thenThrow(new WorkError("HDFS_QUOTA"));
        String key=id();
        rejected("HDFS_QUOTA",()->write(old.name(),"other",old.id(),key));
        when(client.execute(eq(target),contains(" stat "),eq(55))).thenReturn(old.sha()+" 123 "+old.size()+" 88");
        doReturn("MISSING").when(client).execute(eq(target),contains(" stat "+token(".temp/uploads/"+key)),eq(55));
        files.recover();
        assertEquals("ABORTED",db.get("file_operation",key,Operation.class).orElseThrow().status());
        assertEquals(old,files.get(b,old.id()));
        var plan=jobs.review(new Jobs.Draft("run","wordcount",old.id(),"default"));
        doThrow(new WorkError("HDFS_CAPACITY")).when(client).execute(eq(target),contains(" freeze "),eq(55));
        rejected("HDFS_CAPACITY",()->jobs.confirm(plan.id()));
        assertTrue(jobs.list().isEmpty());
        var restarted=new Datasets(db,space);
        doThrow(new WorkError("INPUT_CHANGED")).when(client).execute(eq(target),contains(" release "),eq(55));
        restarted.sweep();
        restarted.sweep();
        assertEquals("CHECK",db.list("execution_input",ExecutionInputs.Pin.class).getFirst().state());
        verify(client,times(1)).execute(eq(target),contains(" release "),eq(55));
    }

    @Test void protectionSurvivesRestartButFinishedHistoryDoesNotLockFiles(){
        var d=input();
        var p=jobs.review(new Jobs.Draft("run","wordcount",d.id(),"default"));
        assertEquals(jobs.confirm(p.id()),jobs.confirm(p.id()));
        var restarted=new Datasets(db,space);
        restarted.sweep();
        verify(client,never()).execute(eq(target),contains(" release "),eq(55));
        assertTrue(restarted.executionScript(p).contains("checkMode=auditCopies"));
        assertTrue(restarted.executionScript(p).contains("99:123:456"));
        rejected("FILE_IN_USE",()->restarted.rename(d.id(),checked,new Edit("y.txt",null)));
        rejected("FILE_IN_USE",()->restarted.remove(d.id(),d.id(),checked));
        rejected("FILE_IN_USE",()->write(d.name(),"another",d.id(),id()));
        jobs.stop(p.id());
        restarted.sweep();
        assertTrue(db.pending("execution_input",ExecutionInputs.Pin.class).isEmpty());
        assertTrue(db.outputOwner(p.output(),b.storage()).isPresent());
        assertTrue(db.outputOwner(p.output(),"other").isEmpty());
        restarted.remove(d.id(),d.id(),checked);
        assertEquals("MISSING",restarted.status(p).state());
        assertEquals(d,new Jobs(space,restarted,db).find(p.id()).plan().data());
    }

    @Test void storageIgnoresRmRestartButSeparatesUserProfileAndRoot(){
        var d=input();
        var other=new PilotClient.Target("ssh","client",22,"pilot","test","/work/b",url);
        var reboot=new WorkSpace.Binding(target,b.profile(),url,"456",b.fs(),"pilot",Instant.now(),Map.of(),true);
        assertEquals(d,files.get(reboot,d.id()));
        for(var attempt:List.of(
            new WorkSpace.Binding(other,b.profile(),url,b.cluster(),b.fs(),"pilot",b.checked(),Map.of(),true),
            new WorkSpace.Binding(target,"other",url,b.cluster(),b.fs(),"pilot",b.checked(),Map.of(),true),
            new WorkSpace.Binding(target,b.profile(),url,b.cluster(),b.fs(),"other",b.checked(),Map.of(),true))){
            rejected("INPUT_MISSING",()->files.get(attempt,d.id()));
        }
        var external=d.observed(123,"alice","rw-------");
        db.save("file",d.identity(),external.marked(new Meta(d.identity(),d.path(),123,"registered","alice","rw-------"),false));
        rejected("EXTERNAL_FILE",()->files.remove(d.id(),d.id(),checked));
    }

    @Test void successfulSiblingIsNotRetriedWhenCleanupNeedsManualReview(){
        var first=input();
        var second=write("other.txt","blue",null,id());
        var key=id();
        files.protect("run",key,b,List.of(first,second));
        doThrow(new WorkError("INPUT_CHANGED")).doReturn("OK").when(client).execute(eq(target),contains(" release "),eq(55));
        files.sweep();
        var pin=db.get("execution_input","run-"+key,ExecutionInputs.Pin.class).orElseThrow();
        assertEquals("CHECK",pin.state());
        assertEquals("CHECK",pin.cleanup().get(pin.copy(first)).status());
        assertEquals("DONE",pin.cleanup().get(pin.copy(second)).status());
        new Datasets(db,space).sweep();
        verify(client,times(2)).execute(eq(target),contains(" release "),eq(55));
    }

    @Test void retryCountsSurviveRestartAndAreBounded(){
        var f=input();
        String owner=id();
        files.protect("run",owner,b,List.of(f));
        doThrow(new WorkError("CLIENT_TIMEOUT")).when(client).execute(eq(target),contains(" release "),eq(55));
        for(int i=0;i<5;i++)new Datasets(db,space).sweep();
        var p=db.get("execution_input","run-"+owner,ExecutionInputs.Pin.class).orElseThrow();
        assertEquals(3,p.cleanup().get(p.copy(f)).attempts());
        assertEquals("CHECK",p.state());
        verify(client,times(3)).execute(eq(target),contains(" release "),eq(55));
    }

    @Test void tooManyGroupsIsAReviewErrorNotAStorageError(){
        String many=java.util.stream.IntStream.range(0,4001).mapToObj(Integer::toString)
            .collect(java.util.stream.Collectors.joining(" "));
        var f=write("large.txt",many,null,id());
        assertNull(f.expected());
        doReturn(token(many)).when(client).execute(eq(target),contains(" get "),eq(55));
        rejected("TOO_MANY_GROUPS",()->jobs.review(new Jobs.Draft("test","wordcount",f.id(),"default")));
        assertTrue(jobs.list().isEmpty());
    }

    @Test void equalContentCannotRestoreAnUnprovenOwner(){
        var f=input();
        String key=id();
        doThrow(new WorkError("CLIENT_TIMEOUT")).when(client).execute(eq(target),contains(" publish "),eq(55));
        rejected("CLIENT_TIMEOUT",()->write(f.name(),"b",f.id(),key));
        doReturn(sha("b".getBytes())+" 123 1 288").when(client).execute(eq(target),contains(" stat "),eq(55));
        new Datasets(db,space).recover();
        assertEquals("CHECK",db.get("file_operation",key,Operation.class).orElseThrow().status());
        assertEquals(f,files.get(b,f.id()));
        rejected("OPERATION_RECOVERY_REQUIRED",()->files.remove(f.id(),f.id(),checked));
    }

    @Test void outputGroupsRemainDistinctAtMidnightUnderHighVolume(){
        var names=new HashSet<String>();
        for(String group:List.of("jobs","experiments","optimizations")){
            for(int n=0;n<2000;n++){
                var path=output(group,"wordcount",id(),Instant.EPOCH.plusSeconds(n/1000*86400));
                assertTrue(path.startsWith("outputs/"+group+"/1970-01-0"+(1+n/1000)+"/"));
                assertTrue(names.add(path));
                assertEquals(path,relative(path));
            }
        }
        rejected("BAD_ROOT",()->output("../inputs","wordcount",id(),Instant.EPOCH));
    }
}
