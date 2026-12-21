import { describe, expect, it } from 'vitest';
import messages from '../../../messages/de.json';

describe('German side menu tooltips', () => {
    it('says collapse on the button that narrows the menu, not expand', () => {
        expect(messages.dashboard.sidebar.tooltips.collapseSidebar).toBe('Sidebar einklappen');
    });
});
