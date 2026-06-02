import * as vscode from 'vscode';

export async function openReference(rawText: string): Promise<boolean> {
	const lineRef = parseLineReference(rawText);
	const reference = (lineRef?.path ?? rawText).replace(/[()]/g, '').trim();
	if (!reference) {
		return false;
	}

	const fileUri = await findWorkspaceFile(reference);
	if (fileUri) {
		const document = await vscode.workspace.openTextDocument(fileUri);
		const editor = await vscode.window.showTextDocument(document, { preview: false });
		if (lineRef) {
			const startLine = Math.max(0, lineRef.startLine - 1);
			const endLine = Math.max(startLine, lineRef.endLine - 1);
			const endCharacter = document.lineAt(endLine).text.length;
			const range = new vscode.Range(startLine, 0, endLine, endCharacter);
			editor.selection = new vscode.Selection(range.start, range.end);
			editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
		}
		return true;
	}

	const symbol = await findWorkspaceSymbol(reference);
	if (symbol) {
		const document = await vscode.workspace.openTextDocument(symbol.uri);
		const editor = await vscode.window.showTextDocument(document, { preview: false });
		editor.selection = new vscode.Selection(symbol.range.start, symbol.range.start);
		editor.revealRange(symbol.range, vscode.TextEditorRevealType.InCenter);
		return true;
	}

	return false;
}

function parseLineReference(rawText: string): { path: string; startLine: number; endLine: number } | undefined {
	const text = rawText.trim();
	const marker = ' 第';
	const markerIndex = text.indexOf(marker);
	const lineSuffixIndex = text.lastIndexOf('行');
	if (markerIndex <= 0 || lineSuffixIndex <= markerIndex) {
		return undefined;
	}

	const path = extractReferencePath(text.slice(0, markerIndex).trim());
	if (!path) {
		return undefined;
	}

	const linePart = text.slice(markerIndex + marker.length, lineSuffixIndex).trim();
	const dashIndex = linePart.indexOf('-');
	if (dashIndex >= 0) {
		const start = Number.parseInt(linePart.slice(0, dashIndex).trim(), 10);
		const end = Number.parseInt(linePart.slice(dashIndex + 1).trim(), 10);
		if (Number.isFinite(start) && Number.isFinite(end)) {
			return { path, startLine: start, endLine: end };
		}
		return undefined;
	}

	const line = Number.parseInt(linePart, 10);
	if (Number.isFinite(line)) {
		return { path, startLine: line, endLine: line };
	}

	return undefined;
}

function extractReferencePath(prefix: string): string | undefined {
	const tokens = prefix.split(/\s+/).filter(Boolean);
	for (let index = tokens.length - 1; index >= 0; index--) {
		const token = tokens[index].replace(/[，。、“”"'`：:;；（）()]/g, '');
		if (looksLikeFileReference(token)) {
			return token;
		}
	}
	return looksLikeFileReference(prefix) ? prefix : undefined;
}

async function findWorkspaceFile(reference: string): Promise<vscode.Uri | undefined> {
	const normalized = reference.replace(/\\/g, '/');
	if (!looksLikeFileReference(normalized)) {
		return undefined;
	}

	const direct = vscode.workspace.workspaceFolders?.map(folder => vscode.Uri.joinPath(folder.uri, normalized)) ?? [];
	for (const uri of direct) {
		try {
			await vscode.workspace.fs.stat(uri);
			return uri;
		} catch {
			// Fall through to fuzzy matching.
		}
	}

	const fileName = basename(normalized);
	const matches = await vscode.workspace.findFiles(
		`**/${fileName}`,
		'**/{node_modules,.git,out,dist,build,target,.vscode-test,coverage,.idea,.gradle}/**',
		20
	);
	return matches.find(uri => vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/').endsWith(normalized)) ?? matches[0];
}

async function findWorkspaceSymbol(name: string): Promise<{ uri: vscode.Uri; range: vscode.Range } | undefined> {
	const cleanName = name.replace(/\(.*\)$/, '').trim();
	if (!cleanName || cleanName.includes('/') || cleanName.includes('\\')) {
		return undefined;
	}

	const files = await vscode.workspace.findFiles(
		'**/*.{ts,tsx,js,jsx,java,py,go,rs,cs,cpp,c,h,hpp,vue,svelte}',
		'**/{node_modules,.git,out,dist,build,target,.vscode-test,coverage,.idea,.gradle}/**',
		120
	);

	for (const uri of files) {
		const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
			'vscode.executeDocumentSymbolProvider',
			uri
		);
		const match = findSymbolByName(symbols ?? [], cleanName);
		if (match) {
			return { uri, range: match.range };
		}
	}

	return undefined;
}

function findSymbolByName(symbols: vscode.DocumentSymbol[], name: string): vscode.DocumentSymbol | undefined {
	for (const symbol of symbols) {
		if (symbol.name === name || symbol.name.startsWith(`${name}(`)) {
			return symbol;
		}
		const child = findSymbolByName(symbol.children, name);
		if (child) {
			return child;
		}
	}
	return undefined;
}

function looksLikeFileReference(value: string): boolean {
	return value.includes('/') || value.includes('\\') || /\.[A-Za-z0-9]{1,8}$/.test(value);
}

function basename(path: string): string {
	return path.split(/[\\/]/).pop() ?? path;
}
