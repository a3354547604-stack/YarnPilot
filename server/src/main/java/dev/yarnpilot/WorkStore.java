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
    private final ObjectMapper json;

    WorkStore(@Value("${yarnpilot.data-dir}") Path directory, ObjectMapper mapper) throws Exception {
        json = mapper;
        db = "jdbc:sqlite:" + Files.createDirectories(directory.toAbsolutePath()).resolve("work.sqlite").toUri();
        try (var c = DriverManager.getConnection(db); var sql = c.createStatement()) {
            sql.executeUpdate("""
                CREATE TABLE IF NOT EXISTS records (
                kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(kind,id))
                """);
        }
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

    synchronized void disableClient() {
        requireIdle();
        try (var c=DriverManager.getConnection(db); var s=c.createStatement()) {
            int changed=s.executeUpdate("""
                DELETE FROM records WHERE kind='binding' AND id='active'
                AND NOT EXISTS (SELECT 1 FROM records WHERE kind='run' AND json_extract(data,'$.ended') IS NULL)
                """);
            WorkError.check(changed==1,"RUN_ACTIVE");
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

    synchronized void save(String kind, String id, Object value) {
        try (var c = DriverManager.getConnection(db); var s = c.prepareStatement("""
                INSERT INTO records VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data
                """)) {
            s.setString(1, kind);
            s.setString(2, id);
            s.setString(3, json.writeValueAsString(value));
            s.executeUpdate();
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

    synchronized <T> List<T> recent(String kind, Class<T> type, int limit) {
        try (var c = DriverManager.getConnection(db);
             var s = c.prepareStatement("SELECT data FROM records WHERE kind=? ORDER BY rowid DESC LIMIT ?")) {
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
