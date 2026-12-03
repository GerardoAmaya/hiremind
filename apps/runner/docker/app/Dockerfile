# Imagen base de la app del candidato. El código se monta en /app (solo lectura) al ejecutar;
# esta imagen solo fija la versión de Node y el usuario sin privilegios.
FROM node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
ENV HOME=/tmp \
  NO_COLOR=1 \
  CI=1 \
  npm_config_update_notifier=false \
  npm_config_fund=false \
  npm_config_audit=false
WORKDIR /app
USER 1000:1000
CMD ["npm", "start"]
