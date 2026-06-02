export interface TutorSettings {
	apiBaseUrl: string;
	model: string;
	temperature: number;
	maxContextChars: number;
	maxSearchFiles: number;
	autoSpeak: boolean;
	speechLanguage: string;
	speechVoice: string;
	speechRate: number;
	speechPitch: number;
	openOnStartup: boolean;
}

export interface WebviewRequest {
	type: 'ask' | 'setApiKey' | 'clearApiKey' | 'stopSpeaking' | 'ready' | 'addCurrentFile' | 'addSelection' | 'addDroppedFiles' | 'removeAttachment' | 'newChat' | 'openReference';
	text?: string;
	id?: string;
	mode?: 'ask' | 'agent';
	files?: Array<{ name: string; path?: string }>;
	items?: Array<{ type: string; value: string }>;
}
