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
    rollupOptions: {
      output: {
        // 將大型第三方套件拆分為獨立快取 chunk，提升首屏載入與二次造訪速度
        manualChunks(id) {
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
            return 'vendor-firebase';
          }
          if (id.includes('node_modules/matter-js')) {
            return 'vendor-matter';
          }
        },
      },
    },
  },
});
