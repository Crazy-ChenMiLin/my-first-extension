import * as vscode from 'vscode';
import type { TutorSettings } from './shared';

export interface CodeContext {
	workspaceName: string;
	activeFile?: string;
	languageId?: string;
	cursorLine?: number;
	selection?: string;
	activeFileExcerpt?: string;
	projectOverview?: ProjectOverview;
	attachments?: ContextAttachment[];
	relatedFiles: Array<{
		path: string;
		score: number;
		excerpt: string;
	}>;
}

export interface ContextAttachment {
	id: string;
	label: string;
	path: string;
	startLine?: number;
	endLine?: number;
	content: string;
	languageId?: string;
}

export interface ProjectOverview {
	rootFiles: string[];
	fileTree: string[];
	keyFiles: Array<{
		path: string;
		excerpt: string;
	}>;
}

const MAX_FILE_CHARS = 10000;

export async function collectCodeContext(userText: string, settings: TutorSettings): Promise<CodeContext> {
	const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
	const activeEditor = vscode.window.activeTextEditor;
	const activeDocument = activeEditor?.document;
	const activeFile = activeDocument ? vscode.workspace.asRelativePath(activeDocument.uri, false) : undefined;
	const selection = getSelectedText(activeEditor);
	const activeFileExcerpt = activeEditor ? buildActiveFileExcerpt(activeEditor) : undefined;
	const wantsProjectOverview = shouldBuildProjectOverview(userText);

	const relatedFiles = await findRelatedFiles(userText, activeFile, settings);
	const projectOverview = wantsProjectOverview ? await buildProjectOverview(settings) : undefined;

	const context: CodeContext = {
		workspaceName: workspaceFolders.map(folder => folder.name).join(', ') || 'No workspace',
		activeFile,
		languageId: activeDocument?.languageId,
		cursorLine: activeEditor ? activeEditor.selection.active.line + 1 : undefined,
		selection,
		activeFileExcerpt,
		projectOverview,
		relatedFiles
	};

	return clampContext(context, settings.maxContextChars);
}

export function getSelectedText(editor: vscode.TextEditor | undefined): string | undefined {
	if (!editor || editor.selection.isEmpty) {
		return undefined;
	}

	const text = editor.document.getText(editor.selection).trim();
	return text || undefined;
}

export function withLineNumbers(text: string, firstLine: number): string {
	return text
		.split(/\r?\n/)
		.map((line, index) => `${firstLine + index}: ${line}`)
		.join('\n');
}

function shouldBuildProjectOverview(userText: string): boolean {
	return /整个项目|项目结构|读取项目|扫描项目|分析项目|学习路线|从零|入口|核心模块|agent/i.test(userText);
}

export function needsProjectOverview(userText: string): boolean {
	return shouldBuildProjectOverview(userText);
}

function buildActiveFileExcerpt(editor: vscode.TextEditor): string {
	const document = editor.document;
	const totalLines = document.lineCount;
	const cursorLine = editor.selection.active.line;
	const start = Math.max(0, cursorLine - 120);
	const end = Math.min(totalLines - 1, cursorLine + 120);
	const range = new vscode.Range(start, 0, end, document.lineAt(end).text.length);
	const excerpt = document.getText(range);
	return withLineNumbers(excerpt, start + 1);
}

async function findRelatedFiles(
	userText: string,
	activeFile: string | undefined,
	settings: TutorSettings
): Promise<Array<{ path: string; score: number; excerpt: string }>> {
	const files = await vscode.workspace.findFiles(
		'**/*.{ts,tsx,js,jsx,java,py,go,rs,cs,cpp,c,h,hpp,vue,svelte,html,css,scss,json,md,yml,yaml,xml,properties,sql}',
		'**/{node_modules,.git,out,dist,build,target,.vscode-test,coverage}/**',
		settings.maxSearchFiles
	);

	const terms = buildSearchTerms(userText, activeFile);
	const scored: Array<{ path: string; score: number; excerpt: string }> = [];

	for (const uri of files) {
		const relativePath = vscode.workspace.asRelativePath(uri, false);
		if (relativePath === activeFile) {
			continue;
		}

		const document = await vscode.workspace.openTextDocument(uri);
		if (document.getText().length > 250000) {
			continue;
		}

		const text = document.getText();
		const score = scoreText(relativePath, text, terms);
		if (score <= 0) {
			continue;
		}

		scored.push({
			path: relativePath,
			score,
			excerpt: buildRelevantExcerpt(text, terms)
		});
	}

	return scored.sort((a, b) => b.score - a.score).slice(0, 8);
}

