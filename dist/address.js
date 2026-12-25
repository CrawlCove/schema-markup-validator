/** Thrown when what was typed cannot be a web address. The message is written for the person who typed it. */
export class NotAnAddressError extends Error {
    constructor(typed) {
        super(`"${typed}" is not a web address. Give one such as https://example.com`);
        this.name = 'NotAnAddressError';
    }
}
/** A host on this machine or this network, which rarely has https. */
const LOCAL_HOST = /^(?:localhost|[^/:]+\.(?:localhost|local|test)|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|\[::1\])(?=[:/?#]|$)/i;
/**
 * The full URL somebody meant. `example.com` gets https, `localhost:3000` gets
 * http, and quotes, <angle brackets> and slips in "https://" are put right.
 */
export function startUrl(typed) {
    let s = typed
        .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
        .trim()
        .replace(/^["'<\u201C\u2018]+|["'>\u201D\u2019,;]+$/g, '')
        .replace(/^(https?):?[\\/]{2,}/i, '$1://')
        .replace(/^(?:https?:\/*)+(?=https?:\/\/)/i, '')
        .replace(/^\/\/(?=[^/\s]+\.)/, 'https://');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
        // Without a scheme it has to look like a host: "my shop" and "./index.html" do not.
        if (!LOCAL_HOST.test(s) && !/^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}(?=[:/?#]|$)/u.test(s))
            throw new NotAnAddressError(typed);
        s = (LOCAL_HOST.test(s) ? 'http://' : 'https://') + s;
    }
    let url;
    try {
        url = new URL(s);
    }
    catch {
        throw new NotAnAddressError(typed);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
        throw new NotAnAddressError(typed);
    return url.href;
}
/**
 * The address to fetch. One that is already well formed is used as typed; what
 * cannot be read is passed on, so the report says which address failed.
 */
export function withScheme(typed) {
    const s = typed.trim();
    if (/^https?:\/\/(?!https?:?\/)[^\s<>"']+$/i.test(s))
        return s;
    try {
        return startUrl(s);
    }
    catch {
        return /^https?:\/\//i.test(s) ? s : `https://${s}`;
    }
}
