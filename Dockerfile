FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# listen on all interfaces inside the container (the default is localhost, which is unreachable from outside)
ENV HOST=0.0.0.0
ENV PORT=3000
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY server.js ./
COPY server ./server
# the server shares the Mongolian dictionary with the frontend
COPY src/i18n ./src/i18n
# do not run as root: the local JSON store (development fallback) is the only place the app writes to
RUN mkdir -p /app/server/data && chown -R node:node /app/server/data
USER node
EXPOSE 3000
CMD ["node", "server.js"]
