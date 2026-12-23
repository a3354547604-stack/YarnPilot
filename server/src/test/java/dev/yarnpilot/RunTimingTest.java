package dev.yarnpilot;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class RunTimingTest {
    private Jobs.App app(long start, Long launch, long end) {
        return new Jobs.App("app"+start,"FINISHED","SUCCEEDED",start,end,100,launch);
    }

    private RunTiming.Summary summary(Jobs.App... apps) {
        return RunTiming.summarize(new Jobs.Run(null,"SUCCEEDED",false,
            Instant.ofEpochMilli(100),Instant.ofEpochMilli(1000),List.of(apps),"","",List.of()));
    }

    @Test void concurrentApplicationsHaveOneWallClock() {
        var t=summary(app(400,500L,750),app(200,420L,600),app(850,900L,950));
        assertEquals(900L,t.elapsedMs());
        assertEquals(650L,t.yarnMs());
        assertEquals(250L,t.outsideMs());
        assertEquals(350L,t.launchWaitMs());
    }

    @Test void oldRunsDoNotInventMeasurements() {
        var t=summary(app(200,null,500));
        assertEquals(300L,t.yarnMs());
        assertNull(t.launchWaitMs());
        assertNull(t.trace());
        assertNull(summary().yarnMs());
        assertNull(summary().outsideMs());
    }

    @Test void skewAndIncompleteIntervalsCannotProduceResiduals() {
        assertNull(summary(app(99,120L,500)).outsideMs());
        assertNull(summary(app(120,130L,1100)).outsideMs());
        assertNull(summary(app(120,130L,0)).yarnMs());
        assertNull(summary(app(120,510L,500)).launchWaitMs());
        assertNull(summary(app(120,130L,500),app(0,null,500)).yarnMs());
    }

    @Test void receiptAcceptsOnlyKnownDurationsAndBoundsHistory() {
        var t=RunTiming.Trace.empty().receipt(new String[]{"Map=99","","","pre=-2","read=0",
            "submit=13","engine=1234567890123","command=9","Map=2"}).with("dispatch",-4);
        assertEquals(java.util.Map.of("read",0L,"submit",13L,"Map",2L),t.stages());
        t=t.note("QUEUED","").note("QUEUED","");
        assertEquals(1,t.events().size());
        for(int i=0;i<40;i++)t=t.note("WAITING","issue"+i);
        assertEquals(32,t.events().size());
        assertEquals("QUEUED",t.events().getFirst().state());
        assertEquals("issue39",t.events().getLast().issue());
    }
}
