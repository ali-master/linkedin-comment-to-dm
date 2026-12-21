FROM mcr.microsoft.com/playwright:v1.66.1-noble
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown pwuser:pwuser /data
COPY *.js config.example.json ./
COPY public/ public/
ENV HOST=0.0.0.0 HEADLESS=true DATA_DIR=/data
USER pwuser
EXPOSE 3789
CMD ["node", "server.js"]
