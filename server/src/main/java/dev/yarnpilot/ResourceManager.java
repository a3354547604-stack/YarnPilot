package dev.yarnpilot;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.time.Instant;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

@Component
final class ResourceManager {
    private static final int MAX_BYTES = 64 * 1024;
    private final ObjectMapper mapper;

    ResourceManager(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    enum Status { READABLE, DENIED, EMPTY, INVALID_RESPONSE, HTTP_ERROR, TIMEOUT, UNREACHABLE }

    record Check(Status status, Instant checkedAt, Integer httpStatus, String clusterId) {
        Check(Status status, Integer httpStatus) {
            this(status, Instant.now(), httpStatus, null);
        }
    }

    static final class Failure extends RuntimeException {
        final Check check;
        Failure(Status status, Integer code) { check = new Check(status, code); }
    }

    Check check(Settings.Draft target) {
        try {
            String cluster = timed(() -> id(target.url()));
            return new Check(Status.READABLE, Instant.now(), 200, cluster);
        } catch (Failure ex) {
            return ex.check;
        }
    }

    String id(String url) {
        var id = read(url, "info").path("clusterInfo").path("id");
        if (!id.isIntegralNumber() || !id.canConvertToLong() || id.longValue() <= 0)
            throw new Failure(Status.INVALID_RESPONSE, 200);
        return id.asText();
    }

    // Include DNS and all sequential reads in one budget.
    <T> T timed(Callable<T> work) {
        var task = new FutureTask<>(work);
        Thread.startVirtualThread(task);
        try {
            return task.get(4500, TimeUnit.MILLISECONDS);
        } catch (TimeoutException ex) {
            task.cancel(true);
            throw new Failure(Status.TIMEOUT, null);
        } catch (InterruptedException ex) {
            task.cancel(true);
            Thread.currentThread().interrupt();
            throw new Failure(Status.UNREACHABLE, null);
        } catch (ExecutionException ex) {
            if (ex.getCause() instanceof Failure f) throw f;
            throw new IllegalStateException("Failed to inspect cluster information", ex.getCause());
        }
    }

    JsonNode read(String url, String path) {
        int limit = path.equals("info") ? MAX_BYTES : 4 * 1024 * 1024;
        HttpURLConnection request = null;
        Integer code = null;
        try {
            var endpoint = URI.create(url + "/ws/v1/cluster/" + path).toURL();
            request = (HttpURLConnection) endpoint.openConnection(Proxy.NO_PROXY);
            request.setInstanceFollowRedirects(false);
            request.setUseCaches(false);
            request.setRequestProperty("Cache-Control","no-cache, no-store");
            request.setConnectTimeout(1800);
            request.setReadTimeout(2200);
            request.setRequestProperty("Accept", "application/json");
            code = request.getResponseCode();
            if (code == 401 || code == 403) throw new Failure(Status.DENIED, code);
            if (code == 204) throw new Failure(Status.EMPTY, code);
            if (code != 200) throw new Failure(Status.HTTP_ERROR, code);
            if (request.getContentLengthLong() > limit) throw new Failure(Status.INVALID_RESPONSE, code);
            try (var stream = request.getInputStream()) {
                var bytes = stream.readNBytes(limit + 1);
                if (bytes.length > limit) throw new Failure(Status.INVALID_RESPONSE, code);
                if (bytes.length == 0) throw new Failure(Status.EMPTY, code);
                var tree = mapper.readTree(bytes);
                if (!tree.isObject()) throw new Failure(Status.INVALID_RESPONSE, code);
                return tree;
            }
        } catch (SocketTimeoutException ex) {
            throw new Failure(Status.TIMEOUT, code);
        } catch (IOException ex) {
            throw new Failure(code == null ? Status.UNREACHABLE : Status.INVALID_RESPONSE, code);
        } finally {
            if (request != null) request.disconnect();
        }
    }
}
