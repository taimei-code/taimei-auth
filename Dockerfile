FROM oven/bun:1.4 AS base
WORKDIR /app
# TLS を復号する proxy 配下では bun install が SELF_SIGNED_CERT_IN_CHAIN で落ちるため certs/palo-root.pem に CA を置く。無い環境では bun が "ignoring extra certs" を 1 行出すだけ
COPY certs/ /opt/certs/
ENV NODE_EXTRA_CA_CERTS=/opt/certs/palo-root.pem
EXPOSE 3100

FROM base AS manifests
COPY package.json bun.lock ./
COPY patches ./patches
COPY packages/auth-client/package.json ./packages/auth-client/package.json
COPY packages/auth-client-non-production/package.json ./packages/auth-client-non-production/package.json

FROM manifests AS deps
RUN --mount=type=cache,target=/root/.bun/install/cache,sharing=shared bun install --frozen-lockfile --ignore-scripts
COPY packages ./packages
RUN bun run build:packages

# src を COPY するのは web/vite.config.ts の "@core" alias が ../src を指すため。db/enums.ts は src の契約が読む。testing/redirect-hosts.ts は web/non-production/vite.config.ts の alias が redirect 先の allowlist を差し替える先
FROM deps AS web-build
COPY web ./web
COPY src ./src
COPY db/enums.ts ./db/enums.ts
COPY testing/redirect-hosts.ts ./testing/redirect-hosts.ts
COPY tsconfig.json ./
RUN bun run build:web:non-production

# 既定の build target は dev (target を指定せずに build する consumer との位置契約)
FROM web-build AS dev
# oven/bun の node は bun への shim で wrangler が Bun runtime を拒否するため、本物の Node.js で上書きする
COPY --from=node:22.23-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY . .
CMD ["bash", "scripts/wrangler-dev.sh", "--config", "testing/wrangler.jsonc"]
