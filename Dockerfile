FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY dist ./dist
COPY server ./server
EXPOSE 3721
VOLUME ["/app/server/storage"]
ENV NODE_ENV=production
ENV PORT=3721
CMD ["node", "server/index.mjs"]
