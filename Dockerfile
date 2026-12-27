FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund
COPY backend/ ./
# Package the repository's existing compiled TRC-20 artifacts with the backend.
# The Solidity sources and build artifacts under token_dev are not modified or regenerated.
COPY token_dev/build/contracts/ /app/token_dev/build/contracts/
RUN npm run build && npm test
EXPOSE 3002
CMD ["node", "src/server/server.js"]
