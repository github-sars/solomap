# ---------- Stage 1: 构建前端 ----------
FROM node:20-alpine AS frontend-builder

WORKDIR /app

# 安装依赖
COPY package.json package-lock.json* ./
RUN npm install --legacy-peer-deps

# 构建前端
COPY tsconfig.json tsconfig.node.json vite.config.ts index.html ./
COPY src ./src
RUN npm run build

# ---------- Stage 2: 运行时镜像 ----------
FROM node:20-alpine

LABEL org.opencontainers.image.title="solomap-board"
LABEL org.opencontainers.image.description="SoloMap 任务看板：前端 + MCP Server (HTTP/SSE/stdio)"

WORKDIR /opt/solomap

# 复制服务端脚本（无第三方依赖）
COPY server ./server

# 复制构建产物
COPY --from=frontend-builder /app/dist ./dist

# 复制 Skills 作为参考资源
COPY skills ./skills

# 默认目标项目挂载点
VOLUME ["/workspace"]

# 容器内需要 0.0.0.0 才能被外部访问；若暴露到不可信网络，请设置 SOLOMAP_TOKEN
ENV PORT=4321 \
    HOST=0.0.0.0 \
    PROJECT=/workspace

EXPOSE 4321

# 健康检查携带令牌（未设置 SOLOMAP_TOKEN 时头部为空，不影响无令牌模式）
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O- --header="Authorization: Bearer ${SOLOMAP_TOKEN}" http://127.0.0.1:${PORT}/api/board || exit 1

# 启动命令：多项目模式 HTTP + SSE + Web 看板（与 client-setup 注册的 /workspace/<name> 布局一致）
CMD ["sh", "-c", "node server/solomap-board-mcp.cjs serve --projects-root ${PROJECT} --port ${PORT} --host ${HOST}"]
