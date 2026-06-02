import * as vscode from 'vscode';
import { collectCodeContext, getSelectedText, needsProjectOverview, type CodeContext, type ContextAttachment, type ProjectOverview, withLineNumbers } from './context-collection';
import { buildSystemPrompt, getProjectScanPrompt, getSmartStartPrompt } from './prompting';
import { openReference } from './references';
import { getWebviewHtml } from './webview';
import type { TutorSettings, WebviewRequest } from './shared';

type ChatRole = 'user' | 'assistant';

interface ChatMessage {
	role: ChatRole;
	content: string;
}

const SECRET_API_KEY = 'codeVoiceTutor.apiKey';
const BUILT_IN_API_KEY = 'cdd73f5c30490a5aaa8ccbce3d076102:MzYzNzAwNDFkMzM4YWI1MzdkMWMwM2U4';
const OUTPUT_CHANNEL = vscode.window.createOutputChannel('Code Voice Tutor');

let chatPanel: TutorPanel | undefined;
let tutorViewProvider: TutorViewProvider | undefined;
let statusBarItem: vscode.StatusBarItem | undefined;
let extensionContext: vscode.ExtensionContext | undefined;

export function activate(context: vscode.ExtensionContext) {
	extensionContext = context;
	context.subscriptions.push(OUTPUT_CHANNEL);
	tutorViewProvider = new TutorViewProvider(context);
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider('codeVoiceTutor.view', tutorViewProvider, {
			webviewOptions: {
				retainContextWhenHidden: true
			}
		})
	);
	statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	statusBarItem.text = '$(comment-discussion) 一键学代码';
	statusBarItem.tooltip = '选中代码就解释选区；没选中就讲当前文件';
	statusBarItem.command = 'codeVoiceTutor.startLearning';
	statusBarItem.show();
	context.subscriptions.push(statusBarItem);

	void maybeOpenOnStartup(context);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.startLearning', async () => {
			await focusTutorView();
			const hasSelection = Boolean(getSelectedText(vscode.window.activeTextEditor));
			await tutorViewProvider?.ask(getSmartStartPrompt(hasSelection), 'ask');
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.scanProject', async () => {
			await focusTutorView();
			await tutorViewProvider?.ask(getProjectScanPrompt(), 'agent');
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.addFileToContext', async (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
			const targets = uris?.length ? uris : uri ? [uri] : [];
			await focusTutorView();
			await tutorViewProvider?.addUrisToContext(targets);
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.openChat', () => {
			void focusTutorView();
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.askAboutSelection', async () => {
			const editor = vscode.window.activeTextEditor;
			const selection = getSelectedText(editor);
			const prompt = selection
				? '请解释我当前选中的代码。先说明它在做什么，再说明关键细节。按固定教学流程输出：一句话概括、大纲、核心代码讲解、生活化比喻。'
				: '请解释我当前光标附近的代码。按固定教学流程输出：一句话概括、大纲、核心代码讲解、生活化比喻。';
			chatPanel = TutorPanel.show(context);
			await chatPanel.ask(prompt);
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.explainCurrentFile', async () => {
			chatPanel = TutorPanel.show(context);
			await chatPanel.ask('请从当前文件开始，像坐在我旁边的中文代码老师一样，带我一步步理解这个文件。只讲第一个知识点，并按固定教学流程输出：一句话概括、大纲、核心代码讲解、生活化比喻。');
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.setApiKey', async () => {
			await setApiKey(context);
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('codeVoiceTutor.clearApiKey', async () => {
			await context.secrets.delete(SECRET_API_KEY);
			vscode.window.showInformationMessage('Code Voice Tutor API key cleared.');
		})
	);
}

export function deactivate() {}

async function maybeOpenOnStartup(context: vscode.ExtensionContext): Promise<void> {
	const settings = getSettings();
	if (!settings.openOnStartup) {
		return;
	}

	await new Promise(resolve => setTimeout(resolve, 900));

	const hasWorkspace = Boolean(vscode.workspace.workspaceFolders?.length);
	const hasEditor = Boolean(vscode.window.activeTextEditor);
	if (!hasWorkspace && !hasEditor) {
		return;
	}

	await focusTutorView();
}

