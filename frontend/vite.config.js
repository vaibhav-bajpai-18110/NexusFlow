import { defineConfig } from 'vite';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target: env.NEXUSFLOW_BACKEND_URL || 'http://localhost:5000',
          changeOrigin: true,
        },
        '/ws': {
          target: env.NEXUSFLOW_BACKEND_URL || 'http://localhost:5000',
          changeOrigin: true,
          ws: true,
        },
      },
    },
  };
});
