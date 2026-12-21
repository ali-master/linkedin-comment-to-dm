FROM oven/bun:1.5.0 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile --ignore-scripts

FROM deps AS dashboard
RUN bun install --frozen-lockfile --ignore-scripts
COPY vite.config.mjs rules.js ./
COPY dashboard/ dashboard/
RUN bun run build

FROM mcr.microsoft.com/playwright:v1.66.1-noble
WORKDIR /app
COPY --from=deps /usr/local/bin/bun /usr/local/bin/bun
COPY --from=deps /app/node_modules/ node_modules/
COPY --from=dashboard /app/dist/ dist/
COPY package.json bunfig.toml *.js config.example.json ./
RUN rm -f /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx && mkdir /data && chown pwuser:pwuser /data
ENV HOST=0.0.0.0 HEADLESS=true DATA_DIR=/data
USER pwuser
EXPOSE 3789
CMD ["bun", "server.js"]
