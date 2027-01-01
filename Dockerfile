# The result contains only JavaScript, so it is built once and works on every CPU type.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production DATA_DIR=/data WEB_DIR=/app/web NODE_OPTIONS="--disable-warning=ExperimentalWarning --max-old-space-size=192"
WORKDIR /app
COPY --from=build /src/dist/server.mjs ./
COPY --from=build /src/dist/web ./web
COPY LICENSE ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
