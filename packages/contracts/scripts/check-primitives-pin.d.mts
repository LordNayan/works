/** Types of `check-primitives-pin.mjs`, for the specs that call it. */
export declare const PIN_FILE: string;
export declare function blobIdOf(bytes: Uint8Array): string;
export declare function sha256Of(bytes: Uint8Array): string;
export declare function checkPin(root?: string): string[];
