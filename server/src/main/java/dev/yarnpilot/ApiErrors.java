package dev.yarnpilot;

import java.sql.SQLException;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice
final class ApiErrors {
    record Problem(String code, String message, String field, String requestId, boolean retryable) {
        Problem(String code, String message, String field, boolean retryable) {
            this(code, message, field, UUID.randomUUID().toString(), retryable);
        }
    }

    @ExceptionHandler(Settings.Invalid.class)
    ResponseEntity<Problem> invalid(Settings.Invalid ex) {
        return ResponseEntity.unprocessableEntity().body(
            new Problem("INVALID_FIELD", "Check the highlighted field.", ex.field, false));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, HttpMediaTypeNotSupportedException.class})
    ResponseEntity<Problem> malformed() {
        return ResponseEntity.badRequest().body(new Problem("INVALID_JSON", "Invalid JSON request.", null, false));
    }

    @ExceptionHandler(ResourceManager.Failure.class)
    ResponseEntity<Problem> collection(ResourceManager.Failure ex) {
        var status = ex.check.status();
        return ResponseEntity.status(503).body(
            new Problem(status.name(), "ResourceManager sample unavailable.", null, true));
    }

    @ExceptionHandler(SQLException.class)
    ResponseEntity<Problem> unavailable() {
        return ResponseEntity.status(503).body(
            new Problem("STORAGE_UNAVAILABLE", "Local storage unavailable.", null, true));
    }
}
