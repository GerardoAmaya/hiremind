# Imagen del toolchain de tests ocultos. El runner la construye bajo demanda con un tag local.
# Nunca usa el node_modules del candidato: vitest viene fijado en package-lock.json.
FROM node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
ENV NODE_ENV=production \
  NO_COLOR=1 \
  CI=1 \
  HOME=/tmp \
  npm_config_update_notifier=false
WORKDIR /runner
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY vitest.config.mjs ./
# Caché de vitest hacia /tmp (tmpfs) y config cargada sin empaquetar (--configLoader native):
# el contenedor corre con el sistema de archivos de solo lectura.
RUN ln -s /tmp/vite node_modules/.vite \
  && mkdir /runner/tests /out && chown 1000:1000 /out
USER 1000:1000
CMD ["node", "/runner/node_modules/vitest/vitest.mjs", "run", "--config", "/runner/vitest.config.mjs", "--configLoader", "native"]
