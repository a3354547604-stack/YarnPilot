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
        double score(double elapsed,Number critical){return "BATCH".equals(goal)?elapsed:critical.doubleValue();}
    }

    record Trial(String phase,int limit,List<String> ids,ExperimentLoad load,Instant started,Instant ended,
                 Long elapsedMs,Long criticalMs,String issue) {
        Trial finish(Instant end,Long elapsed,Long critical,String reason){
            return new Trial(phase,limit,ids,load,started,end,elapsed,critical,reason);
        }
        private boolean timed(){
            return started!=null && ended!=null && !ended.isBefore(started) && elapsedMs!=null && elapsedMs>0 &&
                (criticalMs==null || (criticalMs>0 && criticalMs<=elapsedMs));
        }
        boolean valid(){return "".equals(issue) && timed();}

        // Recheck stored evidence before using it for ranking or adoption.
        String exclusion(Rules r){
            if(issue==null)return "INVALID_TIME";
            if(!issue.isEmpty() && !"DEADLINE".equals(issue))return issue;
            if(!timed() || (criticalMs==null && ("CRITICAL".equals(r.goal) || r.deadlineSeconds!=null)))return "INVALID_TIME";
            if(elapsedMs>r.timeoutSeconds*1000L)return "ROUND_TIMEOUT";
            boolean late=r.deadlineSeconds!=null && criticalMs>r.deadlineSeconds*1000L;
            if(late != "DEADLINE".equals(issue))return "INVALID_TIME";
            return issue;
        }
    }
    record Candidate(int limit,int count,Double elapsedMs,Double criticalMs,String issue) {
        boolean valid(){return issue.isEmpty();}
        double score(Rules r){return r.score(elapsedMs,criticalMs);}
    }
    record Verdict(String reason,Integer winner,Double gain,Double retestGain) {}
    record Next(String phase,int limit) {}

    static boolean invalidInput(String issue){
        return "INPUT_CHANGED".equals(issue) || "INPUT_MISSING".equals(issue) || "INPUT_UNVERIFIED".equals(issue);
    }
    static boolean invalidInputs(List<Trial> trials){
        return trials.stream().anyMatch(t->invalidInput(t.issue));
    }

    static List<Candidate> table(Rules rules,List<Trial> trials){
        if(invalidInputs(trials))return List.of();
        return rules.candidates.stream().map(limit->{
            var rows=trials.stream().filter(t->"SEARCH".equals(t.phase) && limit==t.limit && t.ended!=null).toList();
            String issue=rows.stream().map(t->t.exclusion(rules)).filter(reason->!reason.isEmpty())
                .findFirst().orElse(rows.size()!=rules.repeats?"PENDING":"");
            return new Candidate(limit,rows.size(),
                Experiments.median(rows.stream().map(Trial::elapsedMs).toList()),
                Experiments.median(rows.stream().map(Trial::criticalMs).toList()),issue);
        }).toList();
    }

    static Candidate fastest(Rules r,List<Candidate> table) {
        var ok=table.stream().filter(Candidate::valid).toList();
        double min=ok.stream().mapToDouble(c->c.score(r)).min().orElse(0);
        // Medians are whole or half milliseconds. Keep the inclusive boundary exact.
        return ok.stream().filter(c->(c.score(r)-min)*100<=min*r.thresholdPercent)
            .min(Comparator.comparingInt(Candidate::limit)).orElse(null);
    }

    // Rotate the starting slot on each repetition. Reserve two independent verification rounds.
    static Next next(Rules r,List<Trial> trials){
        if(invalidInputs(trials))return null;
        int index=trials.size();
        if(index<r.planned()-2)return new Next("SEARCH",r.at(index));
        var first=fastest(r,table(r,trials));
        if(first==null || index>=r.planned())return null;
        return index==r.planned()-2?new Next("BASELINE",r.baseline):new Next("VERIFY",first.limit);
    }

    private static boolean measured(ExperimentLoad load){
        return load!=null && load.at()!=null && "".equals(load.reason()) &&
            load.activeNodes()!=null && load.activeNodes()>0 &&
            load.running()!=null && load.running()>=0 && load.pending()!=null && load.pending()>=0 &&
            load.allocatedMB()!=null && load.allocatedMB()>=0 && load.vcores()!=null && load.vcores()>=0;
    }

    static Verdict verdict(Rules r,List<Trial> trials){
        if(invalidInputs(trials))return new Verdict("INPUT_CHANGED",null,null,null);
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
                best.limit!=after.limit||!after.exclusion(r).isEmpty())return new Verdict("RETEST_FAILED",null,null,null);
        // Only compare under the same observed starting conditions.
        var loads=trials.stream().filter(t->t.limit==best.limit || t.limit==r.baseline).map(Trial::load).toList();
        if(!loads.stream().allMatch(Tuning::measured) || !"MATCHED".equals(ExperimentLoad.compare(loads)))
            return new Verdict("LOAD_CHANGED",null,null,null);
        if(!base.valid()){
            if(!"DEADLINE".equals(base.issue) || !"DEADLINE".equals(before.exclusion(r)) ||
                trials.stream().filter(t->t.limit==r.baseline).map(t->t.exclusion(r))
                    .anyMatch(reason->!reason.isEmpty() && !"DEADLINE".equals(reason)))
                return new Verdict("UNSTABLE_BASELINE",null,null,null);
            return new Verdict("BASELINE_LATE",best.limit,null,null);
        }
        if(!before.exclusion(r).isEmpty())return new Verdict("RETEST_FAILED",null,null,null);
        if(best.limit==r.baseline)return new Verdict("KEEP_BASELINE",null,null,null);
        double a=base.score(r), b=best.score(r);
        double x=r.score(before.elapsedMs,before.criticalMs), y=r.score(after.elapsedMs,after.criticalMs);
        double gain=(a-b)/a, retest=(x-y)/x;
        if((a-b)*100<=a*r.thresholdPercent || (x-y)*100<=x*r.thresholdPercent)
            return new Verdict("NO_GAIN",null,gain,retest);
        return new Verdict("RECOMMENDED",best.limit,gain,retest);
    }
}
