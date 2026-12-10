FROM oven/bun:1.4.5 AS runtime
WORKDIR /workspace
RUN install -d -o bun -g bun -m 700 /home/bun/.notebook && chown bun:bun /workspace
COPY --chown=bun:bun . .
USER bun
RUN bun install --frozen-lockfile

FROM runtime AS web
RUN bun run build:web
