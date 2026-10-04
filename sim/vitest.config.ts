import { defineConfig } from 'vitest/config';

// Vitest searches parent directories for a config when the package has none, so an unrelated
// vite.config.js above the checkout would be loaded. This file ends that search here.
export default defineConfig({});
