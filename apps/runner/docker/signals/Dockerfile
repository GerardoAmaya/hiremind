# Toolchain de las señales estáticas de GRADE (ESLint por defecto y tsc de respaldo). El runner la
# construye bajo demanda con un tag local (hash de esta carpeta). El workspace del candidato se
# monta en /app (solo lectura) y el resultado sale a /out; corre sin red y sin privilegios.
FROM node:22.24.0-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
ENV NODE_ENV=production \
  NO_COLOR=1 \
  CI=1 \
  HOME=/tmp \
  npm_config_update_notifier=false
WORKDIR /toolchain
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY eslint.config.mjs lint.mjs ./
RUN mkdir /out && chown 1000:1000 /out
USER 1000:1000
CMD ["node", "/toolchain/lint.mjs"]
