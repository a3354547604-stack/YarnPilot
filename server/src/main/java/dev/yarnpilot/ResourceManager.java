package dev.yarnpilot;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.time.Instant;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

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

    Check check(Settings.Draft target) {
        // Bound startup even when DNS stalls or a remote peer trickles a long response.
        var task = new FutureTask<>(() -> readInfo(target));
        Thread.startVirtualThread(task);
        try {
            return task.get(5, TimeUnit.SECONDS);
        } catch (TimeoutException ex) {
            task.cancel(true);
            return new Check(Status.TIMEOUT, null);
        } catch (InterruptedException ex) {
            task.cancel(true);
            Thread.currentThread().interrupt();
            return new Check(Status.UNREACHABLE, null);
        } catch (ExecutionException ex) {
            throw new IllegalStateException("Failed to inspect cluster information", ex.getCause());
        }
    }

    private Check readInfo(Settings.Draft target) {
        HttpURLConnection request = null;
        Integer code = null;
        try {
            var endpoint = URI.create(target.url() + "/ws/v1/cluster/info").toURL();
            request = (HttpURLConnection) endpoint.openConnection(Proxy.NO_PROXY);
            request.setInstanceFollowRedirects(false);
            request.setUseCaches(false);
            request.setConnectTimeout(1800);
            request.setReadTimeout(2200);
            request.setRequestProperty("Accept", "application/json");
            code = request.getResponseCode();
            if (code == 401 || code == 403) return new Check(Status.DENIED, code);
            if (code == 204) return new Check(Status.EMPTY, code);
            if (code != 200) return new Check(Status.HTTP_ERROR, code);
            if (request.getContentLengthLong() > MAX_BYTES) return new Check(Status.INVALID_RESPONSE, code);
            try (var stream = request.getInputStream()) {
                var bytes = stream.readNBytes(MAX_BYTES + 1);
                if (bytes.length > MAX_BYTES) return new Check(Status.INVALID_RESPONSE, code);
                if (bytes.length == 0) return new Check(Status.EMPTY, code);
                var tree = mapper.readTree(bytes);
                var id = tree.path("clusterInfo").path("id");
                if (!id.isIntegralNumber() || !id.canConvertToLong() || id.longValue() <= 0)
                    return new Check(Status.INVALID_RESPONSE, code);
                return new Check(Status.READABLE, Instant.now(), code, id.asText());
            }
        } catch (SocketTimeoutException ex) {
            return new Check(Status.TIMEOUT, code);
        } catch (IOException ex) {
            return new Check(code == null ? Status.UNREACHABLE : Status.INVALID_RESPONSE, code);
        } finally {
            if (request != null) request.disconnect();
        }
    }
}
