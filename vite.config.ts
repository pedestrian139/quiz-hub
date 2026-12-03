import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.CF_PAGES === '1' ? '/' : './',
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          // Keep route-only dependencies from pulling React or document parsers into their chunks.
          includeDependenciesRecursively: false,
          groups: [
            { name: 'vendor-react', test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
            { name: 'vendor-motion', test: /[\\/]node_modules[\\/](?:motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
            { name: 'vendor-supabase', test: /[\\/]node_modules[\\/]@supabase[\\/]/ },
            { name: 'vendor-katex', test: /[\\/]node_modules[\\/]katex[\\/]/ },
            { name: 'vendor-markdown', test: /[\\/]node_modules[\\/](?:marked|dompurify)[\\/]/ },
            { name: 'importer-docx', test: /[\\/]node_modules[\\/]mammoth[\\/]/ },
            { name: 'importer-xlsx', test: /[\\/]node_modules[\\/]xlsx[\\/]/ },
            { name: 'bank-data', test: /[\\/]src[\\/]data[\\/]bank\.json$/ },
            { name: 'notes-data', test: /[\\/]src[\\/]data[\\/]notes\.json$/ },
          ],
        },
      },
    },
  },
});
