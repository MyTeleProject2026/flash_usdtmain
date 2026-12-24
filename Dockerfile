FROM node:20-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund
COPY backend/ ./
RUN npm run build && npm test
EXPOSE 3002
CMD ["node", "src/server/server.js"]
