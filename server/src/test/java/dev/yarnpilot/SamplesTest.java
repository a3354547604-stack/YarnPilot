package dev.yarnpilot;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;
import java.util.List;
import org.junit.jupiter.api.Test;

class SamplesTest {
    @Test void querySplitterAndLogAccounting() {
        var words = Samples.expected("search", "USB-cable 14!\nusb hub\n").get("keywords");
        assertEquals(5, words.units());
        assertEquals(List.of("14\t1","cable\t1","hub\t1","usb\t2"), words.lines());
        var rows = Samples.expected("logs", "11:10:10 200 /\nmissing\n12:12:00 404 /404\n").get("access");
        assertEquals(3, rows.units() + rows.invalid());
        assertEquals(1, rows.invalid());
        assertEquals(List.of("200\t1","404\t1"), rows.lines());
    }

    @Test void sameSeedReproducesDigestAndOrderTotals() {
        var spec = new Samples.Spec("orders",120,42);
        var bytes = Samples.generate(spec);
        assertArrayEquals(bytes, Samples.generate(spec));
        assertNotEquals(Datasets.sha(bytes), Datasets.sha(Samples.generate(new Samples.Spec("orders",120,43))));
        var results = Samples.expected("orders", new String(bytes, UTF_8));
        for (String task : List.of("sales","daily")) {
            var output = results.get(task);
            assertEquals(6,output.invalid());
            assertEquals(114,output.units());
            assertEquals(2739326,output.cents());
        }
    }

    @Test void bothOrderJobsRejectExtraFieldsAndNonIntegralAmounts() {
        var results = Samples.expected("orders", """
            A,2026-01-01,Books,99
            B,2026-01-01,Books,1
            C,2026-01-02,Books,5.0
            D,2026-01-02,Audio,-2
            E,2026-01-02,Audio,90,extra
            """);
        assertEquals(List.of("Books\t2\t100"), results.get("sales").lines());
        assertEquals(List.of("2026-01-01\t2\t100"), results.get("daily").lines());
        assertEquals(3,results.get("daily").invalid());
    }

    @Test void workspaceAllowsOnlyPublishedDirectories() {
        assertNull(Datasets.relative(""));
        assertEquals("outputs/订单 A",Datasets.relative("outputs/订单 A"));
        assertEquals("runs/abc/output",Datasets.relative("runs/abc/output"));
        for (var path : List.of("..", "/user","inputs/..","inputs/xx;pwd","inputs//a","inputs/ a",".temp/uploads",".incoming-x")) {
            assertThrows(WorkError.class,()->Datasets.relative(path));
        }
    }

    @Test void sizeAndTokenBounds() {
        assertThrows(WorkError.class,()->Samples.generate(new Samples.Spec("logs",40001,0)));
        assertThrows(WorkError.class,()->Samples.generate(new Samples.Spec("logs",0,0)));
        assertThrows(WorkError.class,()->Samples.expected("words","a".repeat(129)));
    }
}
