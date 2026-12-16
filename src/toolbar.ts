import { Notice, setIcon, setTooltip } from 'obsidian';
import {
	getLanguageBadge,
	getLanguageExtension,
	getLanguageIconId,
	getLanguageLabel,
	normalizeLanguage,
} from './language';
import type { CodeBlockProSettings } from './settings';

const PREFIX = 'cbp';
const COPIED_FEEDBACK_MS = 1500;
const SEARCH_HIGHLIGHT_NAME = `${PREFIX}-search`;
const SEARCH_ACTIVE_HIGHLIGHT_NAME = `${PREFIX}-search-active`;

const activeSearchByDoc = new WeakMap<Document, () => void>();
const searchCleanupByToolbar = new WeakMap<HTMLElement, () => void>();

export interface SearchMatchSpan {
	startSegment: number;
	startOffset: number;
	endSegment: number;
	endOffset: number;
}

interface CopyFeedbackState {
	timer?: number;
}

export interface ToolbarOptions {
	settings: CodeBlockProSettings;
	language: string;
	codeText: string;
	title?: string;
	lineCount?: number;
	collapsible?: boolean;
	refreshable?: boolean;
	onRefresh?: () => void;
	getSearchRoots?: () => HTMLElement[];
}

/**
 * Build the toolbar shown above a code block.
 *
 * Returns null when the current settings would render an empty toolbar, so
 * callers can skip the block entirely.
 */
export function createToolbar(options: ToolbarOptions): HTMLElement | null {
	const { settings, codeText, collapsible = false } = options;
	const displayLanguage = getLanguageLabel(options.language);
	const normalizedLanguage = normalizeLanguage(options.language) || 'text';
	const showLanguage = settings.showLanguageLabel;
	const showDownload = settings.showDownloadButton;
	const displayTitle = settings.showBlockTitle ? (options.title ?? '').trim() : '';
	const lineCount = options.lineCount ?? (collapsible ? countLines(codeText) : 0);
	const showCollapse =
		collapsible &&
		lineCount > settings.collapseAfterLines &&
		lineCount > settings.collapsedLines;
	const refresh = options.onRefresh;
	const showRefresh =
		options.refreshable === true &&
		typeof refresh === 'function' &&
		(settings.showCopyButton || showLanguage || showCollapse || showDownload || !!displayTitle);

	if (
		!settings.showCopyButton &&
		!showLanguage &&
		!showCollapse &&
		!showDownload &&
		!displayTitle
	) {
		return null;
	}

	const toolbar = createDiv({ cls: `${PREFIX}-toolbar` });

	if (showLanguage) {
		const languageEl = toolbar.createDiv({ cls: `${PREFIX}-language` });

		languageEl.createSpan({
			cls: `${PREFIX}-language-badge`,
			text: getLanguageBadge(options.language),
			attr: {
				'aria-hidden': 'true',
				'data-language': normalizedLanguage,
			},
		});

		const pill = languageEl.createDiv({ cls: `${PREFIX}-language-pill` });
		const iconEl = pill.createSpan({
			cls: `${PREFIX}-language-icon`,
			attr: { 'aria-hidden': 'true' },
		});

		setLanguageIcon(iconEl, displayLanguage);
		pill.createSpan({ cls: `${PREFIX}-language-label`, text: displayLanguage });
	}

	if (displayTitle) {
		addToolbarTitle(toolbar, displayTitle);
	}

	const actions = toolbar.createDiv({ cls: `${PREFIX}-actions` });

	if (showRefresh && refresh) {
		addRefreshButton(actions, refresh);
	}

	addSearchControls(toolbar, actions, options.getSearchRoots);

	if (settings.showCopyButton) {
		addCopyButton(actions, codeText, displayLanguage);
	}

	if (showDownload) {
		addDownloadButton(actions, codeText, options.language);
	}

	if (showCollapse) {
		addCollapseButton(actions);
	}

	return toolbar;
}

/**
 * Add the optional block title after the language pill and before the actions.
 * Used both when the toolbar is created and when a deferred title resolves.
 */
