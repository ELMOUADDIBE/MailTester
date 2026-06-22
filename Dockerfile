# ─────────────────────────────────────────────────────────────────────────────
# MailTester — image de production
# ─────────────────────────────────────────────────────────────────────────────
FROM node:20-alpine

# Variables de prod
ENV NODE_ENV=production \
    PORT=8001 \
    HISTORY_FILE=/data/history.json

WORKDIR /app

# 1) Dépendances (couche cache séparée du code)
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 2) Code applicatif
COPY server.js ./
COPY public ./public

# 3) Dossier persistant pour l'historique + droits pour l'utilisateur node
RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 8001

CMD ["node", "server.js"]
