#!/usr/bin/env node
// Copies the animation player's WebAssembly engine out of node_modules into
// `public/` (gitignored), so a self-hosted installation serves it itself:
// `src/components/ui/DotLottiePlayer.tsx` points the player at it. Runs before
// every build and dev server, so the copy always matches the installed player.
//
// Usage (from apps/web): node scripts/copy-dotlottie-player.mjs [target directory]

import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const targetDir = process.argv[2] ?? PUBLIC_DIR;

// The engine belongs to a dependency of the React player, so it is looked up from there.
const player = import.meta.resolve('@lottiefiles/dotlottie-react');
const engine = createRequire(player).resolve('@lottiefiles/dotlottie-web/dotlottie-player.wasm');

mkdirSync(targetDir, { recursive: true });
copyFileSync(engine, join(targetDir, 'dotlottie-player.wasm'));
