# Toolchain de las señales estáticas de GRADE (ESLint por defecto y tsc de respaldo). El runner la
# construye bajo demanda con un tag local (hash de esta carpeta). El workspace del candidato se
# monta en /app (solo lectura) y el resultado sale a /out; corre sin red y sin privilegios.
FROM node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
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
