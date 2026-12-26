FROM oven/bun:1.4
WORKDIR /app
# TLS を復号する proxy 配下では bun install が SELF_SIGNED_CERT_IN_CHAIN で落ちるため certs/palo-root.pem に CA を置く。無い環境では bun が "ignoring extra certs" を 1 行出すだけ
COPY certs/ /opt/certs/
ENV NODE_EXTRA_CA_CERTS=/opt/certs/palo-root.pem
# oven/bun の node は bun への shim で wrangler が Bun runtime を拒否するため、本物の Node.js で上書きする
COPY --from=node:22.23-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY package.json bun.lock ./
COPY patches ./patches
COPY packages/auth-client/package.json ./packages/auth-client/package.json
COPY packages/auth-client-non-production/package.json ./packages/auth-client-non-production/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache,sharing=shared bun install --frozen-lockfile --ignore-scripts
COPY . .
RUN bun run build:packages && bun run build:web:non-production
EXPOSE 3100
CMD ["bash", "scripts/wrangler-dev.sh", "--config", "testing/wrangler.jsonc"]
