package dev.yarnpilot;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import java.sql.*;
import java.util.*;
import java.io.IOException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Repository;

// Separated from settings.sqlite so that upgrading and rolling back leave v0.1 preferences intact.
@Repository
final class WorkStore {
    private final String db;
    final Path staging;
    private final ObjectMapper json;

    WorkStore(@Value("${yarnpilot.data-dir}") Path directory, ObjectMapper mapper) throws Exception {
        json = mapper;
        staging=directory.toAbsolutePath().normalize().resolve("uploads");
        db = "jdbc:sqlite:" + Files.createDirectories(directory.toAbsolutePath()).resolve("work.sqlite").toUri();
        try (var c = DriverManager.getConnection(db); var sql = c.createStatement()) {
            sql.executeUpdate("""
                CREATE TABLE IF NOT EXISTS records (
                kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(kind,id))
                """);
            sql.executeUpdate("CREATE INDEX IF NOT EXISTS files_by_path ON records(json_extract(data,'$.scope'),json_extract(data,'$.name')) WHERE kind='file'");
            sql.executeUpdate("CREATE INDEX IF NOT EXISTS runs_by_output ON records(json_extract(data,'$.plan.output')) WHERE kind='run'");
            sql.executeUpdate("CREATE INDEX IF NOT EXISTS runs_by_workspace ON records(json_extract(data,'$.plan.binding.profile'),json_extract(data,'$.plan.binding.fs'),json_extract(data,'$.plan.binding.target.root'),json_extract(data,'$.plan.binding.actor')) WHERE kind='run'");
        }
    }

    synchronized List<Datasets.Data> pageRecords(String scope,List<String> names){
        if(names.isEmpty())return List.of();
        String slots=String.join(",",Collections.nCopies(names.size(),"?"));
        String sql="SELECT data FROM records WHERE kind='file' AND json_extract(data,'$.scope')=? "+
            "AND json_extract(data,'$.name') IN ("+slots+") UNION ALL SELECT data FROM records "+
            "WHERE kind='dataset' AND id IN ("+slots+")";
        try(var c=DriverManager.getConnection(db);var s=c.prepareStatement(sql)){
            s.setString(1,scope);
            int i=2;
            for(String name:names)s.setString(i++,name);
            for(String name:names)s.setString(i++,name);
            var result=new ArrayList<Datasets.Data>();
            try(var rows=s.executeQuery()){
                while(rows.next()){
                    var d=json.readValue(rows.getString(1),Datasets.Data.class);
                    if(!d.deleted())result.add(d);
                }
            }
            return result;
        }catch(IOException|SQLException ex){throw new WorkError("WORK_STORAGE");}
    }

    void accept(String id, String input, Jobs.Run run) {
        insert("run",id,run,Map.of(id,input));
    }

    synchronized void requireIdle() {
        try (var c = DriverManager.getConnection(db); var s=c.createStatement();
             var row=s.executeQuery("""
                 SELECT 1 FROM records WHERE (kind='experiment' OR
                   (kind='optimization' AND json_extract(data,'$.started') IS NOT NULL))
                   AND json_extract(data,'$.ended') IS NULL LIMIT 1
                 """)) {
            WorkError.check(!row.next(),"EXPERIMENT_ACTIVE");
        } catch (SQLException ex) { throw new WorkError("WORK_STORAGE"); }
    }

    synchronized Optional<Optimizations.Search> activeSearch() {
        try (var c=DriverManager.getConnection(db); var s=c.createStatement();
             var row=s.executeQuery("""
                SELECT data FROM records WHERE kind='optimization' AND json_extract(data,'$.started') IS NOT NULL
                AND json_extract(data,'$.ended') IS NULL LIMIT 1
                """)) {
            return row.next()?Optional.of(json.readValue(row.getString(1),Optimizations.Search.class)):Optional.empty();
        } catch (IOException | SQLException ex) { throw new WorkError("WORK_STORAGE"); }
    }

    // The caller keeps the store lock through the profile/binding update or search admission.
    // A disconnected profile from an older release cannot block the current workspace.
    synchronized void requireWorkspaceIdle(String profile) {
        requireIdle();
        if (profile==null) return;
        try (var c=DriverManager.getConnection(db); var s=c.prepareStatement("""
                SELECT 1 FROM records WHERE kind='run' AND json_extract(data,'$.ended') IS NULL
                AND json_extract(data,'$.plan.binding.profile')=? LIMIT 1
                """)) {
            s.setString(1,profile);
            try (var row=s.executeQuery()) {
                WorkError.check(!row.next(),"RUN_ACTIVE");
            }
        } catch (SQLException ex) { throw new WorkError("WORK_STORAGE"); }
    }

