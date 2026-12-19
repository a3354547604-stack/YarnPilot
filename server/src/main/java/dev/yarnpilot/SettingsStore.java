package dev.yarnpilot;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Repository;

import dev.yarnpilot.Settings.Draft;
import dev.yarnpilot.Settings.Preferences;
import dev.yarnpilot.Settings.Profile;

@Repository
final class SettingsStore {
    private final String jdbcUrl;

    SettingsStore(@Value("${yarnpilot.data-dir}") Path directory) throws IOException, SQLException {
        var folder = Files.createDirectories(directory.toAbsolutePath().normalize());
        jdbcUrl = "jdbc:sqlite:" + folder.resolve("settings.sqlite").toUri().toASCIIString();
        initialize();
    }

    private Connection open() throws SQLException {
        return DriverManager.getConnection(jdbcUrl);
    }

    private void initialize() throws SQLException {
        try (var db = open(); var sql = db.createStatement()) {
            db.setAutoCommit(false);
            try {
                int version;
                try (var row = sql.executeQuery("PRAGMA user_version")) {
                    if (!row.next()) throw new SQLException("Missing schema version");
                    version = row.getInt(1);
                }
                if (version == 0) {
                    try (var row = sql.executeQuery("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1")) {
                        if (row.next()) throw new SQLException("Unrecognized database. Choose an empty data directory.");
                    }
                    sql.executeUpdate("""
                        CREATE TABLE ui_preferences (
                            slot INTEGER PRIMARY KEY CHECK(slot=1),
                            language TEXT NOT NULL CHECK(language IN ('zh','en')),
                            theme TEXT NOT NULL CHECK(theme IN ('light','dark'))
                        )
                        """);
                    sql.executeUpdate("INSERT INTO ui_preferences VALUES (1, 'zh', 'light')");
                    sql.executeUpdate("""
                        CREATE TABLE cluster_profile (
                            id TEXT PRIMARY KEY NOT NULL,
                            slot INTEGER UNIQUE NOT NULL CHECK(slot=1),
                            name TEXT NOT NULL,
                            rm_url TEXT NOT NULL
                        )
                        """);
                    sql.executeUpdate("PRAGMA user_version=1");
                } else if (version != 1) {
                    throw new SQLException("Unsupported settings schema version " + version);
                }
                db.commit();
            } catch (SQLException ex) {
                db.rollback();
                throw ex;
            }
        }
    }

    Preferences preferences() throws SQLException {
        try (var db = open(); var sql = db.createStatement();
             var row = sql.executeQuery("SELECT language,theme FROM ui_preferences WHERE slot=1")) {
            if (!row.next()) throw new SQLException("Missing preferences");
            return new Preferences(row.getString(1), row.getString(2)).validated();
        }
    }

    void save(Preferences value) throws SQLException {
        try (var db = open(); var sql = db.prepareStatement("UPDATE ui_preferences SET language=?,theme=? WHERE slot=1")) {
            sql.setString(1, value.language());
            sql.setString(2, value.theme());
            if (sql.executeUpdate() != 1) throw new SQLException("Missing preferences");
        }
    }

    Profile profile() throws SQLException {
        try (var db = open(); var sql = db.createStatement();
             var row = sql.executeQuery("SELECT id,name,rm_url FROM cluster_profile WHERE slot=1")) {
            return row.next() ? new Profile(row.getString(1), row.getString(2), row.getString(3)) : null;
        }
    }

    Profile save(Draft value) throws SQLException {
        try (var db = open(); var sql = db.prepareStatement("""
                INSERT INTO cluster_profile(id,slot,name,rm_url) VALUES (?,1,?,?)
                ON CONFLICT(slot) DO UPDATE SET
                    id=CASE WHEN rm_url=excluded.rm_url THEN id ELSE excluded.id END,
                    name=excluded.name,rm_url=excluded.rm_url
                RETURNING id
                """)) {
            sql.setString(1, UUID.randomUUID().toString());
            sql.setString(2, value.name());
            sql.setString(3, value.url());
            try (var row = sql.executeQuery()) {
                if (!row.next()) throw new SQLException("Missing profile");
                return new Profile(row.getString(1), value.name(), value.url());
            }
        }
    }

    void clear() throws SQLException {
        try (var db = open(); var sql = db.createStatement()) {
            sql.executeUpdate("DELETE FROM cluster_profile WHERE slot=1");
        }
    }
}
