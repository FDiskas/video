# The server bundles the client (HTML imports + Tailwind plugin) and the service
# worker when it starts, so the runtime image needs Bun and the dev dependencies.

FROM oven/bun:1.4-alpine AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun test

FROM oven/bun:1.4-alpine
RUN apk add --no-cache tini
WORKDIR /app
# TRUST_PROXY_HOPS=1: Dokploy/Traefik is the one proxy in front of the container.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/app/data/video.sqlite \
    TRUST_PROXY_HOPS=1
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/bunfig.toml /app/tsconfig.json ./
COPY --from=build /app/src ./src
RUN mkdir -p /app/data && chown bun:bun /app/data
USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -qO /dev/null "http://127.0.0.1:${PORT}/api/ice-config" || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["bun", "src/server/index.ts"]