async function buildProjectOverview(settings: TutorSettings): Promise<ProjectOverview | undefined> {
	const workspaceFolders = vscode.workspace.workspaceFolders;
	if (!workspaceFolders?.length) {
		return undefined;
	}

	const files = await vscode.workspace.findFiles(
		'**/*.{ts,tsx,js,jsx,java,py,go,rs,cs,cpp,c,h,hpp,vue,svelte,html,css,scss,json,md,yml,yaml,xml,properties,sql,gradle}',
		'**/{node_modules,.git,out,dist,build,target,.vscode-test,coverage,.idea,.gradle}/**',
		220
	);

	const relativeFiles = files
		.map(uri => vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/'))
		.sort((a, b) => projectFilePriority(a) - projectFilePriority(b) || a.localeCompare(b));

	const rootFiles = relativeFiles.filter(path => !path.includes('/')).slice(0, 40);
	const fileTree = relativeFiles.slice(0, 140);
	const keyFilePaths = relativeFiles.filter(isKeyProjectFile).slice(0, 18);

	const keyFiles: Array<{ path: string; excerpt: string }> = [];
	for (const path of keyFilePaths) {
		const uri = files.find(file => vscode.workspace.asRelativePath(file, false).replace(/\\/g, '/') === path);
		if (!uri) {
			continue;
		}

		const document = await vscode.workspace.openTextDocument(uri);
		const text = document.getText();
		if (text.length > 400000) {
			continue;
		}

		keyFiles.push({
			path,
			excerpt: withLineNumbers(text.slice(0, Math.min(6500, text.length)), 1)
		});
	}

	const maxOverviewChars = Math.min(42000, Math.max(12000, Math.floor(settings.maxContextChars * 0.65)));
	let used = rootFiles.join('\n').length + fileTree.join('\n').length;
	const clippedKeyFiles: Array<{ path: string; excerpt: string }> = [];

	for (const file of keyFiles) {
		const remaining = maxOverviewChars - used;
		if (remaining <= 800) {
			break;
		}

		const excerpt = file.excerpt.slice(0, remaining);
		used += excerpt.length;
		clippedKeyFiles.push({ ...file, excerpt });
	}

	return {
		rootFiles,
		fileTree,
		keyFiles: clippedKeyFiles
	};
}

function isKeyProjectFile(path: string): boolean {
	const lower = path.toLowerCase();
	if (/(^|\/)(readme|package|pom|build\.gradle|settings\.gradle|requirements|pyproject|tsconfig|vite\.config|spring|application)\.(md|json|xml|gradle|txt|toml|yml|yaml|properties|ts|js)$/.test(lower)) {
		return true;
	}

	if (/\/src\/.*\.(java|ts|tsx|js|jsx|py|go|rs|vue)$/.test(lower)) {
		return true;
	}

	if (/^(src|app|lib|server|main|test)\//.test(lower) && /\.(java|ts|tsx|js|jsx|py|go|rs|vue)$/.test(lower)) {
		return true;
	}

	return false;
}

function projectFilePriority(path: string): number {
	const lower = path.toLowerCase();
	if (/readme\.md$/.test(lower)) {
		return 0;
	}
	if (/(package\.json|pom\.xml|build\.gradle|settings\.gradle|requirements\.txt|pyproject\.toml)$/.test(lower)) {
		return 1;
	}
	if (/(application\.(yml|yaml|properties)|tsconfig\.json|vite\.config\.(ts|js))$/.test(lower)) {
		return 2;
	}
	if (/\/src\/|^src\//.test(lower)) {
		return 3;
	}
	return 9;
}

function buildSearchTerms(userText: string, activeFile: string | undefined): string[] {
	const terms = new Set<string>();
	const source = `${userText} ${activeFile ?? ''}`;
	const matches = source.match(/[A-Za-z_][A-Za-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}/g) ?? [];

	for (const match of matches) {
		const lower = match.toLowerCase();
		if (!isStopTerm(lower)) {
			terms.add(lower);
		}
	}

	return [...terms].slice(0, 30);
}

function isStopTerm(term: string): boolean {
	return new Set([
		'please', 'explain', 'current', 'file', 'code', 'this', 'that', 'with', 'from',
		'什么', '怎么', '为什么', '解释', '当前', '代码', '文件', '这个', '一下', '请问'
	]).has(term);
}

function scoreText(path: string, text: string, terms: string[]): number {
	const lowerPath = path.toLowerCase();
	const lowerText = text.toLowerCase();
	let score = 0;

	for (const term of terms) {
		if (lowerPath.includes(term)) {
			score += 8;
		}

		const index = lowerText.indexOf(term);
		if (index >= 0) {
			score += 2;
			if (index < 2000) {
				score += 1;
			}
		}
	}

	if (/(readme|package\.json|pom\.xml|build\.gradle|requirements\.txt|pyproject\.toml)$/i.test(path)) {
		score += 2;
	}

	return score;
}

function buildRelevantExcerpt(text: string, terms: string[]): string {
	const lower = text.toLowerCase();
	let index = -1;

	for (const term of terms) {
		index = lower.indexOf(term);
		if (index >= 0) {
			break;
		}
	}

	const start = index >= 0 ? Math.max(0, index - 3500) : 0;
	const end = Math.min(text.length, start + MAX_FILE_CHARS);
	const excerpt = text.slice(start, end);
	const lineOffset = text.slice(0, start).split(/\r?\n/).length;
	return withLineNumbers(excerpt, lineOffset);
}

function clampContext(context: CodeContext, maxChars: number): CodeContext {
	let used = 0;
	const reserve = 3000;
	const limit = Math.max(4000, maxChars - reserve);

	const take = (value: string | undefined): string | undefined => {
		if (!value) {
			return value;
		}
		const remaining = limit - used;
		if (remaining <= 0) {
			return undefined;
		}
		const clipped = value.slice(0, remaining);
		used += clipped.length;
		return clipped;
	};

	const activeFileExcerpt = take(context.activeFileExcerpt);
	const selection = take(context.selection);
	const relatedFiles = context.relatedFiles
		.map(file => ({
			...file,
			excerpt: take(file.excerpt) ?? ''
		}))
		.filter(file => file.excerpt.length > 0);

	return {
		...context,
		selection,
		activeFileExcerpt,
		relatedFiles
	};
}
