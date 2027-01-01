# The editor's Export button, on a server. Copy your mixframe-sdk-<version>.tgz into this folder first.
#   docker build -t nle-render examples/render-server
#   docker run -p 8787:8787 -e RENDER_TOKEN=a-long-secret -e RENDER_ORIGIN=https://app.example nle-render
# Google Chrome for Linux is built for x86-64 only: add --platform linux/amd64 on other machines.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends wget ca-certificates fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
 && wget -qO /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
 && apt-get install -y --no-install-recommends /tmp/chrome.deb && rm -rf /tmp/chrome.deb /var/lib/apt/lists/*
WORKDIR /app
COPY mixframe-sdk-*.tgz ./
RUN npm init -y >/dev/null && npm install ./mixframe-sdk-*.tgz playwright-core
USER node
ENV PORT=8787 RENDER_JOBS=1
EXPOSE 8787
HEALTHCHECK CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["npx", "mixframe-editor", "render-server"]
