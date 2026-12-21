package dev.yarnpilot;

import static org.junit.jupiter.api.Assertions.*;
import dev.yarnpilot.Tuning.*;
import java.util.*;
import java.time.Instant;
import org.junit.jupiter.api.Test;

final class TuningTest {
    private final Rules rules=new Rules(List.of(1,2),1,"BATCH",2,null,300,3600,6,5);

    private Trial trial(String phase,int n,long time,String issue){
        var at=Instant.ofEpochMilli(1);
        return new Trial(phase,n,List.of(),new ExperimentLoad(at,0L,0L,0L,0L,2L,""),
            at,at.plusMillis(time),time,time/2,issue);
    }
    private List<Trial> results(long retest){
        return new ArrayList<>(List.of(trial("SEARCH",1,100,""),trial("SEARCH",2,81,""),
            trial("SEARCH",2,80,""),trial("SEARCH",1,100,""),
            trial("BASELINE",1,100,""),trial("VERIFY",2,retest,"")));
    }

    @Test void limitsAndRotation(){
        var r=new Rules(List.of(1,2,4),1,"CRITICAL",3,90,240,3600,11,5);
        r.validate(4);
        assertEquals(11,r.planned());
        assertEquals(List.of(1,2,4,2,4,1,4,1,2),java.util.stream.IntStream.range(0,9).map(r::at).boxed().toList());
        assertThrows(WorkError.class,()->r.validate(3));
        for(var list:List.of(List.of(1,1),List.of(0,1),List.of(2,3),List.of(1))){
            assertThrows(WorkError.class,()->new Rules(list,1,"BATCH",2,null,1,1,1,5).validate(4));
        }
        assertThrows(WorkError.class,()->new Rules(List.of(1,2),1,"BATCH",1,null,1,1,1,5).validate(4));
        assertThrows(WorkError.class,()->new Rules(List.of(1,2),1,"BATCH",2,null,1,1,7,5).validate(4));
    }

    @Test void bestMedianAndIndependentRetestMustBothWin(){
        var list=results(80);
        assertEquals(80.5,Tuning.table(rules,list).getLast().elapsedMs());
        assertEquals(2,Tuning.verdict(rules,list).winner());
        assertEquals(0.195,Tuning.verdict(rules,list).gain(),0.00001);
        assertEquals("AWAIT_RETEST",Tuning.verdict(rules,list.subList(0,5)).reason());
        for(long time:List.of(95L,99L,119L))assertNull(Tuning.verdict(rules,results(time)).winner());
        list.set(5,trial("VERIFY",2,80,"OUTPUT_MISMATCH"));
        assertEquals("RETEST_FAILED",Tuning.verdict(rules,list).reason());
    }

    @Test void closeResultsFavorLowerLimitAndCriticalGoalRanksSeparately(){
        var rows=List.of(new Candidate(1,2,104.,91.,""),new Candidate(2,2,100.,65.,""));
        assertEquals(1,Tuning.fastest(rules,rows).limit());
        var critical=new Rules(rules.candidates(),1,"CRITICAL",2,null,30,300,6,5);
        assertEquals(2,Tuning.fastest(critical,rows).limit());
    }

    @Test void failureTimeoutAndBadOutputExcludeCandidates(){
        for(var issue:List.of("FAILED","DEADLINE","ROUND_TIMEOUT","OUTPUT_MISMATCH")){
            var list=results(80);
            list.set(2,trial("SEARCH",2,60,issue));
            assertNull(Tuning.verdict(rules,list).winner());
            assertEquals(1,Tuning.fastest(rules,Tuning.table(rules,list)).limit());
            list.set(0,trial("SEARCH",1,100,"FAILED"));
            assertEquals("NO_CANDIDATE",Tuning.verdict(rules,list).reason());
            assertNull(Tuning.next(rules,list.subList(0,4)));
        }
    }

    @Test void constraintViolationNeedsConfirmationAndNeverClaimsSpeedup(){
        var list=results(80);
        list.set(0,trial("SEARCH",1,100,"DEADLINE"));
        assertNull(Tuning.verdict(rules,list).winner());
        list.set(4,trial("BASELINE",1,100,"DEADLINE"));
        var v=Tuning.verdict(rules,list);
        assertEquals("BASELINE_LATE",v.reason());
        assertEquals(2,v.winner());
        assertNull(v.gain());
        list.set(3,trial("SEARCH",1,100,"FAILED"));
        assertNull(Tuning.verdict(rules,list).winner());
    }

    @Test void loadDriftOrMissingSamplesPreventAdoption(){
        for(var load:List.of(ExperimentLoad.absent("TIMEOUT",Instant.EPOCH),
                new ExperimentLoad(Instant.EPOCH,1L,0L,512L,1L,2L,""))){
            var list=results(80);
            var t=list.getLast();
            list.set(5,new Trial("VERIFY",2,List.of(),load,t.started(),t.ended(),80L,40L,""));
            assertEquals("LOAD_CHANGED",Tuning.verdict(rules,list).reason());
            assertNull(Tuning.verdict(rules,list).winner());
        }
    }
}
