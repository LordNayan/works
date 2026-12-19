/**
 * Types of the JSON rule tables of the pinned copy of `@ever-co/app-spec` (src/vendor/primitives/app-spec).
 *
 * The copy is type-checked in its own repository, with the TypeScript version that repository uses. This package uses
 * an older one, which infers the type of `rights.json` (an array of differently shaped entries) in a way that the
 * copy's `rights.ts` cannot assign to its own `Text[]`. The copy may not be changed by one byte, so this package does
 * not let TypeScript infer the tables (`resolveJsonModule` is off) and gives each one the type its code reads instead.
 * The bundler and the test runners load the real JSON files.
 */
declare module '*/rights.json' {
	const texts: readonly {
		readonly kind: string;
		readonly sentence: string;
		readonly names?: Readonly<Record<string, string>>;
		readonly none?: string;
		readonly all?: string;
		readonly withheld?: boolean;
	}[];
	export default texts;
}

declare module '*/rules.json' {
	const catalogue: { readonly newest: number; readonly codes: readonly unknown[] };
	export default catalogue;
}

declare module '*/schema.json' {
	const schema: Readonly<Record<string, unknown>>;
	export default schema;
}

declare module '*/categories.json' {
	const categories: readonly string[];
	export default categories;
}