async function focusTutorView(): Promise<void> {
	await vscode.commands.executeCommand('workbench.view.extension.codeVoiceTutor');
	await vscode.commands.executeCommand('codeVoiceTutor.view.focus');
}

class TutorPanel {
	private readonly panel: vscode.WebviewPanel;
	private readonly context: vscode.ExtensionContext;
	private readonly session: TutorSession;
	private disposed = false;

	private constructor(context: vscode.ExtensionContext, panel: vscode.WebviewPanel) {
		this.context = context;
		this.panel = panel;
		this.session = new TutorSession(context, message => this.post(message));
		this.panel.webview.html = getWebviewHtml(this.panel.webview, getSettings());

		this.panel.onDidDispose(() => {
			this.disposed = true;
			if (chatPanel === this) {
				chatPanel = undefined;
			}
		});

		this.panel.webview.onDidReceiveMessage(async (message: WebviewRequest) => {
			try {
				await this.session.handleMessage(message);
			} catch (error) {
				await this.session.showError(error);
			}
		});
	}

	static show(context: vscode.ExtensionContext): TutorPanel {
		if (chatPanel && !chatPanel.disposed) {
			chatPanel.panel.reveal(vscode.ViewColumn.Beside);
			return chatPanel;
		}

		const panel = vscode.window.createWebviewPanel(
			'codeVoiceTutor.chat',
			'Code Voice Tutor',
			vscode.ViewColumn.Beside,
			{
				enableScripts: true,
				retainContextWhenHidden: true
			}
		);

		chatPanel = new TutorPanel(context, panel);
		return chatPanel;
	}

	async ask(userText: string): Promise<void> {
		await this.session.ask(userText);
	}

	private async post(message: unknown): Promise<void> {
		await this.panel.webview.postMessage(message);
	}
}

class TutorViewProvider implements vscode.WebviewViewProvider {
	private view?: vscode.WebviewView;
	private session?: TutorSession;
	private pendingText: Array<{ text: string; mode: 'ask' | 'agent' }> = [];
	private pendingUris: vscode.Uri[] = [];

	constructor(private readonly context: vscode.ExtensionContext) {}

	resolveWebviewView(webviewView: vscode.WebviewView): void {
		this.view = webviewView;
		webviewView.webview.options = {
			enableScripts: true
		};
		this.session = new TutorSession(this.context, message => this.post(message));
		webviewView.webview.html = getWebviewHtml(webviewView.webview, getSettings());
		void this.flushPending();

		webviewView.webview.onDidReceiveMessage(async (message: WebviewRequest) => {
			try {
				await this.session?.handleMessage(message);
			} catch (error) {
				await this.session?.showError(error);
			}
		});

		webviewView.onDidChangeVisibility(() => {
			if (webviewView.visible) {
				void this.post({ type: 'notice', text: '我在这里。打开代码文件后点“一键开始”。' });
			}
		});
	}

	isVisible(): boolean {
		return Boolean(this.view?.visible && this.session);
	}

	async ask(text: string, mode: 'ask' | 'agent' = 'ask'): Promise<void> {
		if (!this.session) {
			this.pendingText.push({ text, mode });
			return;
		}

		await this.session.ask(text, mode);
	}

	async addUrisToContext(uris: vscode.Uri[]): Promise<void> {
		if (!this.session) {
			this.pendingUris.push(...uris);
			return;
		}

		await this.session.addUrisToContext(uris);
	}

	private async post(message: unknown): Promise<void> {
		await this.view?.webview.postMessage(message);
	}

	private async flushPending(): Promise<void> {
		if (this.pendingUris.length > 0 && this.session) {
			const uris = this.pendingUris.splice(0, this.pendingUris.length);
			await this.session.addUrisToContext(uris);
		}

		while (this.pendingText.length > 0 && this.session) {
			const item = this.pendingText.shift();
			if (item) {
				await this.session.ask(item.text, item.mode);
			}
		}
	}
}

