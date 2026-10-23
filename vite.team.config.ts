import { defineConfig } from 'vite'
import { renameSync } from 'node:fs'
import { svelte } from '@sveltejs/vite-plugin-svelte'
export default defineConfig({
  plugins: [svelte(), { name: 'team-root-html', closeBundle() { renameSync('dist-team/team/index.html', 'dist-team/index.html') } }], publicDir: false,
  build: { outDir: 'dist-team', emptyOutDir: true, rollupOptions: { input: 'team/index.html' } },
})
