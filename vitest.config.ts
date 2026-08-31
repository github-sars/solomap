import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 只收前端测试；server/test/ 使用 node:test 运行，不在此范围内
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
