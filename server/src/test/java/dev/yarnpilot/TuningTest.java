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

    @Test void batchOnlyTrialsNeedNoDeliveryMetric(){
        var list=results(80);
        list.replaceAll(t->t.finish(t.ended(),t.elapsedMs(),null,t.issue()));
        assertEquals(2,Tuning.verdict(rules,list).winner());
        for(var legacy:List.of(new Rules(rules.candidates(),1,"CRITICAL",2,null,300,3600,6,5),
                new Rules(rules.candidates(),1,"BATCH",2,1,300,3600,6,5))){
            assertEquals("INVALID_TIME",list.getFirst().exclusion(legacy));
            assertNull(Tuning.verdict(legacy,list).winner());
        }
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

    @Test void inclusiveTieBoundaryIsExactEvenWithFractionalMedians(){
        for(int threshold=0;threshold<=50;threshold++){
            var r=new Rules(List.of(1,2,3),3,"BATCH",2,null,300,3600,8,threshold);
            double boundary=(100+threshold)*100.5;
            var fast=new Candidate(2,2,10050.,9000.,"");
            var low=new Candidate(1,2,boundary,9000.,"");
            assertEquals(1,Tuning.fastest(r,List.of(low,fast)).limit(),"threshold "+threshold);
            var slower=new Candidate(1,2,boundary+0.5,9000.,"");
            assertEquals(2,Tuning.fastest(r,List.of(slower,fast)).limit(),"threshold "+threshold);
        }
    }

    @Test void threeWayTieBoundaryDeterminesTheCandidateActuallyRetested(){
        var r=new Rules(List.of(1,2,3),3,"BATCH",2,null,300,3600,8,15);
        var rows=new ArrayList<Trial>();
        for(int i=0;i<6;i++){
            int n=r.at(i);
            rows.add(trial("SEARCH",n,n==1?115:n==2?100:200,""));
        }
        rows.add(trial("BASELINE",3,200,""));
        assertEquals(new Next("VERIFY",1),Tuning.next(r,rows));
        rows.add(trial("VERIFY",1,115,""));
        assertEquals(1,Tuning.verdict(r,rows).winner());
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
        var constrained=new Rules(List.of(1,2),1,"BATCH",2,1,300,3600,6,5);
        var list=results(80);
        list.set(0,trial("SEARCH",1,2100,"DEADLINE"));
        assertNull(Tuning.verdict(constrained,list).winner());
        list.set(4,trial("BASELINE",1,2100,"DEADLINE"));
        var v=Tuning.verdict(constrained,list);
        assertEquals("BASELINE_LATE",v.reason());
        assertEquals(2,v.winner());
        assertNull(v.gain());
        assertNull(Tuning.verdict(rules,list).winner(),"No deadline configured");
        list.set(4,trial("BASELINE",1,2000,"DEADLINE"));
        assertNull(Tuning.verdict(constrained,list).winner(),"Delivery exactly at the deadline is on time");
        list.set(4,trial("BASELINE",1,2100,"DEADLINE"));
        list.set(3,trial("SEARCH",1,100,"FAILED"));
        assertNull(Tuning.verdict(constrained,list).winner());
    }

    @Test void missingOrContradictoryTimingCannotJustifyAVerdict(){
        var list=results(80);
        var t=list.getLast();
        for(var broken:List.of(t.finish(t.ended(),80L,81L,""),t.finish(t.started().minusMillis(1),80L,40L,""),
                t.finish(t.ended(),80L,40L,null))){
            list.set(5,broken);
            assertEquals("RETEST_FAILED",Tuning.verdict(rules,list).reason());
        }
        var constrained=new Rules(List.of(1,2),1,"BATCH",2,1,300,3600,6,5);
        list.set(4,trial("BASELINE",1,5000,"").finish(t.started().plusSeconds(5),5000L,1000L,""));
        list.set(5,trial("VERIFY",2,2000,""));
        assertEquals("RECOMMENDED",Tuning.verdict(constrained,list).reason());
        list.set(5,trial("VERIFY",2,2002,""));
        assertNull(Tuning.verdict(constrained,list).winner());
    }

    @Test void singleRoundBudgetStillAppliesWhenRecomputingHistory(){
        var constrained=new Rules(List.of(1,2),1,"CRITICAL",2,null,1,300,6,5);
        var list=results(80);
        list.set(4,trial("BASELINE",1,1000,""));
        assertEquals(2,Tuning.verdict(constrained,list).winner());
        list.set(4,trial("BASELINE",1,1001,""));
        assertEquals("RETEST_FAILED",Tuning.verdict(constrained,list).reason());
        list.set(0,trial("SEARCH",1,1001,""));
        assertEquals("ROUND_TIMEOUT",Tuning.table(constrained,list).getFirst().issue());
        assertNull(Tuning.verdict(constrained,list).winner());
    }

    @Test void loadDriftOrMissingSamplesPreventAdoption(){
        for(var load:List.of(ExperimentLoad.absent("TIMEOUT",Instant.EPOCH),
                new ExperimentLoad(Instant.EPOCH,0L,null,0L,0L,2L,""),
                new ExperimentLoad(Instant.EPOCH,0L,0L,0L,0L,2L,null),
                new ExperimentLoad(null,0L,0L,0L,0L,2L,""),
                new ExperimentLoad(Instant.EPOCH,1L,0L,512L,1L,2L,""))){
            var list=results(80);
            var t=list.getLast();
            list.set(5,new Trial("VERIFY",2,List.of(),load,t.started(),t.ended(),80L,40L,""));
            assertEquals("LOAD_CHANGED",Tuning.verdict(rules,list).reason());
            assertNull(Tuning.verdict(rules,list).winner());
        }
    }
}
