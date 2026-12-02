// Self-updates (fork decision, 2026-12): off unless a build asks for them.
//
// The updater of this app follows the releases of the original project and
// accepts only files signed with the original's key (src-tauri/
// tauri.conf.json). So the one update it could ever install is the original
// app, and installing that replaces this build and everything it adds. With
// automatic download on, that was one click on a badge away.
//
// Until this build has a release feed and a signing key of its own, it does
// not check, download or install anything by itself. A new version is a
// build the owner installs.
//
// Switching it on is a build setting, VITE_SELF_UPDATES=on, and belongs
// together with an endpoint and a public key of your own. The tests of the
// updater run with it on (vitest.config.ts), so that code stays tested.

export function selfUpdatesEnabled(): boolean {
  return import.meta.env.VITE_SELF_UPDATES === 'on'
}
