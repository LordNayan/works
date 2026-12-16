// Exercises a signed-in consultation on the HTTP fixture and its owner-only report queue.
async function checkFeedback(
    admin: string,
    headers: Record<string, string>,
    ticket: Record<string, unknown>,
    releaseId: string,
) {
    const url = admin + '/feedback';
    const send = (method: string, body: object, identity = headers) =>
        fetch(url, { method, headers: identity, body: JSON.stringify(body) });
    const other = { ...headers, authorization: 'Bearer viewer' };
    const input = { ticket, reason: 'citation' };
    expect((await send('POST', { ...input, question: 'PRIVATE_NOTE' })).status).toBe(400);
    expect((await send('POST', { ...input, reason: 'train' })).status).toBe(400);
    expect(
        (await send('POST', { ...input, ticket: { ...ticket, sources: ['other'] } })).status,
    ).toBe(400);
    expect((await send('POST', input, other)).status).toBe(400);
    expect((await fetch(url, { headers: other })).status).toBe(404);
    expect((await send('POST', input)).status).toBe(200);
    expect((await send('POST', input)).status).toBe(409);
    const response = await fetch(url, { headers });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const page = await response.json();
    expect(page).toEqual({
        releaseId,
        reports: [
            { id: expect.any(String), reason: 'citation', target: 'work', sources: ['clock'] },
        ],
    });
    const id = page.reports[0].id;
    const review = { id, decision: 'dismissed' };
    expect((await send('PUT', review, other)).status).toBe(404);
    expect((await send('PUT', { id, decision: 'train' })).status).toBe(400);
    expect((await send('PUT', review)).status).toBe(200);
    expect((await send('PUT', review)).status).toBe(409);
    expect((await (await fetch(url, { headers })).json()).reports).toEqual([]);
    process.env.WORK_SI_FEEDBACK_ENABLED = 'false';
    try {
        expect((await fetch(url, { headers })).status).toBe(404);
        expect((await send('POST', input)).status).toBe(404);
    } finally {
        process.env.WORK_SI_FEEDBACK_ENABLED = 'true';
    }
}

export async function checkMember(admin: string, headers: Record<string, string>, origin: string) {
    const url = admin + '/consultation';
    const view = await (await fetch(url, { headers })).json();
    expect(view).toEqual({
        releaseId: expect.any(String),
        organizationId: 'org-a',
        origin,
        global: true,
    });
    const ask = (patch: object) =>
        fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                question: 'What is Clock?',
                target: 'work',
                releaseId: view.releaseId,
                ...patch,
            }),
        });
    expect((await ask({ target: 'company' })).status).toBe(400);
    expect((await ask({ releaseId: 'stale' })).status).toBe(400);
    expect((await ask({ history: ['PRIVATE_NOTE'] })).status).toBe(400);
    const response = await ask({});
    expect(response.status).toBe(200);
    const answer = await response.json();
    await checkFeedback(admin, headers, answer.feedback, view.releaseId);
    expect(answer).toMatchObject({
        work_si_release: view.releaseId,
        claims: [{ source: 'clock' }],
    });
}
