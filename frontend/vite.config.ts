import {fileURLToPath, URL } from "node:url";
import react from '@vitejs/plugin-react';
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },

  build: {
    rolldownOptions: {
      output: {
        // Katta kutubxonalarni alohida fayllarga ajratamiz: asosiy fayl kichrayadi,
        // kutubxonalar esa brauzer keshida uzoq turadi.
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/, priority: 30 },
            { name: 'radix-vendor', test: /node_modules[\\/](radix-ui|@radix-ui|cmdk|react-day-picker|date-fns)[\\/]/, priority: 20 },
            { name: 'i18n-vendor', test: /node_modules[\\/](i18next|react-i18next|i18next-browser-languagedetector)[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },

  server: {
    port: 5173,
    strictPort: true,
  }
})
