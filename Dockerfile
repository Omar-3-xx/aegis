# AEGIS as it runs on the host. The store, the files and the backups live on the host's disk, mounted at /data.
# `next build` type-checks the whole code before it builds: a type error stops the deploy and the running version stays.
FROM node:24-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
# DC-19: Chromium prints an SOP written in AEGIS to its PDF; DejaVu covers any character the shipped fonts do not.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
ENV AEGIS_CHROME=/usr/bin/chromium
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
ENV NODE_ENV=production \
    AEGIS_DATA_DIR=/data \
    AEGIS_NIGHTLY=on
# next start listens on the PORT the host gives.
CMD ["node_modules/.bin/next", "start"]
