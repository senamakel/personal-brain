# Only the dependencies. Compose mounts the source, so edits show up without a rebuild, and
# node_modules stays in here: the macOS ones on the host don't work on Linux.
FROM node:26.10.0-slim
RUN npm install --global pnpm@12.10.1
WORKDIR /app
RUN mkdir data && chown node:node . data
USER node
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