export function addToolbarTitle(toolbar: HTMLElement, title: string): void {
	const displayTitle = title.trim();

	if (!displayTitle || toolbar.querySelector(`.${PREFIX}-title`)) {
		return;
	}

	const titleEl = toolbar.createDiv({ cls: `${PREFIX}-title`, text: displayTitle });
	const actions = toolbar.querySelector(`.${PREFIX}-actions`);

	setTooltip(titleEl, displayTitle);

	if (actions) {
		toolbar.insertBefore(titleEl, actions);
	}
}

export function countLines(codeText: string): number {
	const trimmed = codeText.endsWith('\n') ? codeText.slice(0, -1) : codeText;
	return Math.max(1, trimmed.split('\n').length);
}

/**
 * Clear any active in-block search highlights owned by a toolbar container.
 */
export function clearToolbarSearch(container: HTMLElement): void {
	const toolbar = container.classList.contains(`${PREFIX}-toolbar`)
		? container
		: container.querySelector<HTMLElement>(`.${PREFIX}-toolbar`);

	if (!toolbar) {
		return;
	}

	searchCleanupByToolbar.get(toolbar)?.();
}

function setLanguageIcon(iconEl: HTMLElement, language: string): void {
	setIcon(iconEl, getLanguageIconId(language));

	if (!iconEl.querySelector('svg')) {
		setIcon(iconEl, 'code-2');
	}

	if (!iconEl.querySelector('svg')) {
		iconEl.setText('</>');
	}
}

function addRefreshButton(actions: HTMLElement, onRefresh: () => void): void {
	const label = 'Refresh line numbers';
	const button = createIconButton(actions, `${PREFIX}-refresh`, 'refresh-cw', label);
	let feedbackTimer: number | undefined;

	button.addEventListener('click', () => {
		onRefresh();
		button.addClass('is-refreshing');

		if (feedbackTimer !== undefined) {
			window.clearTimeout(feedbackTimer);
		}

		feedbackTimer = window.setTimeout(() => {
			button.removeClass('is-refreshing');
			feedbackTimer = undefined;
		}, 450);
	});
}

function addCopyButton(actions: HTMLElement, codeText: string, language: string): void {
	const label = getCopyLabel(language);
	const feedback: CopyFeedbackState = {};
	const button = actions.createEl('button', {
		cls: `${PREFIX}-icon-button ${PREFIX}-copy`,
		attr: {
			type: 'button',
			'aria-label': label,
		},
	});
	const iconEl = button.createSpan({
		cls: `${PREFIX}-button-icon`,
		attr: { 'aria-hidden': 'true' },
	});
	const status = actions.createSpan({
		cls: `${PREFIX}-status`,
		attr: {
			role: 'status',
			'aria-live': 'polite',
			'aria-atomic': 'true',
		},
	});

	setIcon(iconEl, 'copy');
	setTooltip(button, label);

	button.addEventListener('click', () => {
		void copyCode(codeText, button, iconEl, status, language, feedback);
	});
}

function addDownloadButton(actions: HTMLElement, codeText: string, language: string): void {
	const button = createIconButton(actions, `${PREFIX}-download`, 'download', 'Download code');

	button.addEventListener('click', () => {
		downloadCode(codeText, language, button.ownerDocument);
	});
}

function downloadCode(codeText: string, language: string, doc: Document): void {
	const filename = `code.${getLanguageExtension(language)}`;
	const blob = new Blob([codeText], { type: 'text/plain;charset=utf-8' });
	const urlApi = doc.defaultView?.URL ?? URL;
	const url = urlApi.createObjectURL(blob);
	const anchor = doc.body.createEl('a', {
		attr: {
			href: url,
			download: filename,
			hidden: '',
		},
	});

	anchor.click();
	anchor.remove();

	window.setTimeout(() => {
		urlApi.revokeObjectURL(url);
	}, 0);
}

function addCollapseButton(actions: HTMLElement): void {
	const button = createIconButton(
		actions,
		`${PREFIX}-collapse`,
		'chevron-down',
		'Collapse code block',
	);

	button.setAttribute('aria-expanded', 'true');

	button.addEventListener('click', () => {
		const block = button.closest<HTMLElement>(`.${PREFIX}-block`);

		if (!block) {
			return;
		}

		setCollapsed(block, !block.classList.contains('is-collapsed'));
	});
}

