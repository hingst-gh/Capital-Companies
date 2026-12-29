import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Single-file build so the sandbox can be opened from any static host (or a file) on a phone.
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60_000 },
});
