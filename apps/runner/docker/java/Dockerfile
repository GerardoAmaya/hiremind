# Runtime java21 de los repos propios de empresa (F4.6): JDK Temurin 21 (21.0.13.1+2) fijado por
# digest y Maven fijado por versión y SHA-512 (para repos sin wrapper; ./mvnw y ./gradlew también
# funcionan: bajan su distribución en `install`, que tiene red). El código se monta en /app y el
# HOME persistente (~/.m2, ~/.gradle) en /home/hiremind al ejecutar.
FROM eclipse-temurin:21-jdk@sha256:c861c938f5ca89b5f2c22ac53d1dc270a1b029bace4fbccb6aa7966d569656d0
ARG MAVEN_VERSION=3.9.16
ARG MAVEN_SHA512=831a8591fe20c8243b1dbe7d71e3244f31d1665b0804b2e825e38cbbe5ce0cafb8338851f90780735568773e0a6cd07bbec107cda0b896b008b861075358b6f6
RUN set -eux; \
  curl -fsSLo /tmp/maven.tar.gz "https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSION}/binaries/apache-maven-${MAVEN_VERSION}-bin.tar.gz"; \
  echo "${MAVEN_SHA512}  /tmp/maven.tar.gz" | sha512sum -c -; \
  mkdir -p /opt/maven; \
  tar -xzf /tmp/maven.tar.gz -C /opt/maven --strip-components=1; \
  rm /tmp/maven.tar.gz; \
  ln -s /opt/maven/bin/mvn /usr/local/bin/mvn; \
  mkdir -p /home/hiremind /app; \
  chown 1000:1000 /home/hiremind /app
ENV HOME=/home/hiremind \
  MAVEN_HOME=/opt/maven \
  CI=1
# Sin el entrypoint de certificados de la imagen base: el runner pasa `sh -c <comando>` tal cual.
ENTRYPOINT []
WORKDIR /app
USER 1000:1000
CMD ["sh"]
