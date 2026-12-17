import { defineConfig } from 'vite';

// 使用相對路徑，確保部署到 GitHub Pages（子路徑）時能正確載入資源
export default defineConfig({
  base: './',
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
});