    // After a crash the first job refresh can precede the experiment scheduler.
    synchronized boolean haltedExperimentOwns(String run) {
        try (var c=DriverManager.getConnection(db); var s=c.createStatement();
             var rows=s.executeQuery("""
                SELECT p.data FROM records e JOIN records p ON p.id=e.id AND p.kind='plan'
                WHERE e.kind='experiment' AND json_extract(e.data,'$.ended') IS NULL
                AND json_extract(e.data,'$.state') IN ('STOPPING','DRAINING')
                """)) {
            while (rows.next()) {
                var plan=json.readValue(rows.getString(1),Experiments.Plan.class);
                for (var slot:plan.slots()) {
                    if (run.equals(slot.serial()) || run.equals(slot.parallel()) ||
                        slot.additional()!=null && slot.additional().contains(run)) return true;
                }
            }
            return false;
        } catch (IOException | SQLException ex) { throw new WorkError("WORK_STORAGE"); }
    }

    synchronized void disableClient(String profile) {
        requireWorkspaceIdle(profile);
        try (var c=DriverManager.getConnection(db); var s=c.createStatement()) {
            int changed=s.executeUpdate("""
                DELETE FROM records WHERE kind='binding' AND id='active'
                """);
            WorkError.check(changed==1,"SETUP_REQUIRED");
        } catch (SQLException ex) { throw new WorkError("WORK_STORAGE"); }
    }

    // A batch must protect even the inputs waiting for a later slot.
    synchronized void insert(String kind, String id, Object value, Map<String,String> references) {
        try (var c = DriverManager.getConnection(db);
             var stmt = c.prepareStatement("INSERT INTO records(kind,id,data) VALUES(?,?,?)")) {
            c.setAutoCommit(false);
            try {
                stmt.setString(1, "reference");
                for (var entry: references.entrySet()) {
                    stmt.setString(2, entry.getKey());
                    stmt.setString(3, json.writeValueAsString(entry.getValue()));
                    stmt.executeUpdate();
                }
                stmt.setString(1, kind);
                stmt.setString(2, id);
                stmt.setString(3, json.writeValueAsString(value));
                stmt.executeUpdate();
                c.commit();
            } catch (IOException | SQLException failure) {
                c.rollback();
                throw failure;
            }
        } catch (IOException | SQLException failure) {
            throw new WorkError("WORK_STORAGE");
        }
    }

    record Entry(String kind,String id,Object value) {}
    synchronized void save(String kind, String id, Object value) {
        commit(new Entry(kind,id,value));
    }

    synchronized void commit(Entry... entries) {
        try (var c = DriverManager.getConnection(db); var s = c.prepareStatement("""
                INSERT INTO records VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data
                """)) {
            c.setAutoCommit(false);
            for(var entry:entries){
                s.setString(1,entry.kind());
                s.setString(2,entry.id());
                s.setString(3,json.writeValueAsString(entry.value()));
                s.executeUpdate();
            }
            c.commit();
        } catch (IOException | SQLException ex) {
            throw new WorkError("WORK_STORAGE");
        }
    }

    synchronized <T> Optional<T> get(String kind,String id,Class<T> type) {
        try (var c=DriverManager.getConnection(db);
             var s=c.prepareStatement("SELECT data FROM records WHERE kind=? AND id=?")) {
            s.setString(1,kind);
            s.setString(2,id);
            try(var rows=s.executeQuery()) {
                return rows.next()?Optional.of(json.readValue(rows.getString(1),type)):Optional.empty();
            }
        } catch (IOException | SQLException ex) {
            throw new WorkError("WORK_STORAGE");
        }
    }

    synchronized <T> List<T> list(String kind, Class<T> type) {
        return recent(kind,type,-1);
    }

    synchronized void finishStage(String name){
        try(var c=DriverManager.getConnection(db);var s=c.prepareStatement(
                "DELETE FROM records WHERE kind='upload_stage' AND id=?")){
            s.setString(1,name);
            s.executeUpdate();
        }catch(SQLException ex){throw new WorkError("WORK_STORAGE");}
    }

    synchronized List<Jobs.Run> protectedRuns(String key){
        try(var c=DriverManager.getConnection(db);var s=c.prepareStatement("""
            SELECT data FROM records WHERE kind='run' AND json_extract(data,'$.plan.protection')=?
            """)){
            s.setString(1,key);
            var runs=new ArrayList<Jobs.Run>();
            try(var rows=s.executeQuery()){
                while(rows.next())runs.add(json.readValue(rows.getString(1),Jobs.Run.class));
            }
            return runs;
        }catch(IOException|SQLException ex){throw new WorkError("WORK_STORAGE");}
    }

