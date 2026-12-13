import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DesktopBridge } from '../../shared/ipc-contract';
import { WizardView } from './WizardView';

describe('WizardView', () => {
	it('says on the first screen that the app has no warranty and links the license', () => {
		// Server rendering runs no effect, so the bridge is never called.
		const html = renderToStaticMarkup(
			createElement(WizardView, { bridge: {} as DesktopBridge, onCompleted: () => undefined })
		);

		expect(html).toContain('free software without any warranty');
		expect(html).toContain('href="https://github.com/ever-co/works/blob/develop/LICENSE" target="_blank"');
	});
});
