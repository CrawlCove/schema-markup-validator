/** Thrown when what was typed cannot be a web address. The message is written for the person who typed it. */
export declare class NotAnAddressError extends Error {
    constructor(typed: string);
}
/**
 * The full URL somebody meant. `example.com` gets https, `localhost:3000` gets
 * http, and quotes, <angle brackets> and slips in "https://" are put right.
 */
export declare function startUrl(typed: string): string;
/**
 * The address to fetch. One that is already well formed is used as typed; what
 * cannot be read is passed on, so the report says which address failed.
 */
export declare function withScheme(typed: string): string;