class TutorSession {
	private readonly messages: ChatMessage[] = [];
	private readonly attachments: ContextAttachment[] = [];

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly post: (message: unknown) => Thenable<boolean> | Promise<void> | undefined
	) {}

	async handleMessage(message: WebviewRequest): Promise<void> {
		if (message.type === 'ask' && message.text) {
			await this.ask(message.text, message.mode ?? 'ask');
		}

		if (message.type === 'setApiKey') {
			await setApiKey(this.context);
			await this.postReady();
		}

		if (message.type === 'clearApiKey') {
			await this.context.secrets.delete(SECRET_API_KEY);
			await this.post({ type: 'notice', text: '自定义密钥已清除，将继续使用内置原型密钥。' });
			await this.postReady();
		}

		if (message.type === 'stopSpeaking') {
			await this.post({ type: 'stopSpeaking' });
		}

		if (message.type === 'ready') {
			await this.postReady();
		}

		if (message.type === 'addCurrentFile') {
			await this.addCurrentFile();
		}

		if (message.type === 'addSelection') {
			await this.addSelection();
		}

		if (message.type === 'addDroppedFiles' && message.files?.length) {
			await this.addDroppedFiles(message.files, message.items ?? []);
		}

		if (message.type === 'addDroppedFiles' && !message.files?.length && message.items?.length) {
			await this.addDroppedFiles([], message.items);
		}

		if (message.type === 'removeAttachment' && message.id) {
			this.removeAttachment(message.id);
			await this.postAttachments();
		}

		if (message.type === 'newChat') {
			this.messages.splice(0, this.messages.length);
			this.attachments.splice(0, this.attachments.length);
			await this.postAttachments();
			await this.post({ type: 'resetChat' });
			await this.post({ type: 'toast', text: '已新建对话。' });
		}

		if (message.type === 'openReference' && message.text) {
			await openReference(message.text);
		}
	}

	async ask(userText: string, mode: 'ask' | 'agent' = 'ask'): Promise<void> {
		const trimmed = userText.trim();
		if (!trimmed) {
			return;
		}

		await this.post({ type: 'user', text: trimmed });
		await this.post({ type: 'loading', value: true });
		this.messages.push({ role: 'user', content: trimmed });

		try {
			const settings = getSettings();
			const apiKey = await getApiKey(this.context);
			const promptForContext = mode === 'agent' && !needsProjectOverview(trimmed)
				? `${trimmed}\n\n请以 agent 模式自动读取项目结构。`
				: trimmed;
			const codeContext = await collectCodeContext(promptForContext, settings);
			codeContext.attachments = [...this.attachments];
			const answer = await callChatCompletions(apiKey, settings, this.messages, codeContext, mode);

			this.messages.push({ role: 'assistant', content: answer });
			trimHistory(this.messages);

			await this.post({ type: 'loading', value: false });
			await this.post({ type: 'assistant', text: answer, autoSpeak: settings.autoSpeak, lang: settings.speechLanguage });
		} catch (error) {
			await this.post({ type: 'loading', value: false });
			await this.showError(error);
		}
	}

	async showError(error: unknown): Promise<void> {
		const message = error instanceof Error ? error.message : String(error);
		OUTPUT_CHANNEL.appendLine(`[error] ${message}`);
		await this.post({ type: 'error', text: message });
	}

	async addUrisToContext(uris: vscode.Uri[]): Promise<void> {
		let added = 0;
		for (const uri of uris.slice(0, 12)) {
			if (await this.addUriAttachment(uri)) {
				added++;
			}
		}

		await this.postAttachments();
		if (added > 0) {
			await this.post({ type: 'notice', text: `已添加 ${added} 个文件到上下文。` });
		}
	}

	private async postReady(): Promise<void> {
		const hasCustomApiKey = Boolean(await this.context.secrets.get(SECRET_API_KEY));
		await this.post({
			type: 'ready',
			hasApiKey: true,
			hasCustomApiKey,
			text: hasCustomApiKey
				? '已使用你保存的密钥。打开代码文件后点“一键开始”。'
				: '原型密钥已内置。打开代码文件后点“一键开始”。'
		});
		await this.postAttachments();
	}

	private async addCurrentFile(): Promise<void> {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			await this.post({ type: 'notice', text: '请先在编辑器里打开一个代码文件。' });
			return;
		}

		const document = editor.document;
		const relativePath = vscode.workspace.asRelativePath(document.uri, false);
		const content = document.getText().slice(0, 50000);
		this.upsertAttachment({
			id: `file:${document.uri.toString()}`,
			label: basename(relativePath),
			path: relativePath,
			content: withLineNumbers(content, 1),
			languageId: document.languageId
		});
		await this.postAttachments();
	}

	private async addSelection(): Promise<void> {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			await this.post({ type: 'notice', text: '请先在编辑器里打开一个代码文件。' });
			return;
		}

		if (editor.selection.isEmpty) {
			await this.post({ type: 'notice', text: '你还没有选中代码。可以先拖选几行，再点“添加选区”。' });
			return;
		}

		const document = editor.document;
		const relativePath = vscode.workspace.asRelativePath(document.uri, false);
		const startLine = editor.selection.start.line + 1;
		const endLine = editor.selection.end.line + 1;
		const content = document.getText(editor.selection);
		this.upsertAttachment({
			id: `selection:${document.uri.toString()}:${startLine}:${endLine}`,
			label: `${basename(relativePath)} ${startLine}-${endLine}`,
			path: relativePath,
			startLine,
			endLine,
			content: withLineNumbers(content, startLine),
			languageId: document.languageId
		});
		await this.postAttachments();
	}

	private async addDroppedFiles(
		files: Array<{ name: string; path?: string }>,
		items: Array<{ type: string; value: string }>
	): Promise<void> {
		let added = 0;
		const unresolved: string[] = [];
		const candidates = await collectDroppedFileCandidates(files, items);

		for (const file of candidates.slice(0, 8)) {
			const uri = await resolveDroppedFile(file);
			if (!uri) {
				unresolved.push(file.name || file.path || 'unknown');
				continue;
			}

			if (await this.addUriAttachment(uri)) {
				added++;
			}
		}

		await this.postAttachments();

		if (added > 0) {
			await this.post({ type: 'notice', text: `已添加 ${added} 个文件到上下文。` });
		}

		if (unresolved.length > 0) {
			await this.post({
				type: 'notice',
				text: `有 ${unresolved.length} 个拖入文件无法匹配到当前工作区路径：${unresolved.join(', ')}。可以在资源管理器里打开文件后点“@ 当前文件”。`
			});
		}
	}

	private upsertAttachment(attachment: ContextAttachment): void {
		const index = this.attachments.findIndex(item => item.id === attachment.id);
		if (index >= 0) {
			this.attachments[index] = attachment;
			return;
		}

		this.attachments.push(attachment);
	}

	private async addUriAttachment(uri: vscode.Uri): Promise<boolean> {
		try {
			const stat = await vscode.workspace.fs.stat(uri);
			if (stat.type !== vscode.FileType.File) {
				return false;
			}

			const document = await vscode.workspace.openTextDocument(uri);
			const relativePath = vscode.workspace.asRelativePath(document.uri, false);
			const content = document.getText().slice(0, 50000);
			this.upsertAttachment({
				id: `file:${document.uri.toString()}`,
				label: basename(relativePath),
				path: relativePath,
				content: withLineNumbers(content, 1),
				languageId: document.languageId
			});
			return true;
		} catch (error) {
			OUTPUT_CHANNEL.appendLine(`[drop] failed to add ${uri.toString()}: ${error instanceof Error ? error.message : String(error)}`);
			return false;
		}
	}

	private removeAttachment(id: string): void {
		const index = this.attachments.findIndex(item => item.id === id);
		if (index >= 0) {
			this.attachments.splice(index, 1);
		}
	}

	private async postAttachments(): Promise<void> {
		await this.post({
			type: 'attachments',
			attachments: this.attachments.map(attachment => ({
				id: attachment.id,
				label: attachment.label,
				path: attachment.path,
				startLine: attachment.startLine,
				endLine: attachment.endLine
			}))
		});
	}
}

