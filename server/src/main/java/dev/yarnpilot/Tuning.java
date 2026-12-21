package dev.yarnpilot;

import java.time.Instant;
import java.util.*;
import static dev.yarnpilot.WorkError.check;

// Pure scheduling and decision rules. The controller alone can enqueue jobs.
final class Tuning {
    record Rules(List<Integer> candidates,int baseline,String goal,int repeats,Integer deadlineSeconds,
                 int timeoutSeconds,int totalSeconds,int maxRounds,int thresholdPercent) {
        void validate(int tasks) {
            check(candidates!=null && candidates.size()>=2 && candidates.size()<=tasks &&
                    candidates.stream().allMatch(x->x!=null && x>=1 && x<=tasks) &&
                    new HashSet<>(candidates).size()==candidates.size() && candidates.contains(baseline),"BAD_CANDIDATES");
            check("BATCH".equals(goal) || "CRITICAL".equals(goal),"BAD_SEARCH");
            check(repeats>=2 && repeats<=5 && thresholdPercent>=0 && thresholdPercent<=50 &&
                    timeoutSeconds>=1 && timeoutSeconds<=86400 && totalSeconds>=1 && totalSeconds<=604800 &&
                    maxRounds>=1 && maxRounds<=planned(),"BAD_SEARCH");
            check(deadlineSeconds==null || deadlineSeconds>0 && deadlineSeconds<=86400,"BAD_DEADLINE");
        }
        int planned(){return repeats*candidates.size()+2;}
        int at(int round){
            int n=candidates.size();
            return candidates.get((round+round/n)%n);
        }
        double score(double elapsed,double critical){return "BATCH".equals(goal)?elapsed:critical;}
    }

    record Trial(String phase,int limit,List<String> ids,ExperimentLoad load,Instant started,Instant ended,
                 Long elapsedMs,Long criticalMs,String issue) {
        Trial finish(Instant end,Long elapsed,Long critical,String reason){
            return new Trial(phase,limit,ids,load,started,end,elapsed,critical,reason);
        }
        boolean valid(){return ended!=null && issue.isEmpty() && elapsedMs!=null && elapsedMs>0 &&
                criticalMs!=null && criticalMs>0;}
    }
    record Candidate(int limit,int count,Double elapsedMs,Double criticalMs,String issue) {
        boolean valid(){return issue.isEmpty();}
        double score(Rules r){return r.score(elapsedMs,criticalMs);}
    }
    record Verdict(String reason,Integer winner,Double gain,Double retestGain) {}
    record Next(String phase,int limit) {}

    static List<Candidate> table(Rules rules,List<Trial> trials){
        return rules.candidates.stream().map(limit->{
            var rows=trials.stream().filter(t->"SEARCH".equals(t.phase) && limit==t.limit && t.ended!=null).toList();
            String issue=rows.stream().filter(t->!t.valid()).map(t->t.issue.isEmpty()?"INVALID_TIME":t.issue)
                .findFirst().orElse(rows.size()!=rules.repeats?"PENDING":"");
            return new Candidate(limit,rows.size(),
                Experiments.median(rows.stream().map(Trial::elapsedMs).toList()),
                Experiments.median(rows.stream().map(Trial::criticalMs).toList()),issue);
        }).toList();
    }

    static Candidate fastest(Rules r,List<Candidate> table) {
        var ok=table.stream().filter(Candidate::valid).toList();
        double min=ok.stream().mapToDouble(c->c.score(r)).min().orElse(0);
        return ok.stream().filter(c->c.score(r)<=min*(1+r.thresholdPercent/100.0))
            .min(Comparator.comparingInt(Candidate::limit)).orElse(null);
    }

    // Rotate the starting slot on each repetition. Reserve two independent verification rounds.
    static Next next(Rules r,List<Trial> trials){
        int index=trials.size();
        if(index<r.planned()-2)return new Next("SEARCH",r.at(index));
        var first=fastest(r,table(r,trials));
        if(first==null || index>=r.planned())return null;
        return index==r.planned()-2?new Next("BASELINE",r.baseline):new Next("VERIFY",first.limit);
    }

    static Verdict verdict(Rules r,List<Trial> trials){
        var table=table(r,trials);
        if(table.stream().anyMatch(c->c.count!=r.repeats))return new Verdict("INCOMPLETE",null,null,null);
        var best=fastest(r,table);
        if(best==null)return new Verdict("NO_CANDIDATE",null,null,null);
        if(trials.size()!=r.planned() || trials.getLast().ended==null)
            return new Verdict("AWAIT_RETEST",null,null,null);
        var before=trials.get(r.planned()-2);
        var after=trials.getLast();
        var base=table.stream().filter(c->c.limit==r.baseline).findFirst().orElseThrow();
        if(!"BASELINE".equals(before.phase)||before.limit!=r.baseline||!"VERIFY".equals(after.phase)||
                best.limit!=after.limit||!after.valid())return new Verdict("RETEST_FAILED",null,null,null);
        // Only compare under the same observed starting conditions.
        var loads=trials.stream().filter(t->t.limit==best.limit || t.limit==r.baseline).map(Trial::load).toList();
        if(!"MATCHED".equals(ExperimentLoad.compare(loads)))return new Verdict("LOAD_CHANGED",null,null,null);
        if(!base.valid()){
            if(!"DEADLINE".equals(base.issue) || !"DEADLINE".equals(before.issue) ||
                trials.stream().anyMatch(t->t.limit==r.baseline && !t.valid() && !"DEADLINE".equals(t.issue)))
                return new Verdict("UNSTABLE_BASELINE",null,null,null);
            return new Verdict("BASELINE_LATE",best.limit,null,null);
        }
        if(!before.valid())return new Verdict("RETEST_FAILED",null,null,null);
        if(best.limit==r.baseline)return new Verdict("KEEP_BASELINE",null,null,null);
        double a=base.score(r), b=best.score(r);
        double x=r.score(before.elapsedMs,before.criticalMs), y=r.score(after.elapsedMs,after.criticalMs);
        double gain=(a-b)/a, retest=(x-y)/x;
        if((a-b)*100<=a*r.thresholdPercent || (x-y)*100<=x*r.thresholdPercent)
            return new Verdict("NO_GAIN",null,gain,retest);
        return new Verdict("RECOMMENDED",best.limit,gain,retest);
    }
}
