import { describe, it, expect } from 'vitest';
import {
	itemDataSchema,
	itemDataWithCategoriesAndTagsSchema,
	parseGeneratedItem
} from '../schemas/item-extraction.schemas';

describe('parseGeneratedItem', () => {
	const unknownFields = {
		source_url: null,
		featured: null,
		brand: null,
		brand_logo_url: null,
		images: null
	};

	it('gives a null field its default, or undefined when it has none', () => {
		const item = parseGeneratedItem(itemDataSchema, {
			name: 'Stoneware Mug',
			description: 'A wheel-thrown mug',
			...unknownFields
		});

		expect(item).toEqual({
			name: 'Stoneware Mug',
			description: 'A wheel-thrown mug',
			source_url: undefined,
			featured: false,
			brand: undefined,
			brand_logo_url: undefined,
			images: []
		});
	});

	it('keeps a tagged item whose brand, logo and collection are null', () => {
		const item = parseGeneratedItem(itemDataWithCategoriesAndTagsSchema, {
			name: 'Speckled Bowl',
			description: 'A hand-glazed serving bowl',
			slug: 'speckled-bowl',
			category: 'Bowls',
			tags: ['stoneware'],
			collection: null,
			...unknownFields
		});

		expect(item).toMatchObject({ name: 'Speckled Bowl', category: 'Bowls', tags: ['stoneware'], images: [] });
		expect(item.collection).toBeUndefined();
		expect(item.brand).toBeUndefined();
	});

	it('still refuses a null on a field the schema requires', () => {
		const parse = () =>
			parseGeneratedItem(itemDataWithCategoriesAndTagsSchema, {
				name: 'Speckled Bowl',
				description: 'A hand-glazed serving bowl',
				slug: 'speckled-bowl',
				category: null,
				tags: [],
				...unknownFields
			});

		expect(parse).toThrow();
	});
});
