/** The schema.org release the names are checked against. */
export declare const SCHEMA_ORG_VERSION: string;
export declare const isSchemaType: (t: string) => boolean;
export declare const isSchemaProperty: (p: string) => boolean;
export declare const properType: (t: string) => string | undefined;
export declare const properProperty: (p: string) => string | undefined;
export declare const supersededBy: (term: string) => string | undefined;
export declare const domainsOf: (p: string) => string[];
export declare const typeNames: () => string[];
export declare const propertyNames: () => string[];
/** The type and every type above it. */
export declare function ancestors(t: string): string[];
/** Every property schema.org defines on the type or a type above it. */
export declare function propertiesOf(t: string): Set<string>;
/** The closest name to a typo, or undefined when nothing is close enough to be a confident guess. */
export declare function suggest(typo: string, candidates: Iterable<string>): string | undefined;