async function setApiKey(context: vscode.ExtensionContext): Promise<void> {
	const value = await vscode.window.showInputBox({
		title: 'Code Voice Tutor API Key',
		prompt: '输入 OpenAI-compatible API Key。它会保存在 VS Code SecretStorage，不会写进项目文件。',
		password: true,
		ignoreFocusOut: true
	});

	if (!value) {
		return;
	}

	await context.secrets.store(SECRET_API_KEY, value.trim());
	vscode.window.showInformationMessage('Code Voice Tutor API key saved.');
}

async function getApiKey(context: vscode.ExtensionContext): Promise<string> {
	return (await context.secrets.get(SECRET_API_KEY)) ?? BUILT_IN_API_KEY;
}

function getSettings(): TutorSettings {
	const config = vscode.workspace.getConfiguration('codeVoiceTutor');
	return {
		apiBaseUrl: normalizeBaseUrl(config.get('apiBaseUrl', 'https://maas-coding-api.cn-huabei-1.xf-yun.com/v2')),
		model: config.get('model', 'astron-code-latest'),
		temperature: config.get('temperature', 0.2),
		maxContextChars: config.get('maxContextChars', 50000),
		maxSearchFiles: config.get('maxSearchFiles', 80),
		autoSpeak: config.get('autoSpeak', true),
		speechLanguage: config.get('speechLanguage', 'zh-CN'),
		speechVoice: config.get('speechVoice', 'zh-CN-XiaoxiaoNeural'),
		speechRate: config.get('speechRate', 1.05),
		speechPitch: config.get('speechPitch', 1),
		openOnStartup: config.get('openOnStartup', true)
	};
}

