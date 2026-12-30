# The server in a container. The data must be a volume: without one it is lost with the container.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
COPY package.json rights.mjs LICENSE ./
COPY src ./src
COPY page ./page
COPY vendor ./vendor
RUN install -d -o node -g node -m 700 /data
ENV RIGHTS_DATA=/data RIGHTS_HOST=0.0.0.0
USER node
VOLUME /data
EXPOSE 8750
HEALTHCHECK --interval=60s --timeout=10s CMD ["node", "-e", "const s = process.env.RIGHTS_CERT ? 's' : ''; process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; fetch(`http${s}://127.0.0.1:${process.env.RIGHTS_PORT ?? 8750}/api/health`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "rights.mjs"]
