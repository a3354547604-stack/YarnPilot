package dev.yarnpilot;

import java.io.IOException;
import java.util.Set;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
final class LocalApiFilter extends OncePerRequestFilter {
    private static final Set<String> HOSTS = Set.of("localhost", "127.0.0.1", "[::1]", "::1");
    private final ObjectMapper mapper;

    LocalApiFilter(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Frame-Options", "DENY");
        String origin = request.getHeader("Origin");
        boolean localOrigin = origin == null || origin.equals(request.getScheme() + "://" + request.getHeader("Host"));
        boolean read = "GET".equals(request.getMethod()) || "HEAD".equals(request.getMethod());
        if (!HOSTS.contains(request.getServerName()) || !localOrigin ||
                (!read && !"1".equals(request.getHeader("X-YarnPilot")))) {
            response.setStatus(403);
            response.setContentType("application/json");
            mapper.writeValue(response.getOutputStream(),
                new ApiErrors.Problem("LOCAL_ONLY", "Use the local YarnPilot interface.", null, false));
            return;
        }
        chain.doFilter(request, response);
    }
}
