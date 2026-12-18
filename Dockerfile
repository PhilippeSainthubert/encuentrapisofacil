FROM node:24-slim
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY landing ./landing
ENV NODE_ENV=production DATA_DIR=/data PORT=8080
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8080
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
