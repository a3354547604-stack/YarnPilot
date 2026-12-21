# The source build and the official ZIP share exactly the same runtime.
ARG BASE_REGISTRY=docker.io/library

FROM ${BASE_REGISTRY}/eclipse-temurin:21-jre-noble AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-client curl \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 10001 yarnpilot \
 && useradd --uid 10001 --gid 10001 --home-dir /var/lib/yarnpilot --create-home --shell /usr/sbin/nologin yarnpilot \
 && chmod 700 /var/lib/yarnpilot
WORKDIR /opt/yarnpilot
ENV SERVER_ADDRESS=0.0.0.0 YARNPILOT_DATA_DIR=/var/lib/yarnpilot HOME=/var/lib/yarnpilot
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=3 \
  CMD curl --noproxy '*' --max-time 4 --fail --silent --output /dev/null http://127.0.0.1:8080/api/v1/settings || exit 1
ENTRYPOINT ["java", "-jar", "/opt/yarnpilot/yarnpilot.jar"]

# Built only by the release packer from a verified temporary context.
FROM runtime AS packaged
COPY server/target/yarnpilot.jar ./yarnpilot.jar
COPY licenses/ ./licenses/

FROM ${BASE_REGISTRY}/node:24-bookworm-slim AS frontend
WORKDIR /src/web
COPY web/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --no-audit --no-fund --fetch-timeout=60000
COPY web/ ./
COPY docs/design/ /src/docs/design/
RUN npm run build && test -s dist/index.html \
 && mkdir /licenses \
 && cp src/vendor/liquid-glass/LICENSE.txt /licenses/liquid-glass-LICENSE.txt \
 && cp /src/docs/design/fonts/*-LICENSE.txt /licenses/ \
 && for pkg in echarts zrender i18next lucide-react react react-dom scheduler tailwindcss; do \
      cp "node_modules/$pkg/LICENSE" "/licenses/$pkg-LICENSE.txt" || exit 1; \
    done \
 && cp node_modules/echarts/NOTICE /licenses/echarts-NOTICE.txt \
 && cp node_modules/echarts/licenses/LICENSE-d3 /licenses/echarts-LICENSE-d3.txt \
 && cp node_modules/tslib/LICENSE.txt /licenses/tslib-LICENSE.txt \
 && cp node_modules/tslib/CopyrightNotice.txt /licenses/tslib-CopyrightNotice.txt

FROM ${BASE_REGISTRY}/maven:3.9-eclipse-temurin-21 AS backend
WORKDIR /src/server
COPY server/pom.xml ./
COPY server/src/main/ ./src/main/
COPY --from=frontend /src/web/dist/index.html /src/web/dist/index.html
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp -Dmaven.test.skip=true package

FROM runtime AS source
COPY --from=backend /src/server/target/yarnpilot.jar ./yarnpilot.jar
COPY --from=frontend /licenses/ ./licenses/
