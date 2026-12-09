# syntax=docker/dockerfile:1
# shots-browser: the official Playwright image (browsers and their system libraries) plus the `playwright` CLI of
# the same version, so `run-server` starts without an npm download on every container start.
# Pinned by digest; a new Playwright version moves this line, `playwright-core` in apps/api/package.json and the
# CLI below together. No product code, no secrets, no volumes: this image only opens pages.
FROM mcr.microsoft.com/playwright:v1.65.2-noble@sha256:d25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5

# npm, corepack and yarn go after the install: image scanners find fixable highs in their own dependencies, and
# run-server needs only node. The OS packages with a fix are upgraded by name.
RUN npm install --global --ignore-scripts --no-audit --no-fund playwright@1.64.0 \
 && rm -rf /root/.npm /usr/lib/node_modules/npm /usr/lib/node_modules/corepack /usr/lib/node_modules/yarn \
 && rm -f /usr/bin/npm /usr/bin/npx /usr/bin/corepack /usr/bin/yarn /usr/bin/yarnpkg \
 && apt-get update \
 && apt-get install -y --no-install-recommends --only-upgrade apt libapt-pkg6.0t64 libbrotli1 \
 && rm -rf /var/lib/apt/lists/*

# The image's own unprivileged user; Chromium runs without its sandbox (Playwright's default in containers), so
# the container's own limits (cap_drop ALL, no-new-privileges, non-root) are the walls.
# The shim that keeps the secret path out of the log (browser/playwright-shim.cjs) shadows the CLI's own link in /usr/bin.
COPY --chmod=755 browser/playwright-shim.cjs /usr/local/bin/playwright

USER pwuser
WORKDIR /home/pwuser
# No /health route here; the build version still lands in the image env, so `docker inspect` tells which build
# runs. Last layers: the ones above stay cached.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
EXPOSE 3000
# The path is the secret: compose passes it on the command line (`--path /${BROWSER_PATH}`) and binds the server to
# an address only the service's network reaches; the shim keeps the path out of the container log.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=5 \
  CMD ["node", "-e", "require('net').connect(3000, '127.0.0.1').on('connect', () => process.exit(0)).on('error', () => process.exit(1))"]
CMD ["playwright", "run-server", "--port", "3000", "--host", "0.0.0.0"]
