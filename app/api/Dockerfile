FROM node:26-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
ENV NODE_ENV=production
EXPOSE 5060
CMD ["sh", "-c", "npx prisma db push --skip-generate && npm run prisma:seed && node dist/server.js"]
