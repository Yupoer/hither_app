# Linux side of scripts/ci-local.mjs: the ci.yml steps that need POSIX, Java, Deno or psql.
FROM denoland/deno:bin-2.9.10 AS deno
FROM oven/bun:1.4.4 AS bun
FROM eclipse-temurin:21-jre AS java

FROM node:22-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client && rm -rf /var/lib/apt/lists/*
COPY --from=deno /deno /usr/local/bin/deno
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=java /opt/java/openjdk /opt/java
ADD --checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88 https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar /opt/tla2tools.jar
ENV PATH=/opt/java/bin:$PATH
