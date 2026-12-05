# Karès on Railway — one Bun service serves the API, the photos, and the
# built React client. The SQLite database and uploaded photos live on a
# Railway volume mounted at /data (see README-DEPLOY.md, step 4).

FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install
COPY client ./client
RUN bun run build

FROM oven/bun:1-slim
WORKDIR /app
ENV NODE_ENV=production
ENV DATA_DIR=/data
COPY package.json bun.lock* ./
RUN bun install --production
COPY server ./server
COPY --from=build /app/client/dist ./client/dist
EXPOSE 3000
CMD ["bun", "server/index.ts"]
