FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4 AS builder
WORKDIR /app
COPY package.json bun.lock ./
# Retried: extracting the large `next` tarball fails now and then inside a build container.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts || bun install --frozen-lockfile --ignore-scripts --force
COPY . .
# Next.js writes the rewrite target into the build, so it is a build argument.
ARG BACKEND_URL=http://server:4000
ARG NEXT_PUBLIC_APP_URL=http://localhost:3000
ARG NEXT_PUBLIC_APP_ENV
ARG NEXT_PUBLIC_MAP_TILES_URL
ARG NEXT_PUBLIC_IN_BOUNDARY_HOSTS
ARG NEXT_PUBLIC_MAP_STYLE
# true leaves the type check out of this build. It takes more memory than the rest; the tests check the types as well.
ARG BUILD_WITHOUT_TYPE_CHECK=false
ENV BACKEND_URL=$BACKEND_URL NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL NEXT_PUBLIC_APP_ENV=$NEXT_PUBLIC_APP_ENV \
    NEXT_PUBLIC_MAP_TILES_URL=$NEXT_PUBLIC_MAP_TILES_URL NEXT_PUBLIC_IN_BOUNDARY_HOSTS=$NEXT_PUBLIC_IN_BOUNDARY_HOSTS \
    NEXT_PUBLIC_MAP_STYLE=$NEXT_PUBLIC_MAP_STYLE BUILD_WITHOUT_TYPE_CHECK=$BUILD_WITHOUT_TYPE_CHECK \
    NEXT_TELEMETRY_DISABLED=1
RUN bun run build

# Node, not Bun: on Bun 1.3.14 the web app left 31 of 72 uploads of 1.7 to 5 MB without an answer, on Node none.
FROM gcr.io/distroless/nodejs24-debian13@sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55 AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# In front of the web app: passes files of any size on to the server as a stream.
COPY --from=builder /app/front-door/front-door.mjs /app/front-door/start.mjs ./front-door/
USER 1001:1001
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=12 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"]
CMD ["front-door/start.mjs"]
