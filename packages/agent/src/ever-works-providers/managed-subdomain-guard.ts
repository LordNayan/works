/**
 * Shared rules for the managed subdomains under the platform's root domain (`<label>.ever.works`)
 * and the apps zone (`<label>.ever.app`).
 *
 * Dependency-free on purpose: `SubdomainAllocator` (automatic allocation), the Cloudflare DNS
 * provider, `ManagedSubdomainService` (explicit rename in the API), the App hosts service and the
 * apps-domain DNS service all read the same list, and API unit tests can load this file without
 * the rest of the providers barrel.
 */

/**
 * Platform services that also run per environment, as `<name>-dev` / `<name>-stage` and the
 * dashless `<name>dev` / `<name>stage`. Each base name and every variant is reserved.
 */
const PLATFORM_SERVICE_LABELS = [
    'www',
    'api',
    'app',
    'admin',
    'auth',
    'docs',
    'mcp',
    'status',
    'platform',
    'dashboard',
] as const;

/** Per-environment suffixes the platform's own hosts use. */
const ENVIRONMENT_SUFFIXES = ['-dev', '-stage', 'dev', 'stage'] as const;

/** Infrastructure names that have no per-environment copies. */
const INFRASTRUCTURE_LABELS = [
    'mail',
    'cdn',
    'static',
    'root',
    'mx',
    'ns',
    'ns1',
    'ns2',
    'lb',
    // Where programs and people get our releases.
    'update',
    'updates',
    'download',
    'downloads',
    'releases',
    'desktop',
] as const;

/**
 * Account, sign-in and payment names. A tenant site at `login.ever.works` or `billing.ever.works`
 * would look like the platform's own page, so none of these can be a managed subdomain.
 *
 * They are not platform services and have no per-environment copies, so, like
 * {@link INFRASTRUCTURE_LABELS}, only the names themselves are reserved (no `login-dev`).
 */
const ACCOUNT_LABELS = [
    'login',
    'signin',
    'sign-in',
    'signup',
    'sign-up',
    'register',
    'account',
    'accounts',
    'billing',
    'pay',
    'payment',
    'payments',
    'checkout',
    'sso',
    'oauth',
    'id',
    'identity',
    'password',
    'reset',
    'verify',
    'security',
    'secure',
    'support',
    'help',
    'portal',
    'console',
    'my',
] as const;

/**
 * Labels a tenant can never claim, whether through `SubdomainAllocator` or an explicit
 * `PUT /api/deploy/works/:id/subdomain`. The zone probe (`recordExists`) already refuses any
 * hostname that exists; this list also keeps the platform's names while no record exists for
 * them (a host being moved, an environment not created yet).
 *
 * Exact names only: the label shapes another product owns ({@link SHARED_ZONE_RESERVED_STEMS})
 * are matched by {@link isReservedSubdomainLabel}, which every caller uses.
 */
export const RESERVED_SUBDOMAIN_LABELS: ReadonlySet<string> = new Set<string>([
    ...PLATFORM_SERVICE_LABELS,
    ...PLATFORM_SERVICE_LABELS.flatMap((name) =>
        ENVIRONMENT_SUFFIXES.map((suffix) => `${name}${suffix}`),
    ),
    ...INFRASTRUCTURE_LABELS,
    ...ACCOUNT_LABELS,
]);

/**
 * Label stems another product owns in a zone it shares with Ever Works. Ever One's hosted sites
 * live on the shared apps zone (`ever.app`) and every one of their labels starts with `one-`
 * (`one-<project>`, `one-stage-<project>`, `one-dev-<project>`). The cluster passes every name
 * that has no exact Ingress on to those sites, and an exact host wins, so a Works App holding
 * such a label would silently take a site's hostname and traffic.
 *
 * The stem itself and every `<stem>-…` label are reserved; a label that merely contains the
 * stem's letters (`onepager`, `someone-x`, `my-one`) is not.
 */
export const SHARED_ZONE_RESERVED_STEMS = ['one'] as const;

/**
 * `true` iff `label` (any case, surrounding spaces ignored) is reserved: a platform name from
 * {@link RESERVED_SUBDOMAIN_LABELS}, or a stem from {@link SHARED_ZONE_RESERVED_STEMS} alone or
 * followed by `-`.
 */
export function isReservedSubdomainLabel(label: string | null | undefined): boolean {
    const normalized = (label ?? '').trim().toLowerCase();
    return (
        RESERVED_SUBDOMAIN_LABELS.has(normalized) ||
        SHARED_ZONE_RESERVED_STEMS.some(
            (stem) => normalized === stem || normalized.startsWith(`${stem}-`),
        )
    );
}

/**
 * Compare two DNS record contents (CNAME targets or IPs) the way DNS does: case-insensitive and
 * ignoring a trailing root dot. Empty values never match.
 */
export function sameDnsContent(
    a: string | null | undefined,
    b: string | null | undefined,
): boolean {
    const normalize = (value: string | null | undefined) =>
        (value ?? '').trim().toLowerCase().replace(/\.$/, '');
    const left = normalize(a);
    return left.length > 0 && left === normalize(b);
}

/**
 * Thrown when a DNS write would repoint or delete a record that is not the platform's managed
 * record: the hostname already exists in the zone and points somewhere other than the managed
 * target. Callers map it to 409 (rename) or skip the host (deploy).
 */
export class DnsRecordConflictError extends Error {
    constructor(
        readonly host: string,
        readonly existingType: string,
        readonly existingContent: string,
    ) {
        super(
            `DNS record ${host} already exists (${existingType} -> ${existingContent}) and is not managed by this provider; refusing to change it`,
        );
        this.name = 'DnsRecordConflictError';
    }
}
