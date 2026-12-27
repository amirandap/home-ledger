FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 ARCHIVOS_DIR=/datos
COPY --from=build /app ./
RUN mkdir /datos && chown node:node /datos
USER node
EXPOSE 3001
CMD ["sh", "-c", "node scripts/init-db.js && exec node server.js"]
