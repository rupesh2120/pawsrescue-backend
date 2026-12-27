FROM node:24-bookworm-slim
WORKDIR /app
ENV APP_ENV=production NODE_ENV=production PORT=7000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
USER node
EXPOSE 7000
CMD ["node", "src/app.js"]