    // Inventory needs no logs, credentials, expected rows or output payloads.
    record Output(String id,String name,String template,String path,String batch,String state,boolean ended){}
    synchronized List<Output> inventoryRuns(WorkSpace.Binding b){
        try(var c=DriverManager.getConnection(db);var s=c.prepareStatement("""
            SELECT id,json_extract(data,'$.plan.draft.name'),json_extract(data,'$.plan.draft.template'),
                   json_extract(data,'$.plan.output'),json_extract(data,'$.plan.protection'),
                   json_extract(data,'$.state'),json_extract(data,'$.ended') IS NOT NULL
            FROM records WHERE kind='run'
              AND json_extract(data,'$.plan.binding.profile')=?
              AND json_extract(data,'$.plan.binding.fs')=?
              AND json_extract(data,'$.plan.binding.target.root')=?
              AND json_extract(data,'$.plan.binding.actor')=?
            ORDER BY rowid DESC LIMIT 501
            """)){
            s.setString(1,b.profile());s.setString(2,b.fs());s.setString(3,b.target().root());s.setString(4,b.actor());
            var out=new ArrayList<Output>();
            try(var r=s.executeQuery()){
                while(r.next())out.add(new Output(r.getString(1),r.getString(2),r.getString(3),
                    r.getString(4),r.getString(5),r.getString(6),r.getBoolean(7)));
            }
            return out;
        }catch(SQLException ex){throw new WorkError("WORK_STORAGE");}
    }

    synchronized <T> List<T> inventoryRecords(String kind,Class<T> type,String storage){
        String clause=switch(kind){
            case "upload_stage" -> "json_extract(data,'$.storage')=?";
            case "execution_input" -> "json_extract(data,'$.storage')=? AND json_extract(data,'$.state')!='RELEASED'";
            case "file_operation" -> "json_extract(data,'$.after.scope')=? AND json_extract(data,'$.status') IN ('PENDING','CHECK')";
            default -> throw new IllegalArgumentException(kind);
        };
        try(var c=DriverManager.getConnection(db);var s=c.prepareStatement(
                "SELECT data FROM records WHERE kind=? AND "+clause+" ORDER BY rowid DESC LIMIT 501")){
            s.setString(1,kind);s.setString(2,storage);
            var rows=new ArrayList<T>();
            try(var r=s.executeQuery()){
                while(r.next())rows.add(json.readValue(r.getString(1),type));
            }
            return rows;
        }catch(IOException|SQLException ex){throw new WorkError("WORK_STORAGE");}
    }

    synchronized Optional<Jobs.Run> outputOwner(String directory,String storage) {
        try (var c=DriverManager.getConnection(db);var s=c.prepareStatement("""
                SELECT data FROM records WHERE kind='run' AND json_extract(data,'$.plan.output')=?
                """)){
            s.setString(1,directory);
            try(var rows=s.executeQuery()){
                while(rows.next()){
                    var run=json.readValue(rows.getString(1),Jobs.Run.class);
                    if(run.plan().binding().storage().equals(storage))return Optional.of(run);
                }
                return Optional.empty();
            }
        }catch(IOException | SQLException ex){
            throw new WorkError("WORK_STORAGE");
        }
    }

    synchronized <T> List<T> pending(String kind,Class<T> type) {
        String condition=switch(kind){
            case "upload_stage" -> " AND json_extract(data,'$.status')='WRITING'";
            case "execution_input" -> " AND json_extract(data,'$.state') NOT IN ('RELEASED','CHECK')";
            case "file_operation" -> " AND json_extract(data,'$.status') IN ('PENDING','CHECK')";
            default -> throw new IllegalArgumentException(kind);
        };
        return select(kind,type,-1,condition);
    }

    synchronized <T> List<T> recent(String kind, Class<T> type, int limit) {
        return select(kind,type,limit,"");
    }

    private <T> List<T> select(String kind,Class<T> type,int limit,String condition) {
        try (var c = DriverManager.getConnection(db);
             var s = c.prepareStatement("SELECT data FROM records WHERE kind=?"+condition+" ORDER BY rowid DESC LIMIT ?")) {
            s.setString(1, kind);
            s.setInt(2,limit);
            List<T> entries = new ArrayList<>();
            try (var rows = s.executeQuery()) {
                while (rows.next()) entries.add(json.readValue(rows.getString(1),type));
            }
            return entries;
        } catch (IOException | SQLException ex) {
            throw new WorkError("WORK_STORAGE");
        }
    }
}
