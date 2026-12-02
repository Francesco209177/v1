# Immagine di Matter Echo Bridge. Si costruisce dalla cartella del progetto:
#   docker build -f deploy/docker/Dockerfile -t matter-echo-bridge .
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
COPY test ./test
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production MEB_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY config ./config
# L'utente "node" dell'immagine ha uid 1000; la directory dei dati deve appartenergli.
RUN mkdir -p /data && chown node:node /data && chmod 700 /data \
    && printf '#!/bin/sh\nexec node /app/dist/src/cli/main.js "$@"\n' > /usr/local/bin/meb && chmod 755 /usr/local/bin/meb
USER node
VOLUME /data
STOPSIGNAL SIGTERM
ENTRYPOINT ["node", "/app/dist/src/cli/main.js"]
CMD ["run"]