/**
 * Apply a collapse state to an existing block and keep its control in sync.
 * Shared by the collapse button and the state restoration after a rerender.
 */
export function setCollapsed(block: HTMLElement, collapsed: boolean): void {
	block.classList.toggle('is-collapsed', collapsed);

	const area = block.querySelector<HTMLElement>(`.${PREFIX}-code-area`);

	if (area) {
		area.scrollTop = 0;
	}

	const button = block.querySelector<HTMLButtonElement>(`.${PREFIX}-collapse`);

	if (!button) {
		return;
	}

	const label = collapsed ? 'Expand code block' : 'Collapse code block';

	setIcon(button, collapsed ? 'chevron-up' : 'chevron-down');
	setTooltip(button, label);
	button.setAttribute('aria-label', label);
	button.setAttribute('aria-expanded', String(!collapsed));
}

function createIconButton(
	parent: HTMLElement,
	className: string,
	icon: string,
	label: string,
): HTMLButtonElement {
	const button = parent.createEl('button', {
		cls: `${PREFIX}-icon-button ${className}`,
		attr: {
			type: 'button',
			'aria-label': label,
		},
	});

	setIcon(button, icon);
	setTooltip(button, label);
	return button;
}

async function copyCode(
	codeText: string,
	button: HTMLButtonElement,
	iconEl: HTMLElement,
	status: HTMLElement,
	language: string,
	feedback: CopyFeedbackState,
): Promise<void> {
	try {
		await navigator.clipboard.writeText(codeText);
	} catch {
		new Notice('Could not copy the code block.');
		return;
	}

	button.addClass('is-copied');
	setIcon(iconEl, 'check');
	setTooltip(button, 'Copied');
	button.setAttribute('aria-label', 'Copied');
	status.setText('Copied to clipboard');

	if (feedback.timer !== undefined) {
		window.clearTimeout(feedback.timer);
	}

	feedback.timer = window.setTimeout(() => {
		const label = getCopyLabel(language);

		button.removeClass('is-copied');
		setIcon(iconEl, 'copy');
		setTooltip(button, label);
		button.setAttribute('aria-label', label);
		status.setText('');
		feedback.timer = undefined;
	}, COPIED_FEEDBACK_MS);
}

function getCopyLabel(language: string): string {
	return language === 'text' ? 'Copy code block' : `Copy ${language} code block`;
}

