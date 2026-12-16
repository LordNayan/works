import type { ExecutionContext } from '@nestjs/common';
import { SiSessionGuard } from './si-session.guard';

const guard = new SiSessionGuard();
function allowed(headers: Record<string, string>, authMethod?: string) {
    const req = { headers, user: { authMethod } };
    return guard.canActivate({
        switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext);
}
it('accepts a forwarded human session without a cookie', () => {
    expect(allowed({ authorization: 'Bearer session-value' }, 'session')).toBe(true);
});
it.each([
    {},
    { cookie: 'ambient=1' },
    { authorization: 'Bearer session-value', cookie: 'ambient=1' },
    { authorization: 'Bearer session-value, Bearer different' },
    { authorization: 'Basic username' },
    { authorization: 'Bearer ' },
])('denies ambient and ambiguous credentials %#', (headers) => {
    expect(allowed(headers as Record<string, string>, 'session')).toBe(false);
});
it.each([undefined, 'api-key', 'ever-id-delegated', 'relay'])(
    'requires the interactive session stamp %#',
    (method) => {
        expect(allowed({ authorization: 'Bearer other' }, method)).toBe(false);
    },
);
