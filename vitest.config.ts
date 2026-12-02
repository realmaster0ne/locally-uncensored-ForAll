import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { ABSENT_PACKAGES } from './src/dev/absent-packages'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The same replacements as in vite.config.ts: what is tested is what is built.
  resolve: { alias: ABSENT_PACKAGES },
  test: {
    globals: true,
    environment: 'node',
    // Clears the composer's draft shelf between tests (src/test-setup.ts).
    setupFiles: ['src/test-setup.ts'],
    // Fork: the app's build has self-updates off (src/lib/self-updates.ts).
    // The tests of the updater run with them on, so that code stays tested;
    // src/stores/__tests__/self-updates-off.test.ts holds the off state.
    env: { VITE_SELF_UPDATES: 'on' },
    // dev-server/ kam mit ZB-7 dazu: der Dev-Server lag bis dahin in
    // vite.config.ts und war damit fuer vitest unsichtbar. Die Tests dort
    // haengen die ECHTEN Handler an einen echten node:http-Server.
    // .tsx kam mit den Sampling-Reglern dazu: Komponententests brauchen JSX,
    // und ohne die Endung war die Datei fuer vitest unsichtbar.
    include: [
      'src/**/__tests__/**/*.test.ts',
      'src/**/__tests__/**/*.test.tsx',
      'dev-server/**/__tests__/**/*.test.ts',
    ],
  },
})
