import { VOCAB } from './vocab.js';
/** The schema.org release the names are checked against. */
export const SCHEMA_ORG_VERSION = VOCAB.version;
const TYPES_LOWER = new Map(Object.keys(VOCAB.types).map((t) => [t.toLowerCase(), t]));
const PROPS_LOWER = new Map(Object.keys(VOCAB.props).map((p) => [p.toLowerCase(), p]));
const ALLOWED = new Map();
export const isSchemaType = (t) => Object.hasOwn(VOCAB.types, t);
export const isSchemaProperty = (p) => Object.hasOwn(VOCAB.props, p);
export const properType = (t) => TYPES_LOWER.get(t.toLowerCase());
export const properProperty = (p) => PROPS_LOWER.get(p.toLowerCase());
export const supersededBy = (term) => (Object.hasOwn(VOCAB.superseded, term) ? VOCAB.superseded[term] : undefined);
export const domainsOf = (p) => (Object.hasOwn(VOCAB.props, p) ? VOCAB.props[p] : []);
export const typeNames = () => Object.keys(VOCAB.types);
export const propertyNames = () => Object.keys(VOCAB.props);
/** The type and every type above it. */
export function ancestors(t) {
    const seen = new Set();
    const queue = [t];
    while (queue.length > 0) {
        const x = queue.shift();
        if (seen.has(x) || !isSchemaType(x))
            continue;
        seen.add(x);
        queue.push(...VOCAB.types[x]);
    }
    return [...seen];
}
/** Every property schema.org defines on the type or a type above it. */
export function propertiesOf(t) {
    const cached = ALLOWED.get(t);
    if (cached)
        return cached;
    const up = new Set(ancestors(t));
    const out = new Set();
    for (const [p, domains] of Object.entries(VOCAB.props))
        if (domains.some((d) => up.has(d)))
            out.add(p);
    ALLOWED.set(t, out);
    return out;
}
/** Optimal string alignment distance: insert, delete, substitute, swap neighbours. */
function distance(a, b) {
    const n = a.length;
    const m = b.length;
    if (n === 0 || m === 0)
        return Math.max(n, m);
    const d = Array.from({ length: n + 1 }, (_, i) => [i, ...new Array(m).fill(0)]);
    for (let j = 0; j <= m; j++)
        d[0][j] = j;
    for (let i = 1; i <= n; i++) {
        for (let j = 1; j <= m; j++) {
            let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
                v = Math.min(v, d[i - 2][j - 2] + 1);
            d[i][j] = v;
        }
    }
    return d[n][m];
}
/** The closest name to a typo, or undefined when nothing is close enough to be a confident guess. */
export function suggest(typo, candidates) {
    const limit = typo.length <= 4 ? 1 : typo.length >= 12 ? 3 : 2;
    const low = typo.toLowerCase();
    let best;
    let bestD = limit + 1;
    for (const c of candidates) {
        if (Math.abs(c.length - typo.length) >= bestD)
            continue;
        const dd = distance(low, c.toLowerCase());
        if (dd < bestD) {
            best = c;
            bestD = dd;
        }
    }
    return bestD <= limit ? best : undefined;
}
