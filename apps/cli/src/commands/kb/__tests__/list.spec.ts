import { describe, expect, it } from 'vitest';
import { KB_DOCUMENT_CLASSES } from '@ever-works/contracts';
import { listCommand } from '../list';

function classExamples(): string[] {
    const classOption = listCommand.options.find((option) => option.long === '--class');
    const match = /\(e\.g\. ([^)]+)\)/.exec(String(classOption?.description));
    if (!match) {
        throw new Error('kb list --class gives no examples');
    }
    return match[1].split(', ');
}

describe('kb list --help', () => {
    it('gives only class examples the API accepts', () => {
        const acceptedClasses: readonly string[] = KB_DOCUMENT_CLASSES;

        const rejected = classExamples().filter((example) => !acceptedClasses.includes(example));

        expect(rejected).toEqual([]);
    });
});
