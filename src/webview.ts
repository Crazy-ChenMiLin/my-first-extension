import * as vscode from 'vscode';
import type { TutorSettings } from './shared';

export function getWebviewHtml(webview: vscode.Webview, settings: TutorSettings): string {
	const nonce = getNonce();
	const autoSpeak = settings.autoSpeak ? 'true' : 'false';
	const lang = escapeHtml(settings.speechLanguage);
	const preferredVoice = escapeHtml(settings.speechVoice);
	const speechRate = settings.speechRate;
	const speechPitch = settings.speechPitch;

	return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
	<title>Code Voice Tutor</title>
	<style>
		:root {
			color-scheme: light dark;
			--border: color-mix(in srgb, var(--vscode-foreground) 18%, transparent);
			--muted: color-mix(in srgb, var(--vscode-foreground) 68%, transparent);
			--panel: color-mix(in srgb, var(--vscode-editor-background) 88%, var(--vscode-foreground) 12%);
			--user: color-mix(in srgb, var(--vscode-button-background) 22%, transparent);
			--assistant: color-mix(in srgb, var(--vscode-editor-background) 92%, var(--vscode-foreground) 8%);
			--accent-soft: color-mix(in srgb, var(--vscode-button-background) 16%, transparent);
		}

		* { box-sizing: border-box; }
		body {
			margin: 0;
			font-family: var(--vscode-font-family);
			font-size: var(--vscode-font-size);
			color: var(--vscode-foreground);
			background: var(--vscode-editor-background);
		}

		body.dragging .app {
			outline: 2px dashed var(--vscode-button-background);
			outline-offset: -8px;
		}

		.toast {
			position: fixed;
			left: 50%;
			top: 14px;
			transform: translateX(-50%);
			max-width: min(420px, calc(100vw - 24px));
			padding: 8px 12px;
			border: 1px solid var(--border);
			border-radius: 6px;
			background: var(--vscode-notifications-background, var(--vscode-editor-background));
			color: var(--vscode-notifications-foreground, var(--vscode-foreground));
			box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
			z-index: 10;
			display: none;
			line-height: 1.45;
		}

		.toast.active {
			display: block;
		}

		.app {
			height: 100vh;
			display: grid;
			grid-template-rows: auto 1fr auto;
		}

		header {
			padding: 10px 12px;
			border-bottom: 1px solid var(--border);
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 10px;
		}

		.title {
			font-weight: 700;
		}

		.subtitle {
			color: var(--muted);
			font-size: 12px;
			margin-top: 2px;
		}

		.toolbar {
			display: flex;
			gap: 6px;
			flex-wrap: wrap;
			justify-content: flex-end;
		}

		.status {
			padding: 7px 12px;
			color: var(--muted);
			border-bottom: 1px solid var(--border);
			font-size: 12px;
		}

		button {
			border: 1px solid var(--vscode-button-border, transparent);
			background: var(--vscode-button-secondaryBackground);
			color: var(--vscode-button-secondaryForeground);
			border-radius: 4px;
			padding: 5px 9px;
			cursor: pointer;
			font: inherit;
		}

		button.primary {
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
		}

		button:disabled {
			opacity: 0.55;
			cursor: default;
		}

		main {
			overflow-y: auto;
			padding: 12px;
			display: flex;
			flex-direction: column;
			gap: 10px;
		}

		.message {
			border: 1px solid var(--border);
			border-radius: 8px;
			padding: 10px 11px;
			line-height: 1.55;
			word-break: break-word;
		}

		.message p {
			margin: 0 0 8px;
		}

		.message p:last-child,
		.message ul:last-child,
		.message ol:last-child {
			margin-bottom: 0;
		}

		.message strong {
			color: var(--vscode-editor-foreground);
			font-weight: 700;
		}

		.message code {
			padding: 1px 4px;
			border-radius: 4px;
			background: color-mix(in srgb, var(--vscode-foreground) 12%, transparent);
			color: var(--vscode-textPreformat-foreground, var(--vscode-foreground));
			font-family: var(--vscode-editor-font-family);
		}

		.message .ref-link {
			border: 0;
			padding: 1px 5px;
			border-radius: 5px;
			background: color-mix(in srgb, var(--vscode-textLink-foreground) 14%, transparent);
			color: var(--vscode-textLink-foreground);
			font-family: var(--vscode-editor-font-family);
			cursor: pointer;
		}

		.message .ref-link:hover {
			text-decoration: underline;
		}

		.message pre {
			margin: 8px 0 10px;
			padding: 12px 14px;
			border-radius: 8px;
			border: 1px solid var(--border);
			background: color-mix(in srgb, var(--vscode-editor-background) 80%, black 20%);
			overflow-x: auto;
		}

		.message pre code {
			display: block;
			padding: 0;
			border-radius: 0;
			background: transparent;
			color: var(--vscode-editor-foreground);
			font-family: var(--vscode-editor-font-family);
			line-height: 1.6;
			white-space: pre;
		}

		.message .code-lang {
			display: inline-block;
			margin-bottom: 8px;
			padding: 2px 8px;
			border-radius: 999px;
			background: color-mix(in srgb, var(--vscode-button-background) 22%, transparent);
			color: var(--vscode-button-background);
			font-size: 12px;
			font-weight: 700;
		}

		.message ol,
		.message ul {
			margin: 6px 0 9px 20px;
			padding: 0;
		}

		.message li {
			margin: 4px 0;
		}

		.message .doc-title {
			font-weight: 700;
			margin-bottom: 8px;
			color: var(--vscode-foreground);
		}

		.message .section-title {
			font-weight: 700;
			margin: 12px 0 6px;
			color: var(--vscode-button-background);
		}

		.message.user {
			background: var(--user);
			margin-left: 10%;
		}

		.message.assistant {
			background: var(--assistant);
			margin-right: 10%;
		}

		.message.notice {
			color: var(--muted);
			border-style: dashed;
		}

		.message.error {
			border-color: var(--vscode-errorForeground);
			color: var(--vscode-errorForeground);
		}

		.composer {
			padding: 10px;
			border-top: 1px solid var(--border);
			display: grid;
			grid-template-columns: 1fr auto;
			gap: 8px;
			background: var(--panel);
		}

		.attachments {
			grid-column: 1 / -1;
			display: none;
			flex-wrap: wrap;
			gap: 6px;
			min-height: 28px;
			align-items: center;
		}

		.attachments.active {
			display: flex;
		}

		.chip {
			display: inline-flex;
			align-items: center;
			gap: 6px;
			max-width: 260px;
			border: 1px solid var(--border);
			border-radius: 6px;
			background: var(--vscode-editor-background);
			padding: 4px 7px;
			color: var(--vscode-foreground);
		}

		.chip-label {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.chip button {
			border: 0;
			background: transparent;
			padding: 0 2px;
			color: var(--muted);
		}

		.context-tools {
			grid-column: 1 / -1;
			display: flex;
			gap: 6px;
			flex-wrap: wrap;
		}

		.mode-row {
			grid-column: 1 / -1;
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 8px;
		}

		.message-actions {
			display: flex;
			gap: 6px;
			margin-top: 10px;
			padding-top: 8px;
			border-top: 1px solid color-mix(in srgb, var(--vscode-foreground) 10%, transparent);
		}

		.message-actions button {
			padding: 4px 8px;
			font-size: 12px;
		}

		.segmented {
			display: inline-flex;
			border: 1px solid var(--border);
			border-radius: 6px;
			overflow: hidden;
		}

		.segmented button {
			border: 0;
			border-radius: 0;
			background: transparent;
		}

		.segmented button.active {
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
		}

		textarea {
			width: 100%;
			min-height: 54px;
			max-height: 160px;
			resize: vertical;
			padding: 8px;
			border-radius: 4px;
			border: 1px solid var(--vscode-input-border, var(--border));
			background: var(--vscode-input-background);
			color: var(--vscode-input-foreground);
			font: inherit;
		}

		.actions {
			display: flex;
			flex-direction: column;
			gap: 6px;
			min-width: 86px;
		}

		.loading {
			display: none;
			color: var(--muted);
			padding: 0 14px 8px;
		}

		.loading.active {
			display: block;
		}

	</style>
</head>
<body>
	<div class="app">
		<div id="toast" class="toast"></div>
		<header>
			<div>
				<div class="title">Code Voice Tutor</div>
				<div class="subtitle">Ask 精准问答，Agent 自动读项目。</div>
			</div>
			<div class="toolbar">
				<button id="newChat">新建对话</button>
				<button id="help">帮助</button>
				<button id="learnCode">一键学代码</button>
				<button id="stopSpeak">停止朗读</button>
				<button id="voice">语音输入</button>
				<button id="setKey">更换密钥</button>
			</div>
		</header>

		<div id="status" class="status">正在检查配置...</div>

		<main id="messages"></main>
		<div id="loading" class="loading">正在读取上下文并请求 AI...</div>

		<section class="composer">
			<div id="attachments" class="attachments"></div>
			<div class="context-tools">
				<button id="addCurrentFile">@ 当前文件</button>
				<button id="addSelection"># 选区</button>
			</div>
			<textarea id="input" placeholder="例如：请解释当前文件 / 解释我选中的代码 / 继续讲下一个知识点"></textarea>
			<div class="mode-row">
				<div class="segmented">
					<button id="askMode" class="active">Ask</button>
					<button id="agentMode">Agent</button>
				</div>
				<span id="modeHint" class="subtitle">Ask：只回答当前上下文</span>
			</div>
			<div class="actions">
				<button id="send" class="primary">发送</button>
			</div>
		</section>
	</div>

	<script nonce="${nonce}">
		${getClientScript({
			autoSpeak: settings.autoSpeak,
			speechLanguage: escapeHtml(settings.speechLanguage),
			speechVoice: escapeHtml(settings.speechVoice),
			speechRate: settings.speechRate,
			speechPitch: settings.speechPitch
		})}
	</script>
</body>
</html>`;
}

function getClientScript(config: {
	autoSpeak: boolean;
	speechLanguage: string;
	speechVoice: string;
	speechRate: number;
	speechPitch: number;
}): string {
	return `
const vscode = acquireVsCodeApi();
const toast = document.getElementById('toast');
const messages = document.getElementById('messages');
const input = document.getElementById('input');
const attachments = document.getElementById('attachments');
const send = document.getElementById('send');
const loading = document.getElementById('loading');
const setKey = document.getElementById('setKey');
const newChat = document.getElementById('newChat');
const stopSpeak = document.getElementById('stopSpeak');
const voice = document.getElementById('voice');
const help = document.getElementById('help');
const learnCode = document.getElementById('learnCode');
const askMode = document.getElementById('askMode');
const agentMode = document.getElementById('agentMode');
const modeHint = document.getElementById('modeHint');
const status = document.getElementById('status');
const addCurrentFile = document.getElementById('addCurrentFile');
const addSelection = document.getElementById('addSelection');
const defaultAutoSpeak = ${config.autoSpeak ? 'true' : 'false'};
const speechLanguage = '${config.speechLanguage}';
const preferredVoice = '${config.speechVoice}';
const speechRate = ${config.speechRate};
const speechPitch = ${config.speechPitch};
let currentMode = 'ask';
let recognition;
let toastTimer;
let cachedVoice;
const confusedPrompt = '我还没听懂。请不要重复刚才的说法，换一个更生活化的例子，用更口语化、更少术语的方式重新讲这个知识点，并继续结合刚才那段核心代码。';
const understoodPrompt = '我听懂了。请进入下一个知识点，继续按固定教学流程输出：一句话概括、大纲、核心代码讲解、生活化比喻。';

window.addEventListener('error', event => {
	const statusElement = document.getElementById('status');
	if (statusElement) {
		statusElement.textContent = '界面脚本出错：' + event.message;
	}
});

function appendMessage(kind, text) {
	const div = document.createElement('div');
	div.className = 'message ' + kind;
	if (kind === 'assistant') {
		div.innerHTML = renderTutorDocument(text);
		div.appendChild(createMessageActions());
	} else {
		div.textContent = text;
	}
	messages.appendChild(div);
	messages.scrollTop = messages.scrollHeight;
}

function createMessageActions() {
	const wrap = document.createElement('div');
	wrap.className = 'message-actions';

	const confused = document.createElement('button');
	confused.textContent = '没听懂';
	confused.addEventListener('click', () => ask(confusedPrompt));

	const understood = document.createElement('button');
	understood.textContent = '听懂了';
	understood.addEventListener('click', () => ask(understoodPrompt));

	wrap.appendChild(confused);
	wrap.appendChild(understood);
	return wrap;
}

function escapeText(value) {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function renderInline(value) {
	const linked = renderLineReferenceLine(value);
	if (linked) {
		return linked;
	}

	let html = '';
	let index = 0;

	while (index < value.length) {
		if (value.startsWith('**', index)) {
			const end = value.indexOf('**', index + 2);
			if (end > index + 2) {
				html += '<strong>' + escapeText(value.slice(index + 2, end)) + '</strong>';
				index = end + 2;
				continue;
			}
		}

		if (value[index] === String.fromCharCode(96)) {
			const end = value.indexOf(String.fromCharCode(96), index + 1);
			if (end > index + 1) {
				html += renderCodeReference(value.slice(index + 1, end));
				index = end + 1;
				continue;
			}
		}

		html += escapeText(value[index]);
		index++;
	}

	return html;
}

function renderLineReferenceLine(value) {
	const marker = ' 第';
	const markerIndex = value.indexOf(marker);
	const lineSuffixIndex = value.lastIndexOf('行');
	if (markerIndex <= 0 || lineSuffixIndex <= markerIndex) {
		return '';
	}

	const rawPrefix = value.slice(0, markerIndex);
	const path = extractReferencePathFromText(rawPrefix);
	const linePart = value.slice(markerIndex + marker.length, lineSuffixIndex).trim();
	if (!path || !looksLikePath(path) || !isSimpleLineExpression(linePart)) {
		return '';
	}

	const refText = path + marker + linePart + '行';
	const pathIndex = rawPrefix.lastIndexOf(path);
	const before = escapeText(pathIndex >= 0 ? value.slice(0, pathIndex) : '');
	const after = escapeText(value.slice(lineSuffixIndex + 1));
	const encodedRef = escapeText(refText);
	return before + '<button class="ref-link" data-ref="' + encodedRef + '">' + encodedRef + '</button>' + after;
}

function extractReferencePathFromText(prefix) {
	const tokens = splitByWhitespace(prefix.trim());
	for (let index = tokens.length - 1; index >= 0; index--) {
		const token = stripReferencePunctuation(tokens[index]);
		if (looksLikePath(token)) {
			return token;
		}
	}
	return looksLikePath(prefix.trim()) ? prefix.trim() : '';
}

function splitByWhitespace(value) {
	const parts = [];
	let current = '';
	for (const char of value) {
		if (char === ' ' || char === '\\t' || char === '\\n' || char === '\\r') {
			if (current) {
				parts.push(current);
				current = '';
			}
		} else {
			current += char;
		}
	}
	if (current) {
		parts.push(current);
	}
	return parts;
}

function stripReferencePunctuation(value) {
	let result = '';
	for (const char of value) {
		const isAsciiLetter = (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z');
		const isDigit = char >= '0' && char <= '9';
		if (isAsciiLetter || isDigit || char === '.' || char === '/' || char === '\\\\' || char === '_' || char === '-') {
			result += char;
		}
	}
	return result;
}

function isSimpleLineExpression(value) {
	if (!value) {
		return false;
	}
	for (const char of value) {
		if (!((char >= '0' && char <= '9') || char === '-' || char === ' ')) {
			return false;
		}
	}
	return true;
}

function renderCodeReference(rawValue) {
	const value = rawValue.trim();
	if (isReferenceToken(value)) {
		return '<button class="ref-link" data-ref="' + escapeText(value) + '">' + escapeText(value) + '</button>';
	}
	return '<code>' + escapeText(rawValue) + '</code>';
}

function isReferenceToken(value) {
	if (!value || value.length > 140 || value.includes('\\n')) {
		return false;
	}
	return looksLikePath(value) || looksLikeFunction(value);
}

function looksLikePath(value) {
	const slash = value.includes('/') || value.includes('\\\\\\\\');
	const dot = value.lastIndexOf('.');
	return slash || (dot > 0 && dot < value.length - 1 && value.length - dot <= 10);
}

function looksLikeFunction(value) {
	if (!value.endsWith('()')) {
		return false;
	}
	const name = value.slice(0, -2);
	if (!name) {
		return false;
	}
	const first = name[0];
	if (!((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || first === '_' || first === '$')) {
		return false;
	}
	for (const char of name.slice(1)) {
		if (!((char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') || char === '_' || char === '$')) {
			return false;
		}
	}
	return true;
}

function renderTutorDocument(text) {
	const lines = text.trim().replaceAll('\\\\r\\\\n', '\\\\n').replaceAll('\\\\r', '\\\\n').split('\\\\n');
	const html = [];
	let listType = '';
	let inCodeBlock = false;
	let codeLang = '';
	let codeLines = [];
	const fence = String.fromCharCode(96).repeat(3);
	const fullWidthFence = String.fromCharCode(65344).repeat(3);

	function closeList() {
		if (listType) {
			html.push('</' + listType + '>');
			listType = '';
		}
	}

	function closeCodeBlock() {
		if (!inCodeBlock) {
			return;
		}
		const langBadge = codeLang ? '<div class="code-lang">' + escapeText(codeLang) + '</div>' : '';
		html.push('<pre>' + langBadge + '<code>' + escapeText(codeLines.join('\\\\n')) + '</code></pre>');
		inCodeBlock = false;
		codeLang = '';
		codeLines = [];
	}

	for (const rawLine of lines) {
		const line = rawLine.trim();

		const fenceLength = rawLine.startsWith(fence) ? fence.length : rawLine.startsWith(fullWidthFence) ? fullWidthFence.length : 0;
		if (fenceLength > 0) {
			closeList();
			if (inCodeBlock) {
				closeCodeBlock();
			} else {
				inCodeBlock = true;
				codeLang = rawLine.slice(fenceLength).trim();
				codeLines = [];
			}
			continue;
		}

		if (inCodeBlock) {
			codeLines.push(rawLine);
			continue;
		}

		if (!line) {
			closeList();
			continue;
		}

		const numbered = parseNumberedListItem(line);
		if (numbered) {
			if (listType !== 'ol') {
				closeList();
				html.push('<ol>');
				listType = 'ol';
			}
			html.push('<li>' + renderInline(numbered) + '</li>');
			continue;
		}

		const bullet = parseBulletListItem(line);
		if (bullet) {
			if (listType !== 'ul') {
				closeList();
				html.push('<ul>');
				listType = 'ul';
			}
			html.push('<li>' + renderInline(bullet) + '</li>');
			continue;
		}

		closeList();

		if (/^(现在讲|先给你|第一个知识点|听懂了吗)/.test(line)) {
			html.push('<div class="section-title">' + renderInline(line) + '</div>');
		} else if (line.length <= 28 && /[:：]$/.test(line)) {
			html.push('<div class="doc-title">' + renderInline(line) + '</div>');
		} else {
			html.push('<p>' + renderInline(line) + '</p>');
		}
	}

	closeList();
	closeCodeBlock();
	return html.join('');
}

function parseNumberedListItem(line) {
	const dot = line.indexOf('.');
	if (dot <= 0) {
		return undefined;
	}

	const number = line.slice(0, dot);
	for (const char of number) {
		if (char < '0' || char > '9') {
			return undefined;
		}
	}

	const rest = line.slice(dot + 1).trimStart();
	return rest || undefined;
}

function parseBulletListItem(line) {
	if ((line.startsWith('- ') || line.startsWith('* ')) && line.length > 2) {
		return line.slice(2);
	}

	return undefined;
}

function showToast(text) {
	toast.textContent = text;
	toast.classList.add('active');
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => toast.classList.remove('active'), 3500);
}

function renderAttachments(items) {
	attachments.innerHTML = '';
	attachments.classList.toggle('active', items.length > 0);
	for (const item of items) {
		const chip = document.createElement('div');
		chip.className = 'chip';
		chip.title = item.path + (item.startLine ? ':' + item.startLine + '-' + item.endLine : '');

		const label = document.createElement('span');
		label.className = 'chip-label';
		label.textContent = item.label;

		const remove = document.createElement('button');
		remove.textContent = '×';
		remove.title = '移除上下文';
		remove.addEventListener('click', () => vscode.postMessage({ type: 'removeAttachment', id: item.id }));

		chip.appendChild(label);
		chip.appendChild(remove);
		attachments.appendChild(chip);
	}
}

function setMode(mode) {
	currentMode = mode;
	askMode.classList.toggle('active', mode === 'ask');
	agentMode.classList.toggle('active', mode === 'agent');
	modeHint.textContent = mode === 'agent'
		? 'Agent：自动读取项目结构'
		: 'Ask：只回答当前上下文';
}

function ask(text) {
	const value = (text || input.value).trim();
	if (!value) {
		return;
	}
	input.value = '';
	vscode.postMessage({ type: 'ask', text: value, mode: currentMode });
}

function speak(text, lang) {
	if (!defaultAutoSpeak || !('speechSynthesis' in window)) {
		return;
	}
	window.speechSynthesis.cancel();
	const utterance = new SpeechSynthesisUtterance(text);
	utterance.lang = lang || speechLanguage;
	utterance.rate = speechRate;
	utterance.pitch = speechPitch;
	const voice = pickVoice(lang || speechLanguage);
	if (voice) {
		utterance.voice = voice;
	}
	window.speechSynthesis.speak(utterance);
}

function pickVoice(lang) {
	const voices = window.speechSynthesis.getVoices();
	if (!voices.length) {
		return undefined;
	}

	if (cachedVoice && voices.includes(cachedVoice)) {
		return cachedVoice;
	}

	const lowerPreferred = preferredVoice.toLowerCase();
	const normalizedLang = (lang || speechLanguage).toLowerCase();
	const zhVoices = voices.filter(voice => voice.lang.toLowerCase().startsWith(normalizedLang.toLowerCase().slice(0, 2)));
	cachedVoice =
		voices.find(voice => voice.name.toLowerCase() === lowerPreferred) ||
		voices.find(voice => voice.name.toLowerCase().includes(lowerPreferred)) ||
		zhVoices.find(voice => /xiaoxiao|yunxi|yunjian|xiaoyi|xiaobei|neural|natural|online/i.test(voice.name)) ||
		zhVoices[0] ||
		voices.find(voice => voice.lang.toLowerCase().startsWith('zh')) ||
		voices[0];
	return cachedVoice;
}

if ('speechSynthesis' in window) {
	window.speechSynthesis.onvoiceschanged = () => {
		cachedVoice = undefined;
		pickVoice(speechLanguage);
	};
	pickVoice(speechLanguage);
}

function startVoiceInput() {
	const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
	if (!SpeechRecognition) {
		showToast('当前 Webview 不支持浏览器语音识别。可以先用文字输入，朗读仍可用。');
		return;
	}

	if (!recognition) {
		recognition = new SpeechRecognition();
		recognition.lang = speechLanguage;
		recognition.interimResults = false;
		recognition.continuous = false;
		recognition.onresult = event => {
			const text = Array.from(event.results)
				.map(result => result[0]?.transcript || '')
				.join('')
				.trim();
			if (text) {
				ask(text);
			}
		};
		recognition.onerror = event => showToast('语音识别失败：' + event.error);
	}

	recognition.start();
	showToast('我在听，说完会自动发送。');
}

send.addEventListener('click', () => ask());
messages.addEventListener('click', event => {
	const target = event.target;
	if (target instanceof HTMLElement && target.classList.contains('ref-link')) {
		const text = target.getAttribute('data-ref');
		if (text) {
			vscode.postMessage({ type: 'openReference', text });
		}
	}
});
setKey.addEventListener('click', () => vscode.postMessage({ type: 'setApiKey' }));
newChat.addEventListener('click', () => vscode.postMessage({ type: 'newChat' }));
addCurrentFile.addEventListener('click', () => vscode.postMessage({ type: 'addCurrentFile' }));
addSelection.addEventListener('click', () => vscode.postMessage({ type: 'addSelection' }));
askMode.addEventListener('click', () => setMode('ask'));
agentMode.addEventListener('click', () => setMode('agent'));
learnCode.addEventListener('click', () => {
	setMode('ask');
	ask('请根据我当前 VS Code 状态开始教学：如果我添加了上下文，就解释上下文；如果我选中了代码，就解释选区；如果都没有，就讲当前文件。只讲一个知识点，并按固定教学流程输出：一句话概括、大纲、核心代码讲解、生活化比喻。');
});
help.addEventListener('click', () => showToast('Ask：解释当前上下文。Agent：自动扫描项目并规划路线。右键资源管理器文件可添加上下文。'));
stopSpeak.addEventListener('click', () => {
	window.speechSynthesis?.cancel();
	vscode.postMessage({ type: 'stopSpeaking' });
});
voice.addEventListener('click', startVoiceInput);
input.addEventListener('keydown', event => {
	if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
		event.preventDefault();
		ask();
		return;
	}
	if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
		return;
	}
});

window.addEventListener('dragover', event => {
	event.preventDefault();
	document.body.classList.add('dragging');
});
window.addEventListener('dragleave', () => document.body.classList.remove('dragging'));
window.addEventListener('drop', event => {
	event.preventDefault();
	document.body.classList.remove('dragging');
	const items = Array.from(event.dataTransfer?.types || [])
		.map(type => ({ type, value: event.dataTransfer?.getData(type) || '' }))
		.filter(item => item.value);
	const files = Array.from(event.dataTransfer?.files || [])
		.map(file => ({ name: file.name, path: file.path || file.webkitRelativePath || undefined }))
		.filter(file => file.name);
	if (files.length === 0 && items.length === 0) {
		showToast('没有识别到拖入文件。可以右键文件添加到上下文。');
		return;
	}
	vscode.postMessage({ type: 'addDroppedFiles', files, items });
});

window.addEventListener('message', event => {
	const message = event.data;
	if (message.type === 'user') {
		appendMessage('user', message.text);
	}
	if (message.type === 'assistant') {
		appendMessage('assistant', message.text);
		if (message.autoSpeak) {
			speak(message.text, message.lang);
		}
	}
	if (message.type === 'notice' || message.type === 'toast') {
		showToast(message.text);
	}
	if (message.type === 'ready') {
		status.textContent = message.text;
	}
	if (message.type === 'resetChat') {
		messages.innerHTML = '';
	}
	if (message.type === 'attachments') {
		renderAttachments(message.attachments || []);
	}
	if (message.type === 'error') {
		appendMessage('error', message.text);
	}
	if (message.type === 'loading') {
		loading.classList.toggle('active', Boolean(message.value));
		send.disabled = Boolean(message.value);
	}
	if (message.type === 'stopSpeaking') {
		window.speechSynthesis?.cancel();
	}
});

vscode.postMessage({ type: 'ready' });
`;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function getNonce(): string {
	let text = '';
	const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) {
		text += possible.charAt(Math.floor(Math.random() * possible.length));
	}
	return text;
}
