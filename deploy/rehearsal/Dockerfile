ARG NODE_BASE
ARG PROXY_BASE
FROM ${NODE_BASE} AS node-runtime
# Install matched Bookworm libraries with Debian package metadata for Prisma and the scanner.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      libssl3=3.0.22-1~deb12u2 libc6=2.36-9+deb12u15 libc-bin=2.36-9+deb12u15 \
      zlib1g=1:1.2.13.dfsg-1+deb12u1 libzstd1=1.5.4+dfsg2-5+deb12u1 \
      bsdutils=1:2.38.1-5+deb12u4 libblkid1=2.38.1-5+deb12u4 \
      libmount1=2.38.1-5+deb12u4 libsmartcols1=2.38.1-5+deb12u4 \
      libuuid1=2.38.1-5+deb12u4 mount=2.38.1-5+deb12u4 \
      util-linux=2.38.1-5+deb12u4 util-linux-extra=2.38.1-5+deb12u4 \
      libpam-modules=1.5.2-6+deb12u3 libpam-modules-bin=1.5.2-6+deb12u3 \
      libpam-runtime=1.5.2-6+deb12u3 libpam0g=1.5.2-6+deb12u3 \
 && rm -rf /var/lib/apt/lists/*

FROM node-runtime AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/domain/package.json packages/domain/package.json
RUN npm ci --ignore-scripts
COPY tsconfig*.json vitest*.ts ./
COPY apps apps
COPY packages packages
RUN npm run build

FROM builder AS operator
COPY fixtures/portfolios/main.json fixtures/portfolios/main.json

FROM builder AS production-deps
RUN npm prune --omit=dev --ignore-scripts

FROM node-runtime AS app
ENV NODE_ENV=production AWS_EC2_METADATA_DISABLED=true
# npm and its bundled dependencies are build and operator tooling only.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
          /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/packages/domain/package.json ./packages/domain/package.json
COPY --from=builder /app/packages/domain/dist ./packages/domain/dist
USER 10001:10001
CMD ["node", "apps/api/dist/server.js"]

FROM ${PROXY_BASE} AS proxy
# The reviewed minimal base has no shell or package manager executable.
# Bind the existing ARM64 Debian app stage only while removing the vendor
# sample page. No build tools or their libraries are copied into the image.
USER 0:0
COPY --chown=0:0 deploy/rehearsal/nginx.conf /etc/nginx/nginx.conf
COPY --chown=0:0 --from=builder /app/apps/web/dist/ /usr/share/nginx/html/
RUN --mount=type=bind,from=app,source=/,target=/fg-build-tools,ro ["/fg-build-tools/lib/ld-linux-aarch64.so.1", "--library-path", "/fg-build-tools/lib/aarch64-linux-gnu:/fg-build-tools/usr/lib/aarch64-linux-gnu", "/fg-build-tools/usr/bin/rm", "--", "/usr/share/nginx/html/50x.html"]
USER 101:101
ENTRYPOINT ["/usr/sbin/nginx"]
CMD ["-c", "/etc/nginx/nginx.conf", "-e", "/dev/stderr", "-g", "daemon off;"]