function addSearchControls(
	toolbar: HTMLElement,
	actions: HTMLElement,
	getSearchRoots?: () => HTMLElement[],
): void {
	const toggleButton = createIconButton(
		actions,
		`${PREFIX}-search-toggle`,
		'search',
		'Search in code block',
	);
	toggleButton.setAttribute('aria-expanded', 'false');

	const searchBar = toolbar.createDiv({
		cls: `${PREFIX}-search-bar`,
		attr: { hidden: '' },
	});

	const input = searchBar.createEl('input', {
		cls: `${PREFIX}-search-input`,
		attr: {
			type: 'text',
			placeholder: 'Find in block...',
			'aria-label': 'Search in code block',
			spellcheck: 'false',
			autocomplete: 'off',
		},
	});

	const counter = searchBar.createSpan({
		cls: `${PREFIX}-search-count`,
		attr: { 'aria-live': 'polite' },
	});

	const prevButton = createIconButton(
		searchBar,
		`${PREFIX}-search-prev`,
		'chevron-up',
		'Previous match',
	);
	const nextButton = createIconButton(
		searchBar,
		`${PREFIX}-search-next`,
		'chevron-down',
		'Next match',
	);
	const closeButton = createIconButton(
		searchBar,
		`${PREFIX}-search-close`,
		'x',
		'Close search',
	);

	prevButton.disabled = true;
	nextButton.disabled = true;

	let isOpen = false;
	let activeDoc: Document | null = null;
	let matches: Range[] = [];
	let activeIndex = -1;

	const resolveRoots = (): HTMLElement[] => {
		if (getSearchRoots) {
			return getSearchRoots();
		}

		const block = toolbar.closest<HTMLElement>(`.${PREFIX}-block`);
		const code = block?.querySelector<HTMLElement>(`.${PREFIX}-code-area > pre > code`);
		return code ? [code] : [];
	};

	const updateCounter = (): void => {
		if (!input.value) {
			counter.setText('');
			counter.removeClass('is-empty');
		} else if (matches.length === 0) {
			counter.setText('0/0');
			counter.addClass('is-empty');
		} else {
			counter.setText(`${activeIndex + 1}/${matches.length}`);
			counter.removeClass('is-empty');
		}

		prevButton.disabled = matches.length === 0;
		nextButton.disabled = matches.length === 0;
	};

	const applyHighlights = (): void => {
		const doc = activeDoc ?? toolbar.ownerDocument;
		if (activeSearchByDoc.get(doc) !== deactivate) {
			return;
		}

		const registry = getHighlightRegistry(doc);
		if (!registry) {
			return;
		}

		const activeRange = activeIndex >= 0 ? matches[activeIndex] : undefined;
		if (!activeRange || !isValidRange(activeRange)) {
			clearSearchHighlights(doc);
			return;
		}

		const otherRanges = matches.filter(
			(range, index) => index !== activeIndex && isValidRange(range),
		);
		if (otherRanges.length > 0) {
			const allHighlight = createHighlight(doc, otherRanges);
			if (allHighlight) {
				registry.set(SEARCH_HIGHLIGHT_NAME, allHighlight);
			}
		} else {
			registry.delete(SEARCH_HIGHLIGHT_NAME);
		}

		const activeHighlight = createHighlight(doc, [activeRange]);
		if (activeHighlight) {
			activeHighlight.priority = 1;
			registry.set(SEARCH_ACTIVE_HIGHLIGHT_NAME, activeHighlight);
		}
	};

	const revealActiveMatch = (): void => {
		const activeRange = activeIndex >= 0 ? matches[activeIndex] : undefined;
		if (!activeRange || !isValidRange(activeRange)) {
			return;
		}

		const block = toolbar.closest<HTMLElement>(`.${PREFIX}-block`);
		if (block?.classList.contains('is-collapsed')) {
			setCollapsed(block, false);
		}

		scrollRangeIntoView(activeRange);
	};

	const runSearch = (preserveIndex = false): void => {
		if (!isOpen || !toolbar.isConnected) {
			closeSearch(false);
			return;
		}

		const query = input.value;
		if (!query) {
			matches = [];
			activeIndex = -1;
			applyHighlights();
			updateCounter();
			return;
		}

		matches = findMatchesInRoots(resolveRoots(), query, toolbar.ownerDocument);
		if (matches.length === 0) {
			activeIndex = -1;
		} else if (preserveIndex && activeIndex >= 0) {
			activeIndex = Math.min(activeIndex, matches.length - 1);
		} else {
			activeIndex = 0;
		}

		applyHighlights();
		updateCounter();
		revealActiveMatch();
	};

	const stepMatch = (delta: number): void => {
		if (!isOpen || !toolbar.isConnected) {
			closeSearch(false);
			return;
		}

		if (!input.value) {
			return;
		}

		if (matches.length === 0 || !matches.every(isValidRange)) {
			runSearch(true);
			if (matches.length === 0) {
				return;
			}
		}

		activeIndex = stepMatchIndex(activeIndex, matches.length, delta);
		applyHighlights();
		updateCounter();
		revealActiveMatch();
	};

	const closeSearch = (restoreFocus: boolean): void => {
		const doc = activeDoc ?? toolbar.ownerDocument;
		if (activeSearchByDoc.get(doc) === deactivate) {
			clearSearchHighlights(doc);
			activeSearchByDoc.delete(doc);
		}

		activeDoc = null;
		if (!isOpen) {
			return;
		}

		isOpen = false;
		matches = [];
		activeIndex = -1;
		input.value = '';
		updateCounter();
		searchBar.setAttribute('hidden', '');
		toggleButton.removeClass('is-active');
		toggleButton.setAttribute('aria-expanded', 'false');

		if (restoreFocus && toggleButton.isConnected) {
			toggleButton.focus();
		}
	};

	const deactivate = (): void => {
		closeSearch(false);
	};

	const openSearch = (): void => {
		const doc = toolbar.ownerDocument;
		const previous = activeSearchByDoc.get(doc);
		if (previous && previous !== deactivate) {
			previous();
		}

		activeDoc = doc;
		activeSearchByDoc.set(doc, deactivate);
		isOpen = true;
		searchBar.removeAttribute('hidden');
		toggleButton.addClass('is-active');
		toggleButton.setAttribute('aria-expanded', 'true');
		input.focus();
		input.select();

		if (input.value) {
			runSearch();
		}
	};

	searchCleanupByToolbar.set(toolbar, deactivate);

	const stopEvent = (event: Event): void => {
		event.stopPropagation();
	};

	toggleButton.addEventListener('mousedown', stopEvent);
	toggleButton.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' || event.key === ' ') {
			event.stopPropagation();
		}
	});
	toggleButton.addEventListener('click', (event) => {
		event.stopPropagation();
		if (isOpen) {
			closeSearch(true);
		} else {
			openSearch();
		}
	});

	searchBar.addEventListener('mousedown', stopEvent);
	searchBar.addEventListener('click', stopEvent);
	searchBar.addEventListener('keydown', (event) => {
		event.stopPropagation();

		if (event.key === 'Escape') {
			event.preventDefault();
			closeSearch(true);
		}
	});

	input.addEventListener('input', () => {
		runSearch();
	});

	input.addEventListener('keydown', (event) => {
		if (
			event.key === 'Enter' &&
			!event.isComposing &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey
		) {
			event.preventDefault();
			stepMatch(event.shiftKey ? -1 : 1);
		}
	});

	prevButton.addEventListener('click', () => stepMatch(-1));
	nextButton.addEventListener('click', () => stepMatch(1));
	closeButton.addEventListener('click', () => closeSearch(true));
}

