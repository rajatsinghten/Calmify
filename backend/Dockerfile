FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/identity/package.json packages/identity/
COPY packages/messaging/package.json packages/messaging/
RUN npm ci --include=dev
COPY . .
RUN npm run build && npm prune --omit=dev
USER node
CMD ["node", "server.js"]
