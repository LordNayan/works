/** A release is an approved projection, independent of the inference provider. */
export const WORK_SI_MODEL = 'Qwen/Qwen4-35B-A3B' as const;

export interface WorkSiSource {
	slug: string;
	title: string;
	description: string;
}

export interface WorkSiCandidate {
	comparison?: {
		revision: number;
		releaseId?: string;
		retained: string[];
		changed: string[];
	};
	digest: string;
	sources: WorkSiSource[];
}

export interface WorkSiStatus {
	feedbackAvailable?: boolean;
	trainingAvailable?: boolean;
	discoverable?: boolean;
	revision: number;
	model: typeof WORK_SI_MODEL;
	profiles: { id: string; label: string }[];
	origin: string;
	requestLimit: number;
	release?: {
		id: string;
		profile: string;
		sourceCount: number;
		activatedAt: string;
		remaining: number;
		public: boolean;
	};
}

export interface WorkSiActivation {
	profile: string;
	revision: number;
	digest: string;
	slugs: string[];
}

export interface WorkSiQuestion {
	question: string;
	locale?: string;
	cursor?: string;
}

export interface WorkSiAnswer {
	answer: string;
	work_si_release: string;
	claims: {
		source: string;
		path: string;
		digest: string;
		/** Half-open UTF-16 offsets into the description of this release's source. */
		span?: { field: 'description'; start: number; end: number };
	}[];
	cursor?: string;
	canvas?:
		| { type: 'page'; path: string }
		| { type: 'list'; title: string; items: { title: string; description: string; path: string }[] };
}

export interface WorkSiTrainingExample {
	sourceRef: string;
	classRef: 'directory';
	rightsRef: string;
	prompt: string;
	answer: string;
}

export interface WorkSiTrainingProgress {
	provider: 'local' | 'customer' | 'runpod' | 'tinker';
	stage: 'preparing' | 'running' | 'review' | 'registered' | 'cancelled' | 'stopped' | 'expired';
	attempt: 1 | 2;
	reservedUnits: number;
	wiped: boolean;
	usage?: { units: number; microUsd: number };
}

export interface WorkSiTrainingView {
	/** Missing when disabled. Null means no current, verifiable job summary. */
	progress?: WorkSiTrainingProgress | null;
	revision: number;
	digest: string;
	releaseId: string;
	policyEpoch: number;
	licenseExpiry: number;
	examples: WorkSiTrainingExample[];
	approval?: { consentRef: string; expiresAt: number; sourceRefs: string[] };
}

export type WorkSiTrainingDecision =
	| { action: 'withdraw'; revision: number }
	| { action: 'approve'; revision: number; digest: string; sourceRefs: string[]; confirmRights: true };

export type WorkSiReportReason = 'incorrect' | 'stale' | 'citation';
export type WorkSiResolution = 'reviewed' | 'dismissed';

/** A short-lived invitation for a signed-in member, never a training grant. */
export interface WorkSiFeedbackTicket {
	nonce: string;
	expiresAt: number;
	target: 'work' | 'global';
	sources: string[];
	mac: string;
}

export interface WorkSiReport {
	id: string;
	target: WorkSiFeedbackTicket['target'];
	sources: string[];
	reason: WorkSiReportReason;
}
