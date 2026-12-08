# MÜLLER ONE – Produktionsimage (Next.js standalone)
# Build:  docker compose --profile app build
# Start:  docker compose --profile app up -d   (führt vorher die Migrationen aus)

# Optional: Firmen-Proxy-Zertifikat als Build-Secret "extra_ca" übergeben
#   docker build --secret id=extra_ca,src=/pfad/zum/ca.crt ...
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci

FROM deps AS build
COPY . .
ENV NEXT_OUTPUT=standalone \
    NEXT_TELEMETRY_DISABLED=1
RUN npx prisma generate && npm run build

# Migrationen laufen in einem eigenen, kurzlebigen Container (Ziel "migrate")
# Die Prisma-Migrations-Engine benötigt OpenSSL (die Anwendung selbst nicht: Prisma 7 + pg-Treiber)
FROM deps AS migrate
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
