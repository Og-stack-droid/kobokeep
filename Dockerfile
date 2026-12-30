FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
COPY --from=build /app/dist dist
COPY server server
COPY package.json .
ENV DB_PATH=/data/kobokeep.db
VOLUME /data
EXPOSE 8787
CMD ["node", "server/server.mjs"]
