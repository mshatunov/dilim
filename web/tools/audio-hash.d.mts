// Type declarations for audio-hash.mjs so the in-app manifest integrity test can
// import the canonical filename derivation without pulling node types into src/.
export const VOICE: string;
export const RATE: number;
export function normalizeText(text: string): string;
export function clipHash(text: string, voice?: string, rate?: number): string;
export function clipUrl(text: string, voice?: string, rate?: number): string;
