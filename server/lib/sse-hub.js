'use strict';

/**
 * SSE 推送中枢：与事件溯源（event-store）分离。
 * 维护一个全局环形缓冲用于断线重连后的 Last-Event-ID 补发；
 * 缓冲条目带 projectPath，客户端按项目过滤，跨项目混入无害。
 */

const EVENT_BUFFER_MAX = 100;

let sseBuffer = [];
let sseSeq = 0;

function pushToSseBuffer(data, projectPath) {
  sseSeq++;
  sseBuffer.push({ id: sseSeq, projectPath: projectPath || null, data });
  if (sseBuffer.length > EVENT_BUFFER_MAX) {
    sseBuffer = sseBuffer.slice(-EVENT_BUFFER_MAX);
  }
  return sseSeq;
}

function getSseBufferedEvents(afterId) {
  return sseBuffer.filter((e) => e.id > afterId);
}

function getSseSeq() {
  return sseSeq;
}

module.exports = { pushToSseBuffer, getSseBufferedEvents, getSseSeq };
