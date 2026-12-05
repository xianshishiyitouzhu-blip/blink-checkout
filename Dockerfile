FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY data ./data
COPY test ./test
ENV HOST=0.0.0.0
ENV PORT=8796
EXPOSE 8796
CMD ["node", "src/server.mjs"]
