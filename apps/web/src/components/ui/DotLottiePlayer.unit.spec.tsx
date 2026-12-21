import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { setWasmUrl } = vi.hoisted(() => ({ setWasmUrl: vi.fn() }));
vi.mock('@lottiefiles/dotlottie-react', () => ({ DotLottieReact: () => null, setWasmUrl }));

async function loadPlayerOn(origin: string) {
    vi.resetModules();
    vi.stubGlobal('location', new URL(origin));
    await import('./DotLottiePlayer');
}

describe('DotLottiePlayer: where the player engine comes from', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        setWasmUrl.mockReset();
    });

    it.each([
        'https://works.example.com',
        'http://localhost:3000',
        'https://ever.works.example.com',
    ])('is this installation itself on %s', async (origin) => {
        await loadPlayerOn(origin);

        expect(setWasmUrl).toHaveBeenCalledExactlyOnceWith('/dotlottie-player.wasm');
    });

    it('stays as it was on app.ever.works', async () => {
        await loadPlayerOn('https://app.ever.works');

        expect(setWasmUrl).not.toHaveBeenCalled();
    });

    it('is copied from the installed player before every build', () => {
        const target = mkdtempSync(join(tmpdir(), 'dotlottie-'));
        try {
            execFileSync(process.execPath, [
                resolve(process.cwd(), 'scripts/copy-dotlottie-player.mjs'),
                target,
            ]);

            const engine = readFileSync(join(target, 'dotlottie-player.wasm'));
            expect(engine.subarray(0, 4).toString('latin1')).toBe('\0asm');
        } finally {
            rmSync(target, { recursive: true, force: true });
        }
        const { scripts } = JSON.parse(
            readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'),
        );
        expect(scripts.prebuild).toContain('scripts/copy-dotlottie-player.mjs');
        expect(scripts.predev).toContain('scripts/copy-dotlottie-player.mjs');
    });
});
