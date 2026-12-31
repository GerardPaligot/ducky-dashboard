FROM node:24.22.3-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY index.ts relay.ts settings.ts wire.ts ./
ENV RELAY_HOST=0.0.0.0
USER node
CMD ["node", "index.ts"]
