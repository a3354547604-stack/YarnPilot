package dev.yarnpilot;

final class WorkError extends RuntimeException {
    WorkError(String code) { super(code); }
    static void check(boolean valid, String code) {
        if (!valid) throw new WorkError(code);
    }
}