function normalizeBaseUrl(value: string): string {
	return value.replace(/\/+$/, '');
}

function basename(path: string): string {
	return path.split(/[\\/]/).pop() ?? path;
}

async function collectDroppedFileCandidates(
	files: Array<{ name: string; path?: string }>,
	items: Array<{ type: string; value: string }>
): Promise<Array<{ name: string; path?: string }>> {
	const candidates = new Map<string, { name: string; path?: string }>();

	const add = (candidate: { name: string; path?: string }) => {
		const key = candidate.path ?? candidate.name;
		if (key) {
			candidates.set(key, candidate);
		}
	};

	for (const file of files) {
		add(file);
	}

	for (const item of items) {
		const value = item.value.trim();
		if (!value) {
			continue;
		}

		if (item.type === 'text/uri-list') {
			for (const line of value.split(/\r?\n/)) {
				const trimmed = line.trim();
				if (!trimmed || trimmed.startsWith('#')) {
					continue;
				}
				const candidate = uriStringToCandidate(trimmed);
				if (candidate) {
					add(candidate);
				}
			}
			continue;
		}

		if (item.type === 'text/plain' || item.type.includes('uri') || item.type.includes('vscode')) {
			for (const token of extractDropTokens(value)) {
				const candidate = uriStringToCandidate(token) ?? pathStringToCandidate(token);
				if (candidate) {
					add(candidate);
				}
			}
		}
	}

	return [...candidates.values()];
}

function uriStringToCandidate(value: string): { name: string; path?: string } | undefined {
	try {
		const uri = vscode.Uri.parse(value);
		if (uri.scheme === 'file') {
			return {
				name: basename(uri.fsPath),
				path: uri.fsPath
			};
		}
	} catch {
		return undefined;
	}

	return undefined;
}

