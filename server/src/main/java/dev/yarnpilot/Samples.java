package dev.yarnpilot;

import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static dev.yarnpilot.WorkError.check;

final class Samples {
    static final Map<String,String> FORMATS = Map.of("wordcount","words","keywords","search","access","logs","sales","orders","daily","orders");
    record Spec(String kind,int rows,long seed) {}
    record Expected(int invalid, long units, long cents, List<String> lines) {}
    static byte[] generate(Spec spec) {
        check(spec.rows() >= 1 && spec.rows() <= 40000 && Math.abs((double)spec.seed()) <= 2147483647,"BAD_SIZE");
        var random = new Random(spec.seed());
        String[] queries={"USB cable","laptop-case","USB Hub","book","Laptop 14","audio cable"};
        String[] codes={"200","200","200","301","404","503"};
        String[] items={"Books","Audio","Office","Food","Home"};
        var output = new StringBuilder();
        for(int i=1; i<=spec.rows(); i++){
            String line = switch(spec.kind()) {
                case "search" -> queries[random.nextInt(queries.length)];
                case "logs" -> i%17==0?"malformed":String.format(Locale.ROOT,"09:%02d:%02d %s /p/%d",
                    i/60%60,i%60,codes[random.nextInt(codes.length)],random.nextInt(500));
                case "orders" -> String.format(Locale.ROOT,"A%d,2026-01-%02d,%s,%s",
                    i,1+random.nextInt(28),items[random.nextInt(items.length)],
                    i%19==0?"bad":String.valueOf(1+random.nextInt(50000)));
                default -> throw new WorkError("BAD_FORMAT");
            };
            output.append(line).append('\n');
        }
        return output.toString().getBytes(UTF_8);
    }

    // Only the selected template participates in admission, never in file storage.
    static Expected verified(String template,String text){
        check(template!=null && FORMATS.containsKey(template),"BAD_FORMAT");
        var result=aggregate(template,text);
        check(!result.lines.isEmpty(),"INVALID_INPUT");
        return result;
    }

    static Map<String,Expected> expected(String kind, String input) {
        var results = new TreeMap<String,Expected>();
        FORMATS.forEach((job,format)->{
            if (format.equals(kind)) results.put(job,aggregate(job,input));
        });
        return results;
    }

    private static Expected aggregate(String job,String input) {
        var counts = new TreeMap<String,long[]>();
        int bad=0;
        long total=0, amount=0;
        for (var it=input.lines().iterator(); it.hasNext();) {
            String line=it.next();
            if (job.equals("wordcount") || job.equals("keywords")) {
                var tokens=job.equals("keywords")?line.toLowerCase(Locale.ROOT).split("[^a-z0-9]+"):line.split("\\s+");
                for (String word:tokens) if (!word.isEmpty()) {
                    check(word.length()<=128,"INVALID_INPUT");
                    counts.computeIfAbsent(word,k->new long[2])[0]++;
                    check(counts.size()<=4000,"TOO_MANY_GROUPS");
                    total++;
                }
            } else if (job.equals("access")) {
                if (!line.matches("[0-9]{2}:[0-9]{2}:[0-9]{2} [1-5][0-9]{2} /[^ ]*")) { bad++; continue; }
                counts.computeIfAbsent(line.substring(9,12),k->new long[2])[0]++;
                total++;
            } else {
                String[] fields=line.split(",",-1);
                if(fields.length!=4 || !fields[0].matches("[a-zA-Z0-9_-]+") || !fields[2].matches("[a-zA-Z0-9_-]+")
                    || !fields[1].matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || !fields[3].matches("[0-9]{1,12}")) {
                    bad++;continue;
                }
                long cents=Long.parseLong(fields[3]);
                var row=counts.computeIfAbsent(fields[job.equals("sales")?2:1], k->new long[2]);
                row[0]++; row[1]+=cents; amount+=cents; total++;
            }
            check(counts.size()<=4000,"TOO_MANY_GROUPS");
        }
        check(amount<=9007199254740991L,"INVALID_INPUT");
        var lines=new ArrayList<String>();
        boolean sales=job.equals("sales")||job.equals("daily");
        counts.forEach((key,value)->lines.add(key+"\t"+value[0]+(sales?"\t"+value[1]:"")));
        check(String.join("\n",lines).getBytes(UTF_8).length < 1048576,"OUTPUT_SIZE");
        return new Expected(bad,total,amount,lines);
    }
}
