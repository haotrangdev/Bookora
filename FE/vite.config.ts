import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const target = process.env.BE_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: true, port: 5173, watch: process.env.POLL ? { usePolling: true } : undefined, proxy: { '/api': target, '/uploads': target } },
});
