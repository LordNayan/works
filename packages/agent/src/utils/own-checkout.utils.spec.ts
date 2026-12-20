import { Logger } from '@nestjs/common';
import { withOwnCheckouts } from './own-checkout.utils';

describe('withOwnCheckouts', () => {
    const options = { userId: 'user-1', providerId: 'github', workId: 'work-1' };
    const template = { owner: 'ever-works', repo: 'template', branch: 'main' };
    const website = { owner: 'acme', repo: 'website', branch: 'main' };

    let gitFacade: { cloneOrPull: jest.Mock; removeLocalDir: jest.Mock };

    const run = (use: (dirs: string[]) => Promise<unknown>, clones = [template, website]) =>
        withOwnCheckouts(gitFacade as any, 'work:work-1:test', clones, options, use);

    const keys = () => gitFacade.cloneOrPull.mock.calls.map(([clone]) => clone.checkoutKey);

    beforeEach(() => {
        gitFacade = {
            cloneOrPull: jest.fn(async ({ repo }) => `/tmp/${repo}`),
            removeLocalDir: jest.fn().mockResolvedValue(undefined),
        };
    });

    it('hands over the folders in order, and removes them once the work is done', async () => {
        const use = jest.fn(async (dirs: string[]) => {
            expect(gitFacade.removeLocalDir).not.toHaveBeenCalled();
            return dirs.join(' ');
        });

        await expect(run(use)).resolves.toBe('/tmp/template /tmp/website');

        const [templateKey, websiteKey] = keys();
        expect(gitFacade.cloneOrPull.mock.calls).toEqual([
            [{ ...template, checkoutKey: templateKey }, options],
            [{ ...website, checkoutKey: websiteKey }, options],
        ]);
        expect(gitFacade.removeLocalDir.mock.calls).toEqual([
            ['github', 'ever-works', 'template', templateKey],
            ['github', 'acme', 'website', websiteKey],
        ]);
    });

    it('uses another key for every clone of every call', async () => {
        await Promise.all([run(async () => undefined), run(async () => undefined)]);

        expect(new Set(keys()).size).toBe(4);
        for (const key of keys()) {
            expect(key).toMatch(/^work:work-1:test:[0-9a-f]{16}$/);
        }
    });

    it('removes the folders when the work fails, and answers that failure', async () => {
        await expect(
            run(async () => {
                throw new Error('push refused');
            }),
        ).rejects.toThrow('push refused');

        expect(gitFacade.removeLocalDir).toHaveBeenCalledTimes(2);
    });

    it('removes nothing while another clone still runs, when one clone fails', async () => {
        let finishWebsite: (dir: string) => void;
        gitFacade.cloneOrPull
            .mockRejectedValueOnce(new Error('template clone failed'))
            .mockReturnValueOnce(new Promise<string>((resolve) => (finishWebsite = resolve)));
        const use = jest.fn();

        const result = run(use);
        const failed = expect(result).rejects.toThrow('template clone failed');
        await new Promise((resolve) => setImmediate(resolve));
        expect(gitFacade.removeLocalDir).not.toHaveBeenCalled();

        finishWebsite('/tmp/website');
        await failed;
        expect(use).not.toHaveBeenCalled();
        expect(gitFacade.removeLocalDir).toHaveBeenCalledTimes(2);
    });

    it('answers the result when a folder cannot be removed, and still removes the others', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        gitFacade.removeLocalDir.mockRejectedValueOnce(new Error('EBUSY'));

        await expect(run(async () => 'done')).resolves.toBe('done');

        expect(gitFacade.removeLocalDir).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('ever-works/template'));
        warn.mockRestore();
    });
});
