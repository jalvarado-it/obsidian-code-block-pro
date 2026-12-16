import { describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', () => ({
	Notice: class {},
	setIcon: vi.fn(),
	setTooltip: vi.fn(),
}));

import { findTextMatches, stepMatchIndex } from './toolbar';

describe('findTextMatches', () => {
	it('matches case-insensitively across split syntax segments', () => {
		const segments = ['const ', 'foo', '.', 'Bar', ' = ', 'FOO', '.', 'bar', '();'];
		expect(findTextMatches(segments, 'foo.bar')).toEqual([
			{ startSegment: 1, startOffset: 0, endSegment: 3, endOffset: 3 },
			{ startSegment: 5, startOffset: 0, endSegment: 7, endOffset: 3 },
		]);
	});

	it('finds non-overlapping adjacent matches', () => {
		expect(findTextMatches(['aa', 'aa'], 'aa')).toEqual([
			{ startSegment: 0, startOffset: 0, endSegment: 0, endOffset: 2 },
			{ startSegment: 1, startOffset: 0, endSegment: 1, endOffset: 2 },
		]);
	});

	it('treats regex special characters as literals', () => {
		const segments = ['const re = /', '[a-z]+\\d', '(foo)/;'];
		expect(findTextMatches(segments, '[a-z]+\\d(foo)')).toEqual([
			{ startSegment: 1, startOffset: 0, endSegment: 2, endOffset: 5 },
		]);
	});

	it('handles empty and whitespace queries', () => {
		expect(findTextMatches(['  const a = 1;'], '')).toEqual([]);
		expect(findTextMatches(['  const a = 1;'], '  ')).toEqual([
			{ startSegment: 0, startOffset: 0, endSegment: 0, endOffset: 2 },
		]);
	});

	it('maps offsets safely when lowercasing expands character length', () => {
		expect(findTextMatches(['\u0130a'], 'a')).toEqual([
			{ startSegment: 0, startOffset: 1, endSegment: 0, endOffset: 2 },
		]);
		expect(findTextMatches(['\u0130a'], '\u0130')).toEqual([
			{ startSegment: 0, startOffset: 0, endSegment: 0, endOffset: 1 },
		]);
		expect(findTextMatches(['\u0130a'], 'i')).toEqual([]);
	});
});

describe('stepMatchIndex', () => {
	it('wraps forward and backward cleanly', () => {
		expect(stepMatchIndex(0, 3, 1)).toBe(1);
		expect(stepMatchIndex(2, 3, 1)).toBe(0);
		expect(stepMatchIndex(0, 3, -1)).toBe(2);
		expect(stepMatchIndex(1, 3, -1)).toBe(0);
	});

	it('handles empty and uninitialized states', () => {
		expect(stepMatchIndex(0, 0, 1)).toBe(-1);
		expect(stepMatchIndex(-1, 3, 1)).toBe(0);
		expect(stepMatchIndex(-1, 3, -1)).toBe(2);
	});
});
