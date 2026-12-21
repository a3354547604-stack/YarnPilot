package dev.yarnpilot;

import java.sql.SQLException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import dev.yarnpilot.Settings.*;

@RestController
@RequestMapping("/api/v1/settings")
final class SettingsController {
    private final SettingsStore store;
    private final WorkStore work;
    private final ResourceManager resource;
    private volatile ConnectionState current;

    SettingsController(SettingsStore store, ResourceManager resource, WorkStore work) throws SQLException {
        this.store = store;
        this.work = work;
        this.resource = resource;
        var saved = store.profile();
        current = saved == null ? new ConnectionState(null, null)
            : new ConnectionState(saved, resource.check(new Draft(saved.name(), saved.url()).validated()));
    }

    ConnectionState current() { return current; }

    @GetMapping
    View settings() throws SQLException {
        var state = current;
        return new View(store.preferences(), state.connection(), state.check());
    }

    @PutMapping(value = "/preferences", consumes = "application/json")
    Preferences preferences(@RequestBody Preferences value) throws SQLException {
        store.save(value.validated());
        return value;
    }

    @PostMapping(value = "/connection/checks", consumes = "application/json")
    ResourceManager.Check test(@RequestBody Draft draft) {
        return resource.check(draft.validated());
    }

    @PutMapping(value = "/connection", consumes = "application/json")
    synchronized ConnectionState save(@RequestBody Draft input) throws SQLException {
        var draft = input.validated();
        var check = resource.check(draft);
        synchronized(work) {
            var previous=current.connection();
            if (previous==null || !previous.url().equals(draft.url()))
                work.requireWorkspaceIdle(previous==null?null:previous.id());
            current = new ConnectionState(store.save(draft), check);
        }
        return current;
    }

    @DeleteMapping("/connection")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void clear() throws SQLException {
        synchronized(work) {
            work.requireWorkspaceIdle(current.connection()==null?null:current.connection().id());
            store.clear();
            current = new ConnectionState(null, null);
        }
    }
}