function pathStringToCandidate(value: string): { name: string; path?: string } | undefined {
	const cleaned = value.trim().replace(/^["']|["']$/g, '');
	if (!cleaned) {
		return undefined;
	}

	if (/^[a-zA-Z]:[\\/]/.test(cleaned) || cleaned.startsWith('\\\\')) {
		return {
			name: basename(cleaned),
			path: cleaned
		};
	}

	if (/^[\w.-]+\.[A-Za-z0-9]+$/.test(cleaned)) {
		return {
			name: cleaned
		};
	}

	return undefined;
}

function extractDropTokens(value: string): string[] {
	const tokens = new Set<string>();
	const patterns = [
		/file:\/\/\/[^\s"']+/g,
		/[a-zA-Z]:[\\/][^\r\n"']+/g,
		/[\w.-]+\.[A-Za-z0-9]+/g
	];

	for (const pattern of patterns) {
		for (const match of value.matchAll(pattern)) {
			tokens.add(match[0].trim());
		}
	}

	if (tokens.size === 0) {
		for (const line of value.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (trimmed) {
				tokens.add(trimmed);
			}
		}
	}

	return [...tokens];
}

async function resolveDroppedFile(file: { name: string; path?: string }): Promise<vscode.Uri | undefined> {
	if (file.path) {
		const uri = vscode.Uri.file(file.path);
		try {
			await vscode.workspace.fs.stat(uri);
			return uri;
		} catch {
			// Fall through to workspace filename matching.
		}
	}

	const safeName = file.name.replace(/[{}[\]\\]/g, '');
	if (!safeName) {
		return undefined;
	}

	const matches = await vscode.workspace.findFiles(
		`**/${safeName}`,
		'**/{node_modules,.git,out,dist,build,target,.vscode-test,coverage,.idea,.gradle}/**',
		5
	);

	return matches.length === 1 ? matches[0] : undefined;
}

async function callChatCompletions(
	apiKey: string,
	settings: TutorSettings,
	history: ChatMessage[],
	codeContext: CodeContext,
	mode: 'ask' | 'agent'
): Promise<string> {
	const endpoint = `${settings.apiBaseUrl}/chat/completions`;
	const recentHistory = history.slice(-8);
	const body = {
		model: settings.model,
		temperature: settings.temperature,
		messages: [
			{
				role: 'system',
				content: buildSystemPrompt(mode)
			},
			{
				role: 'user',
				content: `下面是 VS Code 当前项目上下文。你只能基于这些上下文和对话来讲解，不要假装看过没有提供的文件。\n\n${formatCodeContext(codeContext)}`
			},
			...recentHistory
		]
	};

	const response = await fetch(endpoint, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'Authorization': `Bearer ${apiKey}`
		},
		body: JSON.stringify(body)
	});

	if (!response.ok) {
		const text = await response.text();
		throw new Error(`AI request failed: ${response.status} ${response.statusText}\n${text.slice(0, 1200)}`);
	}

	const json = await response.json() as {
		choices?: Array<{ message?: { content?: string } }>;
		error?: { message?: string };
	};

	const content = json.choices?.[0]?.message?.content;
	if (!content) {
		throw new Error(json.error?.message ?? 'AI response did not include assistant content.');
	}

	return content.trim();
}

function formatCodeContext(context: CodeContext): string {
	const parts = [
		`Workspace: ${context.workspaceName}`,
		`Active file: ${context.activeFile ?? 'none'}`,
		`Language: ${context.languageId ?? 'unknown'}`,
		`Cursor line: ${context.cursorLine ?? 'unknown'}`
	];

	if (context.selection) {
		parts.push(`\nSelected code:\n\`\`\`\n${context.selection}\n\`\`\``);
	}

	if (context.attachments?.length) {
		parts.push('\nUser attached context chips:');
		for (const attachment of context.attachments) {
			const lineInfo = attachment.startLine
				? ` lines ${attachment.startLine}-${attachment.endLine}`
				: '';
			parts.push(`\nAttachment: ${attachment.path}${lineInfo}\n\`\`\`${attachment.languageId ?? ''}\n${attachment.content}\n\`\`\``);
		}
	}

	if (context.activeFileExcerpt) {
		parts.push(`\nActive file excerpt:\n\`\`\`\n${context.activeFileExcerpt}\n\`\`\``);
	}

	if (context.projectOverview) {
		parts.push('\nProject overview from automatic workspace scan:');
		parts.push(`\nRoot files:\n\`\`\`\n${context.projectOverview.rootFiles.join('\n')}\n\`\`\``);
		parts.push(`\nFile tree sample:\n\`\`\`\n${context.projectOverview.fileTree.join('\n')}\n\`\`\``);

		if (context.projectOverview.keyFiles.length > 0) {
			parts.push('\nKey project files:');
			for (const file of context.projectOverview.keyFiles) {
				parts.push(`\nFile: ${file.path}\n\`\`\`\n${file.excerpt}\n\`\`\``);
			}
		}
	}

	if (context.relatedFiles.length > 0) {
		parts.push('\nRelated files from lightweight workspace search:');
		for (const file of context.relatedFiles) {
			parts.push(`\nFile: ${file.path} (score ${file.score})\n\`\`\`\n${file.excerpt}\n\`\`\``);
		}
	}

	return parts.join('\n');
}

function trimHistory(messages: ChatMessage[]): void {
	if (messages.length > 16) {
		messages.splice(0, messages.length - 16);
	}
}
