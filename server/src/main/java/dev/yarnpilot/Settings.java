package dev.yarnpilot;

import java.net.URI;
import java.util.Locale;

final class Settings {
    private Settings() {}

    record Preferences(String language, String theme) {
        Preferences validated() {
            if (!"zh".equals(language) && !"en".equals(language)) throw new Invalid("language");
            if (!"light".equals(theme) && !"dark".equals(theme)) throw new Invalid("theme");
            return this;
        }
    }

    record Draft(String name, String url) {
        Draft validated() {
            String label = name == null ? "" : name.strip();
            if (label.isBlank() || label.codePointCount(0, label.length()) > 64 ||
                    label.codePoints().anyMatch(Character::isISOControl)) throw new Invalid("name");
            if (url == null || url.length() > 512) throw new Invalid("url");
            URI endpoint;
            try {
                endpoint = URI.create(url.strip()).parseServerAuthority();
            } catch (IllegalArgumentException | java.net.URISyntaxException ex) {
                throw new Invalid("url");
            }
            if (!("https".equalsIgnoreCase(endpoint.getScheme()) || "http".equalsIgnoreCase(endpoint.getScheme()))
                    || endpoint.getHost() == null || endpoint.getHost().contains("%")
                    || endpoint.getRawAuthority().endsWith(":")
                    || endpoint.getPort() == 0 || endpoint.getPort() > 65535
                    || endpoint.getRawUserInfo() != null || endpoint.getRawQuery() != null
                    || endpoint.getRawFragment() != null
                    || !("".equals(endpoint.getRawPath()) || "/".equals(endpoint.getRawPath()))) {
                throw new Invalid("url");
            }
            return new Draft(label, (endpoint.getScheme() + "://" + endpoint.getRawAuthority()).toLowerCase(Locale.ROOT));
        }
    }

    static final class Invalid extends RuntimeException {
        final String field;
        Invalid(String field) { this.field = field; }
    }

    record Profile(String id, String name, String url) {}
    record ConnectionState(Profile connection, ResourceManager.Check check) {}
    record View(Preferences preferences, Profile connection, ResourceManager.Check check) {}
}