export function stepMatchIndex(current: number, total: number, delta: number): number {
	if (total <= 0) {
		return -1;
	}

	if (current < 0) {
		return delta < 0 ? total - 1 : 0;
	}

	return (((current + delta) % total) + total) % total;
}

export function findTextMatches(
	segments: readonly string[],
	query: string,
): SearchMatchSpan[] {
	const needle = query.toLowerCase();
	if (!needle) {
		return [];
	}

	const bounds: Array<{ start: number; end: number; map?: number[] }> = [];
	const parts: string[] = [];
	let offset = 0;

	for (const text of segments) {
		const lower = text.toLowerCase();
		let map: number[] | undefined;

		if (lower.length !== text.length) {
			map = [];
			for (let i = 0; i < text.length; i++) {
				const expanded = text.charAt(i).toLowerCase().length;
				for (let j = 0; j < expanded; j++) {
					map.push(i);
				}
			}
			map.push(text.length);
		}

		bounds.push({ start: offset, end: offset + lower.length, map });
		parts.push(lower);
		offset += lower.length;
	}

	const haystack = parts.join('');
	const matches: SearchMatchSpan[] = [];
	let searchFrom = 0;
	let segIndex = 0;

	while (searchFrom <= haystack.length - needle.length) {
		const matchStart = haystack.indexOf(needle, searchFrom);
		if (matchStart === -1) {
			break;
		}

		const matchEnd = matchStart + needle.length;
		while (segIndex < bounds.length && (bounds[segIndex]?.end ?? 0) <= matchStart) {
			segIndex++;
		}

		let endSegIndex = segIndex;
		while (endSegIndex < bounds.length && (bounds[endSegIndex]?.end ?? 0) < matchEnd) {
			endSegIndex++;
		}

		const startBound = bounds[segIndex];
		const endBound = bounds[endSegIndex];
		if (!startBound || !endBound) {
			break;
		}

		const startLocal = matchStart - startBound.start;
		const endLocal = matchEnd - endBound.start;
		const startOffset = startBound.map ? (startBound.map[startLocal] ?? 0) : startLocal;
		const endOffset = endBound.map
			? (endBound.map[endLocal] ?? segments[endSegIndex]?.length ?? 0)
			: endLocal;

		if (segIndex < endSegIndex || startOffset < endOffset) {
			matches.push({
				startSegment: segIndex,
				startOffset,
				endSegment: endSegIndex,
				endOffset,
			});
		}

		searchFrom = matchEnd;
	}

	return matches;
}

