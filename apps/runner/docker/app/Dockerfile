# Imagen base de la app del candidato. El código se monta en /app (solo lectura) al ejecutar;
# esta imagen solo fija la versión de Node y el usuario sin privilegios.
FROM node:22.24.0-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
ENV HOME=/tmp \
  NO_COLOR=1 \
  CI=1 \
  npm_config_update_notifier=false \
  npm_config_fund=false \
  npm_config_audit=false
WORKDIR /app
USER 1000:1000
CMD ["npm", "start"]