function findMatchesInRoots(roots: HTMLElement[], query: string, doc: Document): Range[] {
	if (!query) {
		return [];
	}

	const ranges: Range[] = [];

	for (const root of roots) {
		if (!root.isConnected) {
			continue;
		}

		const nodes: Text[] = [];
		const texts: string[] = [];
		const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		let current = walker.nextNode();

		while (current) {
			const textNode = current as Text;
			if (textNode.data.length > 0) {
				nodes.push(textNode);
				texts.push(textNode.data);
			}
			current = walker.nextNode();
		}

		for (const span of findTextMatches(texts, query)) {
			const startNode = nodes[span.startSegment];
			const endNode = nodes[span.endSegment];
			if (!startNode || !endNode) {
				continue;
			}

			const range = doc.createRange();
			range.setStart(startNode, Math.min(span.startOffset, startNode.data.length));
			range.setEnd(endNode, Math.min(span.endOffset, endNode.data.length));
			if (isValidRange(range)) {
				ranges.push(range);
			}
		}
	}

	return ranges;
}

function isValidRange(range: Range): boolean {
	return !range.collapsed && range.startContainer.isConnected && range.endContainer.isConnected;
}

function getHighlightRegistry(doc: Document): HighlightRegistry | null {
	const cssApi = doc.defaultView?.CSS ?? (typeof CSS !== 'undefined' ? CSS : undefined);
	return cssApi?.highlights ?? null;
}

function createHighlight(doc: Document, ranges: Range[]): Highlight | null {
	const HighlightCtor =
		doc.defaultView?.Highlight ?? (typeof Highlight !== 'undefined' ? Highlight : undefined);
	return typeof HighlightCtor === 'function' ? new HighlightCtor(...ranges) : null;
}

function clearSearchHighlights(doc: Document): void {
	const registry = getHighlightRegistry(doc);
	registry?.delete(SEARCH_HIGHLIGHT_NAME);
	registry?.delete(SEARCH_ACTIVE_HIGHLIGHT_NAME);
}

function scrollRangeIntoView(range: Range): void {
	const rect = range.getBoundingClientRect();
	if (rect.width === 0 && rect.height === 0) {
		return;
	}

	const startEl = range.startContainer.instanceOf(HTMLElement)
		? range.startContainer
		: range.startContainer.parentElement;
	if (!startEl) {
		return;
	}

	const cmLine = startEl.closest<HTMLElement>('.cm-line');
	if (cmLine) {
		cmLine.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		return;
	}

	const pre = startEl.closest<HTMLElement>(`.${PREFIX}-code-area > pre`);
	if (pre && pre.scrollWidth > pre.clientWidth) {
		const preRect = pre.getBoundingClientRect();
		if (rect.left < preRect.left || rect.right > preRect.right) {
			pre.scrollLeft += rect.left - preRect.left - (preRect.width - rect.width) / 2;
		}
	}

	const codeArea = startEl.closest<HTMLElement>(`.${PREFIX}-code-area`);
	if (codeArea) {
		scrollVerticallyIfNeeded(codeArea, rect);
	}

	const scroller = findScrollableAncestor(codeArea ?? startEl);
	if (scroller) {
		scrollVerticallyIfNeeded(scroller, range.getBoundingClientRect());
	} else {
		startEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}
}

function scrollVerticallyIfNeeded(container: HTMLElement, rect: DOMRect): void {
	if (container.scrollHeight <= container.clientHeight) {
		return;
	}

	const box = container.getBoundingClientRect();
	if (rect.top < box.top || rect.bottom > box.bottom) {
		container.scrollTop += rect.top - box.top - (box.height - rect.height) / 2;
	}
}

function findScrollableAncestor(element: HTMLElement): HTMLElement | null {
	const view = element.ownerDocument.defaultView;
	let parent = element.parentElement;

	while (parent) {
		const overflowY = (view?.getComputedStyle(parent) ?? getComputedStyle(parent)).overflowY;
		if (
			(overflowY === 'auto' || overflowY === 'scroll') &&
			parent.scrollHeight > parent.clientHeight
		) {
			return parent;
		}

		parent = parent.parentElement;
	}

	return null;
}
