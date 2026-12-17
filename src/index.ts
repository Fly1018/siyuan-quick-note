import {fetchSyncPost, getActiveEditor, openTab, Plugin, Setting, showMessage} from "siyuan";
import "./index.css";

interface QuickNoteConfig {
    notebook: string;
    docId: string;
    docTitle: string;
}

interface ApiResponse<T = unknown> {
    code: number;
    msg?: string;
    data?: T;
}

interface NotebookItem {
    id: string;
    name: string;
    closed?: boolean;
}

interface DocRow {
    id: string;
    content?: string;
    hpath?: string;
}

interface DocFile {
    id: string;
    name: string;
}

interface AssetSuccess {
    index: number;
    name: string;
    path: string;
}

interface AssetUploadData {
    errFiles?: string[] | null;
    failedFiles?: unknown[] | null;
    succFiles?: AssetSuccess[] | null;
    succMap?: Record<string, string> | null;
}

interface ElectronDesktopSource {
    display_id?: string;
    thumbnail?: {
        toDataURL?: () => string;
        toPNG?: () => Uint8Array;
    };
}

interface ElectronDisplay {
    id?: number | string;
    size?: {width: number; height: number};
    scaleFactor?: number;
}

interface ElectronLike {
    desktopCapturer?: {
        getSources(options: {
            types: string[];
            thumbnailSize?: {width: number; height: number};
        }): Promise<ElectronDesktopSource[]>;
    };
    screen?: {
        getPrimaryDisplay?: () => ElectronDisplay;
        getDisplayNearestPoint?: (point: {x: number; y: number}) => ElectronDisplay;
    };
}

interface ShotImageRect {
    left: number;
    top: number;
    width: number;
    height: number;
    naturalWidth: number;
    naturalHeight: number;
}

interface ShotHandlers {
    onKeydown: (event: KeyboardEvent) => void;
    onPointerDown: (event: PointerEvent) => void;
    onPointerMove: (event: PointerEvent) => void;
    onPointerUp: (event: PointerEvent) => void;
    onContextMenu: (event: MouseEvent) => void;
}

interface ShotState {
    overlay: HTMLDivElement;
    imageDataUrl: string;
    tip: HTMLDivElement;
    selection: HTMLDivElement;
    sizeLabel: HTMLDivElement;
    imageRect: ShotImageRect | null;
    startX: number;
    startY: number;
    dragging: boolean;
    pointerId: number | null;
    handlers: ShotHandlers;
}

const STORAGE_KEY = "siyuan-quick-note:config:v1";
const DRAFT_KEY = "siyuan-quick-note:draft:v1";
const POS_KEY = "siyuan-quick-note:pos:v1";
const SIZE_KEY = "siyuan-quick-note:size:v1";
const QUOTE_KEY = "siyuan-quick-note:quote:v1";
const DOCK_TYPE = "quickNoteComments";
const COMMENT_ICON_ID = "iconQuickNoteComment";
const AUTO_DOC = "__auto__";
const HOTKEY_OPEN = "⌥⇧N";
const MIN_PANEL_WIDTH = 360;
const MIN_PANEL_HEIGHT = 260;
const MAX_QUOTE_LENGTH = 2000;

type LineFormat = "ul" | "ol" | "task" | "quote" | "h1" | "h2" | "h3";
type ResizeKind = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

interface QuoteContext {
    blockId: string;
    text: string;
}

interface ProtyleLike {
    protyle?: {
        toolbar?: {range?: Range};
    };
    toolbar?: {range?: Range};
}

interface BlockChild {
    id: string;
    type: string;
    subtype?: string;
    content?: string;
    markdown?: string;
}

interface CommentEntry {
    id: string;
    timestampId: string;
    time: string;
    quote: string;
    comment: string;
    sourceId: string;
}

interface ResizeState {
    pointerId: number;
    kind: ResizeKind;
    startX: number;
    startY: number;
    left: number;
    top: number;
    width: number;
    height: number;
    handle: HTMLElement;
}

const TOOLBAR_I18N: Record<string, string> = {
    bold: "fmtBold",
    italic: "fmtItalic",
    strike: "fmtStrike",
    mark: "fmtMark",
    code: "fmtCode",
    h1: "fmtH1",
    h2: "fmtH2",
    h3: "fmtH3",
    ul: "fmtUl",
    ol: "fmtOl",
    task: "fmtTask",
    quote: "fmtQuote",
    codeblock: "fmtCodeBlock",
    divider: "fmtDivider",
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const DEFAULT_CONFIG: QuickNoteConfig = {
    notebook: "",
    docId: "",
    docTitle: "",
};

const api = <T = unknown>(url: string, data: Record<string, unknown>): Promise<ApiResponse<T>> => {
    return fetchSyncPost(url, data, undefined, false) as unknown as Promise<ApiResponse<T>>;
};

const pad2 = (value: number): string => String(value).padStart(2, "0");

const formatStamp = (date: Date): string => {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

const formatFileStamp = (date: Date): string => {
    return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
};

export default class QuickNotePlugin extends Plugin {
    private config: QuickNoteConfig = {...DEFAULT_CONFIG};

    private overlay: HTMLDivElement | null = null;
    private panel: HTMLDivElement | null = null;
    private header: HTMLDivElement | null = null;
    private textarea: HTMLTextAreaElement | null = null;
    private targetText: HTMLSpanElement | null = null;
    private draftHint: HTMLDivElement | null = null;
    private statusEl: HTMLDivElement | null = null;
    private saveBtn: HTMLButtonElement | null = null;
    private cancelBtn: HTMLButtonElement | null = null;
    private previousFocus: HTMLElement | null = null;
    private drag: {pointerId: number; offsetX: number; offsetY: number} | null = null;
    private resize: ResizeState | null = null;
    private shot: ShotState | null = null;
    private captureSelection: {start: number; end: number} | null = null;
    private screenshotting = false;
    private saving = false;
    private quote: QuoteContext | null = null;
    private quoteEl: HTMLDivElement | null = null;
    private quoteText: HTMLDivElement | null = null;
    private listOverlay: HTMLDivElement | null = null;
    private listBody: HTMLDivElement | null = null;
    private listCountEl: HTMLSpanElement | null = null;
    private listReturnPopup = false;
    private listKeyHandler: ((event: KeyboardEvent) => void) | null = null;
    private dockBody: HTMLDivElement | null = null;
    private dockCountEl: HTMLSpanElement | null = null;
    private dockRequestId = 0;

    private notebookSelect: HTMLSelectElement | null = null;
    private docSelect: HTMLSelectElement | null = null;
    private settingsRequestId = 0;

    onload() {
        this.config = this.loadConfig();
        this.quote = this.loadQuote();

        this.addIcons(`<symbol id="${COMMENT_ICON_ID}" viewBox="0 0 32 32">
<path d="M6 6.5h20a2.5 2.5 0 0 1 2.5 2.5v10.5a2.5 2.5 0 0 1-2.5 2.5h-9.5L11 26.5V22H6a2.5 2.5 0 0 1-2.5-2.5V9A2.5 2.5 0 0 1 6 6.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
<path d="M10 12.2h12M10 16.8h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
</symbol>`);

        this.addToolbarItem({
            name: "quickNoteComment",
            icon: COMMENT_ICON_ID,
            tip: this.t("toolbarQuoteComment"),
            tipPosition: "n",
            click: (protyle) => this.openQuotePopup(protyle),
        });

        this.addDock({
            config: {
                position: "RightTop",
                size: {width: 320, height: 0},
                icon: COMMENT_ICON_ID,
                title: this.t("listTitle"),
            },
            data: {},
            type: DOCK_TYPE,
            init: (custom) => {
                this.initCommentDock(custom.element as HTMLElement);
            },
            destroy: () => {
                this.dockRequestId++;
                this.dockBody = null;
                this.dockCountEl = null;
            },
        });

        this.addCommand({
            langKey: "commandOpen",
            hotkey: HOTKEY_OPEN,
            execute: () => this.openPopup(),
        });
        this.addCommand({
            langKey: "commandOpenSettings",
            execute: () => this.openSetting(),
        });
        this.addCommand({
            langKey: "commandScreenshot",
            execute: () => {
                this.openPopup();
                void this.startScreenshot();
            },
        });
        this.addCommand({
            langKey: "commandListComments",
            execute: () => {
                void this.openCommentList();
            },
        });

        this.registerSetting();
    }

    onunload() {
        this.closeCommentList(false);
        this.closeShotSelector();
        this.closePopup(false);
        try {
            this.removeDock(DOCK_TYPE);
        } catch (error) {
            console.warn(`[${this.name}] failed to remove dock`, error);
        }
        this.dockRequestId++;
        this.dockBody = null;
        this.dockCountEl = null;
        (this.setting as unknown as {close?: () => void})?.close?.();
    }

    async uninstall() {
        try {
            localStorage.removeItem(STORAGE_KEY);
            localStorage.removeItem(DRAFT_KEY);
            localStorage.removeItem(POS_KEY);
            localStorage.removeItem(SIZE_KEY);
            localStorage.removeItem(QUOTE_KEY);
        } catch (error) {
            console.warn(`[${this.name}] failed to clear storage`, error);
        }
    }

    // ---------------------------------------------------------------- i18n

    private t(key: string, vars: Record<string, string | number> = {}): string {
        const dict = (this.i18n || {}) as unknown as Record<string, unknown>;
        let text = String(dict[key] ?? key);
        Object.keys(vars).forEach((name) => {
            text = text.split("${" + name + "}").join(String(vars[name]));
        });
        return text;
    }

    // ---------------------------------------------------------------- config & draft

    private loadConfig(): QuickNoteConfig {
        try {
            const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
            if (raw && typeof raw === "object") {
                return {
                    notebook: typeof raw.notebook === "string" ? raw.notebook : "",
                    docId: typeof raw.docId === "string" ? raw.docId : "",
                    docTitle: typeof raw.docTitle === "string" ? raw.docTitle : "",
                };
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to read config`, error);
        }
        return {...DEFAULT_CONFIG};
    }

    private saveConfig(): void {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
        } catch (error) {
            console.warn(`[${this.name}] failed to write config`, error);
        }
    }

    private loadDraft(): string {
        try {
            return localStorage.getItem(DRAFT_KEY) || "";
        } catch (error) {
            console.warn(`[${this.name}] failed to read draft`, error);
            return "";
        }
    }

    private saveDraft(value: string): void {
        try {
            if (value) {
                localStorage.setItem(DRAFT_KEY, value);
            } else {
                localStorage.removeItem(DRAFT_KEY);
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to write draft`, error);
        }
    }

    private clearDraft(): void {
        try {
            localStorage.removeItem(DRAFT_KEY);
        } catch (error) {
            console.warn(`[${this.name}] failed to clear draft`, error);
        }
    }

    private loadPosition(): {x: number; y: number} | null {
        try {
            const raw = JSON.parse(localStorage.getItem(POS_KEY) || "null");
            if (raw && typeof raw.x === "number" && typeof raw.y === "number"
                && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
                return {x: raw.x, y: raw.y};
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to read position`, error);
        }
        return null;
    }

    private savePosition(x: number, y: number): void {
        try {
            localStorage.setItem(POS_KEY, JSON.stringify({x: Math.round(x), y: Math.round(y)}));
        } catch (error) {
            console.warn(`[${this.name}] failed to write position`, error);
        }
    }

    private clearPosition(): void {
        try {
            localStorage.removeItem(POS_KEY);
        } catch (error) {
            console.warn(`[${this.name}] failed to clear position`, error);
        }
    }

    private loadSize(): {width: number; height: number} | null {
        try {
            const raw = JSON.parse(localStorage.getItem(SIZE_KEY) || "null");
            if (raw && typeof raw.width === "number" && typeof raw.height === "number"
                && Number.isFinite(raw.width) && Number.isFinite(raw.height)) {
                return {width: raw.width, height: raw.height};
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to read size`, error);
        }
        return null;
    }

    private saveSize(width: number, height: number): void {
        try {
            localStorage.setItem(SIZE_KEY, JSON.stringify({width: Math.round(width), height: Math.round(height)}));
        } catch (error) {
            console.warn(`[${this.name}] failed to write size`, error);
        }
    }

    private clearSize(): void {
        try {
            localStorage.removeItem(SIZE_KEY);
        } catch (error) {
            console.warn(`[${this.name}] failed to clear size`, error);
        }
    }

    private loadQuote(): QuoteContext | null {
        try {
            const raw = JSON.parse(localStorage.getItem(QUOTE_KEY) || "null");
            if (raw && typeof raw.text === "string" && raw.text) {
                return {
                    blockId: typeof raw.blockId === "string" ? raw.blockId : "",
                    text: raw.text,
                };
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to read quote`, error);
        }
        return null;
    }

    private saveQuote(): void {
        try {
            if (this.quote) {
                localStorage.setItem(QUOTE_KEY, JSON.stringify(this.quote));
            } else {
                localStorage.removeItem(QUOTE_KEY);
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to write quote`, error);
        }
    }

    private clearQuote(): void {
        try {
            localStorage.removeItem(QUOTE_KEY);
        } catch (error) {
            console.warn(`[${this.name}] failed to clear quote`, error);
        }
    }

    // ---------------------------------------------------------------- settings

    private registerSetting(): void {
        this.setting = new Setting({});

        this.setting.addItem({
            title: this.t("settingNotebookTitle"),
            description: this.t("settingNotebookDesc"),
            createActionElement: () => {
                const select = document.createElement("select");
                select.className = "b3-select fn__size200";
                select.addEventListener("change", () => {
                    this.config.notebook = select.value;
                    this.config.docId = "";
                    this.config.docTitle = "";
                    this.saveConfig();
                    this.updateTargetLabel();
                    void this.loadDocsForNotebook(select.value);
                });
                this.notebookSelect = select;
                return select;
            },
        });

        this.setting.addItem({
            title: this.t("settingDocTitle"),
            description: this.t("settingDocDesc"),
            createActionElement: () => {
                const select = document.createElement("select");
                select.className = "b3-select fn__size200";
                select.addEventListener("change", () => {
                    if (this.notebookSelect?.value) {
                        this.config.notebook = this.notebookSelect.value;
                    }
                    if (select.value === AUTO_DOC) {
                        this.config.docId = "";
                        this.config.docTitle = "";
                    } else {
                        const option = select.selectedOptions[0];
                        this.config.docId = select.value;
                        this.config.docTitle = option?.dataset.title || option?.textContent || "";
                    }
                    this.saveConfig();
                    this.updateTargetLabel();
                });
                this.docSelect = select;
                return select;
            },
        });

        this.setting.addItem({
            title: this.t("settingRefreshTitle"),
            description: this.t("settingRefreshDesc"),
            createActionElement: () => {
                const button = document.createElement("button");
                button.className = "b3-button b3-button--outline";
                button.textContent = this.t("settingRefreshButton");
                button.addEventListener("click", () => {
                    void this.loadSettingsOptions();
                });
                return button;
            },
        });
    }

    openSetting(): void {
        void this.loadSettingsOptions();
        super.openSetting();
    }

    private async loadSettingsOptions(): Promise<void> {
        const requestId = ++this.settingsRequestId;
        try {
            const res = await api<{notebooks: NotebookItem[]}>("/api/notebook/lsNotebooks", {});
            if (requestId !== this.settingsRequestId) {
                return;
            }
            const notebooks = (res.data?.notebooks || []).filter((item) => !item.closed);
            const select = this.notebookSelect;
            if (!select) {
                return;
            }
            select.innerHTML = "";
            notebooks.forEach((item) => {
                const option = document.createElement("option");
                option.value = item.id;
                option.textContent = item.name;
                select.append(option);
            });
            if (notebooks.length === 0) {
                const option = document.createElement("option");
                option.value = "";
                option.textContent = this.t("settingNoNotebook");
                select.append(option);
                select.disabled = true;
                this.fillDocSelect([], "");
                return;
            }
            select.disabled = false;
            let selected = this.config.notebook;
            if (!notebooks.some((item) => item.id === selected)) {
                selected = notebooks[0].id;
                if (this.config.notebook) {
                    this.config.notebook = selected;
                    this.config.docId = "";
                    this.config.docTitle = "";
                    this.saveConfig();
                    this.updateTargetLabel();
                }
            }
            select.value = selected;
            await this.loadDocsForNotebook(selected);
        } catch (error) {
            console.warn(`[${this.name}] failed to load notebooks`, error);
        }
    }

    private async loadDocsForNotebook(notebookId: string): Promise<void> {
        const requestId = ++this.settingsRequestId;
        if (!notebookId) {
            this.fillDocSelect([], "");
            return;
        }
        if (this.docSelect) {
            this.docSelect.disabled = true;
        }
        const safeId = notebookId.replace(/'/g, "''");
        try {
            const res = await api<DocRow[]>("/api/query/sql", {
                stmt: `SELECT id, content, hpath FROM blocks WHERE type = 'd' AND box = '${safeId}' ORDER BY hpath LIMIT 500`,
            });
            if (requestId !== this.settingsRequestId) {
                return;
            }
            const rows = Array.isArray(res.data) ? res.data : [];
            this.fillDocSelect(rows, this.config.docId);
        } catch (error) {
            if (requestId !== this.settingsRequestId) {
                return;
            }
            console.warn(`[${this.name}] failed to query docs, falling back to listDocsByPath`, error);
            try {
                const res = await api<{files: DocFile[]}>("/api/filetree/listDocsByPath", {
                    notebook: notebookId,
                    path: "/",
                });
                if (requestId !== this.settingsRequestId) {
                    return;
                }
                const files = res.data?.files || [];
                this.fillDocSelect(files.map((file) => ({
                    id: file.id,
                    content: file.name,
                    hpath: file.name,
                })), this.config.docId);
            } catch (fallbackError) {
                console.warn(`[${this.name}] failed to list docs`, fallbackError);
                this.fillDocSelect([], this.config.docId);
            }
        }
    }

    private fillDocSelect(docs: DocRow[], selectedId: string): void {
        const select = this.docSelect;
        if (!select) {
            return;
        }
        select.innerHTML = "";
        const autoOption = document.createElement("option");
        autoOption.value = AUTO_DOC;
        autoOption.textContent = this.t("settingAutoDoc");
        select.append(autoOption);

        let matched = false;
        docs.forEach((doc) => {
            const title = doc.content || doc.hpath || doc.id;
            const option = document.createElement("option");
            option.value = doc.id;
            option.textContent = doc.hpath || title;
            option.dataset.title = title;
            if (doc.id === selectedId) {
                option.selected = true;
                matched = true;
            }
            select.append(option);
        });

        if (selectedId && !matched) {
            const option = document.createElement("option");
            option.value = selectedId;
            option.textContent = this.config.docTitle || selectedId;
            option.dataset.title = this.config.docTitle || selectedId;
            option.selected = true;
            select.append(option);
        }
        if (!selectedId) {
            autoOption.selected = true;
        }
        select.disabled = false;
    }

    // ---------------------------------------------------------------- popup

    private openPopup(): void {
        if (this.overlay) {
            this.textarea?.focus();
            return;
        }
        this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        this.mountPopup();
        this.restorePanelSize();
        this.restorePanelPosition();

        const draft = this.loadDraft();
        if (draft && this.textarea) {
            this.textarea.value = draft;
            if (this.draftHint) {
                this.draftHint.hidden = false;
            }
        }
        this.updateTargetLabel();
        void this.refreshTargetLabel();

        requestAnimationFrame(() => {
            if (!this.textarea) {
                return;
            }
            this.autoGrow();
            this.textarea.focus();
            const length = this.textarea.value.length;
            this.textarea.setSelectionRange(length, length);
        });
    }

    private mountPopup(): void {
        const overlay = document.createElement("div");
        overlay.className = "quick-note-overlay";
        overlay.innerHTML = `
<div class="quick-note-panel quick-note-panel--enter" role="dialog" aria-modal="true" aria-labelledby="quick-note-title">
  <div class="quick-note-header">
    <div class="quick-note-heading">
      <span class="quick-note-logo" aria-hidden="true">
        <svg viewBox="0 0 32 32"><path d="M8 5.5h11.2L24.5 11v15.5h-16.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M19.2 5.5V11h5.3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 16h8.5M12 20.2h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </span>
      <span class="quick-note-title" id="quick-note-title"></span>
      <button class="quick-note-target" type="button">
        <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 5.5h11.2L24.5 11v15.5h-16.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M19.2 5.5V11h5.3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
        <span class="quick-note-target-text"></span>
      </button>
    </div>
    <button class="quick-note-close" type="button">
      <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M9 9l14 14M23 9L9 23" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
    </button>
  </div>
  <div class="quick-note-quote" hidden>
    <div class="quick-note-quote-main">
      <div class="quick-note-quote-label"></div>
      <div class="quick-note-quote-text"></div>
    </div>
    <button class="quick-note-quote-remove" type="button">×</button>
  </div>
  <div class="quick-note-toolbar" role="toolbar">
    <button class="quick-note-tool" type="button" data-format="bold"><b>B</b></button>
    <button class="quick-note-tool" type="button" data-format="italic"><span class="quick-note-tool-italic">I</span></button>
    <button class="quick-note-tool" type="button" data-format="strike"><span class="quick-note-tool-strike">S</span></button>
    <button class="quick-note-tool" type="button" data-format="mark"><span class="quick-note-tool-script">==</span></button>
    <button class="quick-note-tool" type="button" data-format="code"><span class="quick-note-tool-mono">&lt;/&gt;</span></button>
    <span class="quick-note-tool-sep" aria-hidden="true"></span>
    <button class="quick-note-tool" type="button" data-format="h1">H1</button>
    <button class="quick-note-tool" type="button" data-format="h2">H2</button>
    <button class="quick-note-tool" type="button" data-format="h3">H3</button>
    <span class="quick-note-tool-sep" aria-hidden="true"></span>
    <button class="quick-note-tool" type="button" data-format="ul"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="2.2" cy="4" r="1.15" fill="currentColor"/><path d="M5.5 4h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="2.2" cy="8" r="1.15" fill="currentColor"/><path d="M5.5 8h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="2.2" cy="12" r="1.15" fill="currentColor"/><path d="M5.5 12h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>
    <button class="quick-note-tool" type="button" data-format="ol"><svg viewBox="0 0 18 16" aria-hidden="true"><path d="M8 4h8M8 8h8M8 12h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><text x="0" y="5.6" font-size="5.2" font-weight="700" fill="currentColor">1</text><text x="0" y="10" font-size="5.2" font-weight="700" fill="currentColor">2</text><text x="0" y="14.4" font-size="5.2" font-weight="700" fill="currentColor">3</text></svg></button>
    <button class="quick-note-tool" type="button" data-format="task"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M3.3 6.4l1.4 1.4 2.6-2.8" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.5 6.5h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M1.5 12.5h5M10.5 12.5h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".45"/></svg></button>
    <button class="quick-note-tool" type="button" data-format="quote"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 4H2.4v4.8h2.7v1.4c0 .6-.4 1-1 1H3V13h1.3c1.7 0 2.9-1.2 2.9-2.9V4zm7.4 0H9.8v4.8h2.7v1.4c0 .6-.4 1-1 1H10.4V13h1.3c1.7 0 2.9-1.2 2.9-2.9V4z" fill="currentColor"/></svg></button>
    <button class="quick-note-tool" type="button" data-format="codeblock"><span class="quick-note-tool-mono">{ }</span></button>
    <button class="quick-note-tool" type="button" data-format="divider"><span class="quick-note-tool-divider">—</span></button>
  </div>
  <div class="quick-note-draft" hidden></div>
  <textarea class="quick-note-input" spellcheck="false"></textarea>
  <div class="quick-note-status" hidden></div>
  <div class="quick-note-footer">
    <span class="quick-note-hint"></span>
    <div class="quick-note-actions">
      <button class="quick-note-shot-btn" type="button">
        <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 10.5h5l1.5-2.5h9l1.5 2.5h5v14H5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="17.5" r="4" fill="none" stroke="currentColor" stroke-width="2"/></svg>
      </button>
      <button class="quick-note-attach" type="button">
        <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="5" y="7" width="22" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="11.5" cy="13.5" r="2" fill="currentColor"/><path d="M8 22l6-6 4.5 4.5 3-2.5 4.5 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
      </button>
      <button class="quick-note-btn quick-note-btn--cancel" type="button"></button>
      <button class="quick-note-btn quick-note-btn--save" type="button"></button>
    </div>
  </div>
  <input class="quick-note-file" type="file" accept="image/*" multiple hidden>
  <div class="quick-note-resize quick-note-resize--n" data-resize="n"></div>
  <div class="quick-note-resize quick-note-resize--s" data-resize="s"></div>
  <div class="quick-note-resize quick-note-resize--e" data-resize="e"></div>
  <div class="quick-note-resize quick-note-resize--w" data-resize="w"></div>
  <div class="quick-note-resize quick-note-resize--nw" data-resize="nw"></div>
  <div class="quick-note-resize quick-note-resize--ne" data-resize="ne"></div>
  <div class="quick-note-resize quick-note-resize--sw" data-resize="sw"></div>
  <div class="quick-note-resize quick-note-resize--se" data-resize="se"></div>
</div>`;

        const panel = overlay.querySelector(".quick-note-panel") as HTMLDivElement;
        const header = overlay.querySelector(".quick-note-header") as HTMLDivElement;
        const textarea = overlay.querySelector(".quick-note-input") as HTMLTextAreaElement;
        const titleEl = overlay.querySelector(".quick-note-title") as HTMLSpanElement;
        const targetChip = overlay.querySelector(".quick-note-target") as HTMLButtonElement;
        const targetText = overlay.querySelector(".quick-note-target-text") as HTMLSpanElement;
        const closeBtn = overlay.querySelector(".quick-note-close") as HTMLButtonElement;
        const draftHint = overlay.querySelector(".quick-note-draft") as HTMLDivElement;
        const statusEl = overlay.querySelector(".quick-note-status") as HTMLDivElement;
        const hintEl = overlay.querySelector(".quick-note-hint") as HTMLSpanElement;
        const quoteEl = overlay.querySelector(".quick-note-quote") as HTMLDivElement;
        const quoteLabel = overlay.querySelector(".quick-note-quote-label") as HTMLDivElement;
        const quoteText = overlay.querySelector(".quick-note-quote-text") as HTMLDivElement;
        const quoteRemove = overlay.querySelector(".quick-note-quote-remove") as HTMLButtonElement;
        const cancelBtn = overlay.querySelector(".quick-note-btn--cancel") as HTMLButtonElement;
        const saveBtn = overlay.querySelector(".quick-note-btn--save") as HTMLButtonElement;
        const attachBtn = overlay.querySelector(".quick-note-attach") as HTMLButtonElement;
        const shotBtn = overlay.querySelector(".quick-note-shot-btn") as HTMLButtonElement;
        const fileInput = overlay.querySelector(".quick-note-file") as HTMLInputElement;

        titleEl.textContent = this.t("popupTitle");
        targetChip.title = this.t("targetTooltip");
        closeBtn.title = this.t("closeTitle");
        closeBtn.setAttribute("aria-label", this.t("closeTitle"));
        draftHint.textContent = this.t("draftRestored");
        textarea.placeholder = this.t("placeholder");
        textarea.setAttribute("aria-label", this.t("popupTitle"));
        hintEl.textContent = this.t("saveHint");
        cancelBtn.textContent = this.t("cancelButton");
        saveBtn.textContent = this.t("saveButton");
        attachBtn.title = this.t("insertImage");
        attachBtn.setAttribute("aria-label", this.t("insertImage"));
        shotBtn.title = this.t("screenshotButton");
        shotBtn.setAttribute("aria-label", this.t("screenshotButton"));
        quoteLabel.textContent = this.t("quoteLabel");
        quoteRemove.title = this.t("quoteRemove");
        quoteRemove.setAttribute("aria-label", this.t("quoteRemove"));

        const toolbarButtons = Array.from(overlay.querySelectorAll<HTMLButtonElement>(".quick-note-tool"));
        toolbarButtons.forEach((button) => {
            const format = button.dataset.format || "";
            const key = TOOLBAR_I18N[format];
            if (key) {
                button.title = this.t(key);
                button.setAttribute("aria-label", this.t(key));
            }
            button.addEventListener("mousedown", (event) => event.preventDefault());
            button.addEventListener("click", () => {
                if (!this.saving) {
                    this.applyFormat(format);
                }
            });
        });

        overlay.addEventListener("mousedown", (event) => {
            if (event.target === overlay && !this.saving) {
                this.closePopup();
            }
        });
        overlay.addEventListener("keydown", this.onOverlayKeydown);
        closeBtn.addEventListener("click", () => {
            if (!this.saving) {
                this.closePopup();
            }
        });
        cancelBtn.addEventListener("click", () => {
            if (!this.saving) {
                this.closePopup();
            }
        });
        targetChip.addEventListener("click", () => {
            if (this.saving) {
                return;
            }
            this.closePopup(false);
            this.openSetting();
        });
        saveBtn.addEventListener("click", () => {
            void this.saveNote();
        });
        textarea.addEventListener("input", () => {
            this.saveDraft(textarea.value);
            this.autoGrow();
            this.clearStatus();
            this.updateToolbarState();
        });
        ["keyup", "mouseup", "select", "focus"].forEach((eventName) => {
            textarea.addEventListener(eventName, () => this.updateToolbarState());
        });
        textarea.addEventListener("paste", (event) => {
            const files = this.imageFilesFromClipboard(event.clipboardData);
            if (files.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                void this.uploadImages(files);
            }
        });
        attachBtn.addEventListener("click", () => {
            if (!this.saving) {
                fileInput.click();
            }
        });
        shotBtn.addEventListener("click", () => {
            if (!this.saving) {
                void this.startScreenshot();
            }
        });
        quoteRemove.addEventListener("click", () => {
            this.quote = null;
            this.clearQuote();
            this.updateQuotePreview();
            this.textarea?.focus();
        });
        fileInput.addEventListener("change", () => {
            const files = fileInput.files ? Array.from(fileInput.files) : [];
            fileInput.value = "";
            if (files.length > 0) {
                void this.uploadImages(files);
            }
        });
        overlay.addEventListener("dragover", (event) => {
            if (!event.dataTransfer || !Array.from(event.dataTransfer.types).includes("Files")) {
                return;
            }
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            panel.classList.add("quick-note-panel--dropping");
        });
        overlay.addEventListener("dragleave", (event) => {
            if (event.target === overlay || !panel.contains(event.relatedTarget as Node | null)) {
                panel.classList.remove("quick-note-panel--dropping");
            }
        });
        overlay.addEventListener("drop", (event) => {
            event.preventDefault();
            panel.classList.remove("quick-note-panel--dropping");
            const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
            if (files.length > 0) {
                void this.uploadImages(files);
            }
        });
        header.addEventListener("pointerdown", this.onHeaderPointerDown);
        header.addEventListener("pointermove", this.onHeaderPointerMove);
        header.addEventListener("pointerup", this.onHeaderPointerUp);
        header.addEventListener("pointercancel", this.onHeaderPointerUp);
        header.addEventListener("dblclick", this.onHeaderDoubleClick);
        overlay.querySelectorAll<HTMLElement>(".quick-note-resize").forEach((handle) => {
            handle.addEventListener("pointerdown", (event) => this.startResize(event, handle));
        });
        window.addEventListener("resize", this.onWindowResize);

        this.overlay = overlay;
        this.panel = panel;
        this.header = header;
        this.textarea = textarea;
        this.targetText = targetText;
        this.draftHint = draftHint;
        this.statusEl = statusEl;
        this.quoteEl = quoteEl;
        this.quoteText = quoteText;
        this.cancelBtn = cancelBtn;
        this.saveBtn = saveBtn;

        document.body.appendChild(overlay);
        this.updateQuotePreview();
        this.updateToolbarState();
    }

    private closePopup(restoreFocus = true): void {
        this.closeShotSelector();
        this.stopResize();
        this.captureSelection = null;
        this.screenshotting = false;
        if (!this.overlay) {
            return;
        }
        this.overlay.removeEventListener("keydown", this.onOverlayKeydown);
        window.removeEventListener("resize", this.onWindowResize);
        this.overlay.remove();
        this.overlay = null;
        this.panel = null;
        this.header = null;
        this.textarea = null;
        this.drag = null;
        this.targetText = null;
        this.draftHint = null;
        this.statusEl = null;
        this.quoteEl = null;
        this.quoteText = null;
        this.saveBtn = null;
        this.cancelBtn = null;
        this.saving = false;
        if (restoreFocus && this.previousFocus && this.previousFocus.isConnected) {
            this.previousFocus.focus();
        }
        this.previousFocus = null;
    }

    private onOverlayKeydown = (event: KeyboardEvent): void => {
        if (!this.overlay) {
            return;
        }
        if (event.key === "Escape") {
            if (event.isComposing) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (!this.saving) {
                this.closePopup();
            }
            return;
        }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            if (event.isComposing) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            void this.saveNote();
            return;
        }
        const target = event.target as HTMLElement | null;
        if (target === this.textarea && !event.isComposing) {
            const mod = event.ctrlKey || event.metaKey;
            if (mod && !event.altKey && !event.shiftKey) {
                const key = event.key.toLowerCase();
                if (key === "b") {
                    event.preventDefault();
                    event.stopPropagation();
                    this.applyFormat("bold");
                    return;
                }
                if (key === "i") {
                    event.preventDefault();
                    event.stopPropagation();
                    this.applyFormat("italic");
                    return;
                }
            }
            if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
                if (this.handleListEnter(event)) {
                    return;
                }
            }
        }
        if (event.key === "Tab") {
            this.trapFocus(event);
            return;
        }
        event.stopPropagation();
    };

    private trapFocus(event: KeyboardEvent): void {
        if (!this.panel) {
            return;
        }
        const focusable = Array.from(this.panel.querySelectorAll<HTMLElement>("button, textarea, [tabindex]:not([tabindex='-1'])"))
            .filter((element) => !element.hasAttribute("disabled") && element.tabIndex !== -1);
        if (focusable.length === 0) {
            return;
        }
        const index = focusable.indexOf(document.activeElement as HTMLElement);
        let next = event.shiftKey ? index - 1 : index + 1;
        if (next < 0) {
            next = focusable.length - 1;
        }
        if (next >= focusable.length) {
            next = 0;
        }
        event.preventDefault();
        event.stopPropagation();
        focusable[next].focus();
    }

    private autoGrow(): void {
        const textarea = this.textarea;
        if (!textarea) {
            return;
        }
        if (this.panel?.classList.contains("quick-note-panel--sized")) {
            textarea.style.height = "";
            this.clampPanelSize();
            return;
        }
        textarea.style.height = "auto";
        const maxHeight = Math.max(200, Math.round(window.innerHeight * 0.5));
        const nextHeight = Math.min(Math.max(textarea.scrollHeight, 200), maxHeight);
        textarea.style.height = `${nextHeight}px`;
        this.clampPanelPosition();
    }

    // ---------------------------------------------------------------- dragging

    private onHeaderPointerDown = (event: PointerEvent): void => {
        const panel = this.panel;
        const header = this.header;
        if (!panel || !header) {
            return;
        }
        if (event.pointerType === "mouse" && event.button !== 0) {
            return;
        }
        if ((event.target as HTMLElement | null)?.closest("button")) {
            return;
        }
        const rect = panel.getBoundingClientRect();
        this.drag = {
            pointerId: event.pointerId,
            offsetX: event.clientX - rect.left,
            offsetY: event.clientY - rect.top,
        };
        this.applyPanelPosition(rect.left, rect.top);
        panel.classList.add("quick-note-panel--dragging");
        header.setPointerCapture(event.pointerId);
        event.preventDefault();
    };

    private onHeaderPointerMove = (event: PointerEvent): void => {
        const panel = this.panel;
        const drag = this.drag;
        if (!panel || !drag || event.pointerId !== drag.pointerId) {
            return;
        }
        const rect = panel.getBoundingClientRect();
        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);
        const x = clamp(event.clientX - drag.offsetX, 0, maxX);
        const y = clamp(event.clientY - drag.offsetY, 0, maxY);
        this.applyPanelPosition(x, y);
    };

    private onHeaderPointerUp = (event: PointerEvent): void => {
        const panel = this.panel;
        const header = this.header;
        if (!this.drag || event.pointerId !== this.drag.pointerId) {
            return;
        }
        this.drag = null;
        panel?.classList.remove("quick-note-panel--dragging");
        if (header?.hasPointerCapture(event.pointerId)) {
            header.releasePointerCapture(event.pointerId);
        }
        if (panel) {
            const rect = panel.getBoundingClientRect();
            this.savePosition(rect.left, rect.top);
        }
    };

    private onHeaderDoubleClick = (event: MouseEvent): void => {
        if ((event.target as HTMLElement | null)?.closest("button")) {
            return;
        }
        this.resetPanelPosition();
    };

    private onWindowResize = (): void => {
        this.clampPanelSize();
        this.clampPanelPosition();
    };

    private applyPanelPosition(x: number, y: number): void {
        const panel = this.panel;
        if (!panel) {
            return;
        }
        panel.style.position = "fixed";
        panel.style.left = `${Math.round(x)}px`;
        panel.style.top = `${Math.round(y)}px`;
        panel.style.margin = "0";
    }

    private applyPanelSize(width: number, height: number): void {
        const panel = this.panel;
        if (!panel) {
            return;
        }
        const maxWidth = Math.max(240, window.innerWidth - 16);
        const maxHeight = Math.max(220, window.innerHeight - 16);
        const minWidth = Math.min(MIN_PANEL_WIDTH, maxWidth);
        const minHeight = Math.min(MIN_PANEL_HEIGHT, maxHeight);
        const nextWidth = clamp(width, minWidth, maxWidth);
        const nextHeight = clamp(height, minHeight, maxHeight);
        panel.classList.add("quick-note-panel--sized");
        panel.style.width = `${Math.round(nextWidth)}px`;
        panel.style.height = `${Math.round(nextHeight)}px`;
        if (this.textarea) {
            this.textarea.style.height = "";
        }
    }

    private restorePanelSize(): void {
        const panel = this.panel;
        if (!panel) {
            return;
        }
        const size = this.loadSize();
        if (!size) {
            return;
        }
        this.applyPanelSize(size.width, size.height);
    }

    private clampPanelSize(): void {
        const panel = this.panel;
        if (!panel || !panel.classList.contains("quick-note-panel--sized")) {
            return;
        }
        const rect = panel.getBoundingClientRect();
        const maxWidth = Math.max(240, window.innerWidth - 16);
        const maxHeight = Math.max(220, window.innerHeight - 16);
        const width = Math.min(rect.width, maxWidth);
        const height = Math.min(rect.height, maxHeight);
        if (Math.round(width) !== Math.round(rect.width) || Math.round(height) !== Math.round(rect.height)) {
            panel.style.width = `${Math.round(width)}px`;
            panel.style.height = `${Math.round(height)}px`;
        }
    }

    private restorePanelPosition(): void {
        const panel = this.panel;
        if (!panel) {
            return;
        }
        const pos = this.loadPosition();
        if (!pos) {
            return;
        }
        const rect = panel.getBoundingClientRect();
        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);
        this.applyPanelPosition(clamp(pos.x, 0, maxX), clamp(pos.y, 0, maxY));
    }

    private clampPanelPosition(): void {
        const panel = this.panel;
        if (!panel || panel.style.position !== "fixed") {
            return;
        }
        const rect = panel.getBoundingClientRect();
        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);
        const x = clamp(rect.left, 0, maxX);
        const y = clamp(rect.top, 0, maxY);
        if (Math.round(x) !== Math.round(rect.left) || Math.round(y) !== Math.round(rect.top)) {
            this.applyPanelPosition(x, y);
        }
    }

    private resetPanelPosition(): void {
        const panel = this.panel;
        if (!panel) {
            return;
        }
        panel.style.position = "";
        panel.style.left = "";
        panel.style.top = "";
        panel.style.margin = "";
        panel.classList.remove("quick-note-panel--sized");
        panel.style.width = "";
        panel.style.height = "";
        this.clearPosition();
        this.clearSize();
        this.autoGrow();
    }

    // ---------------------------------------------------------------- resizing

    private startResize(event: PointerEvent, handle: HTMLElement): void {
        if (event.pointerType === "mouse" && event.button !== 0) {
            return;
        }
        const panel = this.panel;
        const kind = handle.dataset.resize as ResizeKind | undefined;
        if (!panel || !kind) {
            return;
        }
        const rect = panel.getBoundingClientRect();
        this.applyPanelPosition(rect.left, rect.top);
        this.applyPanelSize(rect.width, rect.height);
        this.resize = {
            pointerId: event.pointerId,
            kind,
            startX: event.clientX,
            startY: event.clientY,
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            handle,
        };
        panel.classList.add("quick-note-panel--resizing");
        try {
            handle.setPointerCapture(event.pointerId);
        } catch {
            // ignore
        }
        window.addEventListener("pointermove", this.onResizePointerMove);
        window.addEventListener("pointerup", this.onResizePointerUp);
        window.addEventListener("pointercancel", this.onResizePointerUp);
        event.preventDefault();
        event.stopPropagation();
    }

    private onResizePointerMove = (event: PointerEvent): void => {
        const state = this.resize;
        const panel = this.panel;
        if (!state || !panel || event.pointerId !== state.pointerId) {
            return;
        }
        const dx = event.clientX - state.startX;
        const dy = event.clientY - state.startY;
        const margin = 8;
        const maxW = Math.max(240, window.innerWidth - 16);
        const maxH = Math.max(220, window.innerHeight - 16);
        const baseMinW = Math.min(MIN_PANEL_WIDTH, maxW, Math.max(220, state.width));
        const baseMinH = Math.min(MIN_PANEL_HEIGHT, maxH, Math.max(200, state.height));
        let left = state.left;
        let top = state.top;
        let width = state.width;
        let height = state.height;

        if (state.kind.includes("e")) {
            const upper = Math.max(200, Math.min(maxW, window.innerWidth - state.left - margin));
            width = clamp(state.width + dx, Math.min(baseMinW, upper), upper);
        } else if (state.kind.includes("w")) {
            const right = state.left + state.width;
            const upper = Math.max(200, Math.min(maxW, right - margin));
            width = clamp(state.width - dx, Math.min(baseMinW, upper), upper);
            left = right - width;
        }

        if (state.kind.includes("s")) {
            const upper = Math.max(200, Math.min(maxH, window.innerHeight - state.top - margin));
            height = clamp(state.height + dy, Math.min(baseMinH, upper), upper);
        } else if (state.kind.includes("n")) {
            const bottom = state.top + state.height;
            const upper = Math.max(200, Math.min(maxH, bottom - margin));
            height = clamp(state.height - dy, Math.min(baseMinH, upper), upper);
            top = bottom - height;
        }

        panel.style.left = `${Math.round(left)}px`;
        panel.style.top = `${Math.round(top)}px`;
        panel.style.width = `${Math.round(width)}px`;
        panel.style.height = `${Math.round(height)}px`;
    };

    private onResizePointerUp = (event: PointerEvent): void => {
        const state = this.resize;
        if (!state || event.pointerId !== state.pointerId) {
            return;
        }
        this.stopResize();
        const panel = this.panel;
        if (panel) {
            const rect = panel.getBoundingClientRect();
            this.saveSize(rect.width, rect.height);
            this.savePosition(rect.left, rect.top);
        }
    };

    private stopResize(): void {
        const state = this.resize;
        if (!state) {
            return;
        }
        this.resize = null;
        this.panel?.classList.remove("quick-note-panel--resizing");
        window.removeEventListener("pointermove", this.onResizePointerMove);
        window.removeEventListener("pointerup", this.onResizePointerUp);
        window.removeEventListener("pointercancel", this.onResizePointerUp);
        try {
            if (state.handle.hasPointerCapture(state.pointerId)) {
                state.handle.releasePointerCapture(state.pointerId);
            }
        } catch {
            // ignore
        }
    }

    private updateTargetLabel(): void {
        if (this.targetText) {
            this.targetText.textContent = this.config.docTitle || this.t("defaultDocTitle");
        }
    }

    private async refreshTargetLabel(): Promise<void> {
        if (!this.config.docId) {
            this.updateTargetLabel();
            return;
        }
        try {
            const res = await api<string>("/api/filetree/getHPathByID", {id: this.config.docId});
            if (res.code === 0 && typeof res.data === "string" && res.data) {
                const segments = res.data.split("/").filter(Boolean);
                const title = segments[segments.length - 1] || this.config.docTitle;
                if (title && title !== this.config.docTitle) {
                    this.config.docTitle = title;
                    this.saveConfig();
                }
            }
        } catch {
            // keep the cached title
        }
        this.updateTargetLabel();
    }

    private showStatus(text: string, isError = true): void {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = text;
        this.statusEl.classList.toggle("quick-note-status--info", !isError);
        this.statusEl.hidden = false;
    }

    private clearStatus(): void {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = "";
        this.statusEl.hidden = true;
    }

    private setSaving(saving: boolean): void {
        if (this.saveBtn) {
            this.saveBtn.disabled = saving;
            this.saveBtn.textContent = saving ? this.t("savingButton") : this.t("saveButton");
        }
        if (this.cancelBtn) {
            this.cancelBtn.disabled = saving;
        }
        const attachBtn = this.panel?.querySelector<HTMLButtonElement>(".quick-note-attach");
        if (attachBtn) {
            attachBtn.disabled = saving;
        }
        const shotBtn = this.panel?.querySelector<HTMLButtonElement>(".quick-note-shot-btn");
        if (shotBtn) {
            shotBtn.disabled = saving;
        }
        this.panel?.querySelectorAll<HTMLButtonElement>(".quick-note-tool").forEach((button) => {
            button.disabled = saving;
        });
        if (this.overlay) {
            this.overlay.setAttribute("aria-busy", saving ? "true" : "false");
        }
    }

    // ---------------------------------------------------------------- formatting

    private afterFormat(textarea: HTMLTextAreaElement): void {
        this.saveDraft(textarea.value);
        this.autoGrow();
        this.updateToolbarState();
    }

    private applyFormat(format: string): void {
        switch (format) {
            case "bold":
                this.wrapInline("**", this.t("fmtPlaceholderBold"));
                break;
            case "italic":
                this.wrapInline("*", this.t("fmtPlaceholderItalic"));
                break;
            case "strike":
                this.wrapInline("~~", this.t("fmtPlaceholderStrike"));
                break;
            case "mark":
                this.wrapInline("==", this.t("fmtPlaceholderMark"));
                break;
            case "code":
                this.wrapInline("`", this.t("fmtPlaceholderCode"));
                break;
            case "ul":
            case "ol":
            case "task":
            case "quote":
            case "h1":
            case "h2":
            case "h3":
                this.applyLineFormat(format);
                break;
            case "codeblock":
                this.applyCodeBlock();
                break;
            case "divider":
                this.insertDivider();
                break;
        }
    }

    private wrapInline(marker: string, placeholder: string): void {
        const textarea = this.textarea;
        if (!textarea) {
            return;
        }
        const value = textarea.value;
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        const length = marker.length;
        const beforeMarker = value.slice(Math.max(0, start - length), start);
        const afterMarker = value.slice(end, end + length);
        let next: string;
        let selStart: number;
        let selEnd: number;
        if (beforeMarker === marker && afterMarker === marker) {
            next = value.slice(0, start - length) + value.slice(start, end) + value.slice(end + length);
            selStart = start - length;
            selEnd = end - length;
        } else if (start === end) {
            next = value.slice(0, start) + marker + placeholder + marker + value.slice(end);
            selStart = start + length;
            selEnd = selStart + placeholder.length;
        } else {
            next = value.slice(0, start) + marker + value.slice(start, end) + marker + value.slice(end);
            selStart = start + length;
            selEnd = end + length;
        }
        textarea.value = next;
        textarea.focus();
        textarea.setSelectionRange(selStart, selEnd);
        this.afterFormat(textarea);
    }

    private applyLineFormat(kind: LineFormat): void {
        const textarea = this.textarea;
        if (!textarea) {
            return;
        }
        const value = textarea.value;
        const selStart = textarea.selectionStart ?? 0;
        const selEnd = textarea.selectionEnd ?? selStart;
        const lineStart = value.lastIndexOf("\n", selStart - 1) + 1;
        let lineEnd = value.indexOf("\n", selEnd);
        if (lineEnd === -1) {
            lineEnd = value.length;
        }
        if (selEnd > selStart && value[selEnd - 1] === "\n") {
            lineEnd = selEnd - 1;
        }
        const block = value.slice(lineStart, lineEnd);
        const lines = block.split("\n");
        const stripPatterns = [
            /^(\s*)#{1,6}\s+/,
            /^(\s*)[-*+] \[[ xX]\] /,
            /^(\s*)[-*+] /,
            /^(\s*)\d+[.)] /,
            /^(\s*)> ?/,
        ];
        const matchesTarget = (line: string): boolean => {
            switch (kind) {
                case "h1":
                    return /^\s*# /.test(line);
                case "h2":
                    return /^\s*## /.test(line);
                case "h3":
                    return /^\s*### /.test(line);
                case "task":
                    return /^\s*[-*+] \[[ xX]\] /.test(line);
                case "ul":
                    return /^\s*[-*+] (?!\[[ xX]\])/.test(line);
                case "ol":
                    return /^\s*\d+[.)] /.test(line);
                case "quote":
                    return /^\s*>/.test(line);
            }
        };
        const nonEmpty = lines.filter((line) => line.trim() !== "");
        const allTarget = nonEmpty.length > 0 && nonEmpty.every((line) => matchesTarget(line));
        let counter = 1;
        const newLines = lines.map((line) => {
            if (line.trim() === "" && lines.length > 1) {
                return line;
            }
            const indentMatch = line.match(/^(\s*)/);
            const indent = indentMatch ? indentMatch[1] : "";
            let content = line;
            for (const pattern of stripPatterns) {
                content = content.replace(pattern, "$1");
            }
            content = content.replace(/^\s*/, "");
            if (allTarget) {
                return `${indent}${content}`;
            }
            switch (kind) {
                case "ul":
                    return `${indent}- ${content}`;
                case "ol":
                    return `${indent}${counter++}. ${content}`;
                case "task":
                    return `${indent}- [ ] ${content}`;
                case "quote":
                    return `${indent}> ${content}`;
                case "h1":
                    return `${indent}# ${content}`;
                case "h2":
                    return `${indent}## ${content}`;
                case "h3":
                    return `${indent}### ${content}`;
            }
        });
        const nextBlock = newLines.join("\n");
        textarea.value = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);
        textarea.focus();
        const newEnd = lineStart + nextBlock.length;
        if (lines.length === 1) {
            textarea.setSelectionRange(newEnd, newEnd);
        } else {
            textarea.setSelectionRange(lineStart, newEnd);
        }
        this.afterFormat(textarea);
    }

    private applyCodeBlock(): void {
        const textarea = this.textarea;
        if (!textarea) {
            return;
        }
        const value = textarea.value;
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        const selected = value.slice(start, end);
        const before = value.slice(0, start);
        const after = value.slice(end);
        const lead = before && !before.endsWith("\n") ? "\n" : "";
        let insert: string;
        let caret: number;
        if (selected) {
            const trail = after && !after.startsWith("\n") ? "\n" : "";
            insert = `${lead}\`\`\`\n${selected}\n\`\`\`${trail}`;
            caret = before.length + insert.length;
        } else {
            insert = `${lead}\`\`\`\n\n\`\`\``;
            caret = before.length + lead.length + 4;
        }
        textarea.value = before + insert + after;
        textarea.focus();
        textarea.setSelectionRange(caret, caret);
        this.afterFormat(textarea);
    }

    private insertDivider(): void {
        const textarea = this.textarea;
        if (!textarea) {
            return;
        }
        const value = textarea.value;
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        const before = value.slice(0, start);
        const after = value.slice(end);
        const lead = before && !before.endsWith("\n") ? "\n" : "";
        const insert = `${lead}---\n`;
        textarea.value = before + insert + after;
        const caret = before.length + insert.length;
        textarea.focus();
        textarea.setSelectionRange(caret, caret);
        this.afterFormat(textarea);
    }

    private updateToolbarState(): void {
        const panel = this.panel;
        const textarea = this.textarea;
        if (!panel || !textarea) {
            return;
        }
        const value = textarea.value;
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        const lineStart = value.lastIndexOf("\n", start - 1) + 1;
        let lineEnd = value.indexOf("\n", start);
        if (lineEnd === -1) {
            lineEnd = value.length;
        }
        const line = value.slice(lineStart, lineEnd);
        const selected = value.slice(start, end);
        const count = (text: string, token: string): number => text.split(token).length - 1;
        const inlineActive = (marker: string): boolean => {
            if (selected) {
                if (selected.length > marker.length * 2
                    && selected.startsWith(marker) && selected.endsWith(marker)) {
                    return true;
                }
            }
            const before = value.slice(Math.max(0, start - marker.length), start);
            const after = value.slice(end, end + marker.length);
            if (before === marker && after === marker) {
                return true;
            }
            const beforeLine = value.slice(lineStart, start);
            const afterLine = value.slice(start, lineEnd);
            return count(beforeLine, marker) % 2 === 1 && count(afterLine, marker) % 2 === 1;
        };
        const italicActive = (): boolean => {
            const strip = (text: string): string => text.replace(/\*\*/g, "");
            if (selected) {
                return selected.length > 2 && selected.startsWith("*") && selected.endsWith("*")
                    && !selected.startsWith("**");
            }
            const beforeLine = strip(value.slice(lineStart, start));
            const afterLine = strip(value.slice(start, lineEnd));
            return count(beforeLine, "*") % 2 === 1 && count(afterLine, "*") % 2 === 1;
        };
        const states: Record<string, boolean> = {
            bold: inlineActive("**"),
            italic: italicActive(),
            strike: inlineActive("~~"),
            mark: inlineActive("=="),
            code: inlineActive("`"),
            h1: /^\s*# /.test(line),
            h2: /^\s*## /.test(line),
            h3: /^\s*### /.test(line),
            ul: /^\s*[-*+] (?!\[[ xX]\])/.test(line),
            ol: /^\s*\d+[.)] /.test(line),
            task: /^\s*[-*+] \[[ xX]\] /.test(line),
            quote: /^\s*>/.test(line),
        };
        panel.querySelectorAll<HTMLButtonElement>(".quick-note-tool").forEach((button) => {
            button.classList.toggle("is-active", Boolean(states[button.dataset.format || ""]));
        });
    }

    private handleListEnter(event: KeyboardEvent): boolean {
        const textarea = this.textarea;
        if (!textarea) {
            return false;
        }
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        if (start !== end) {
            return false;
        }
        const value = textarea.value;
        const lineStart = value.lastIndexOf("\n", start - 1) + 1;
        const lineBeforeCaret = value.slice(lineStart, start);
        const afterCaret = value.slice(start);
        const lineEndOffset = afterCaret.indexOf("\n");
        const restOfLine = lineEndOffset === -1 ? afterCaret : afterCaret.slice(0, lineEndOffset);
        if (restOfLine.trim() !== "") {
            return false;
        }
        const taskMatch = lineBeforeCaret.match(/^(\s*)([-*+]) \[[ xX]\] (.*)$/);
        if (taskMatch) {
            if (taskMatch[3].trim() === "") {
                return this.exitListLine(textarea, lineStart, start, event);
            }
            event.preventDefault();
            event.stopPropagation();
            textarea.setRangeText(`\n${taskMatch[1]}${taskMatch[2]} [ ] `, start, start, "end");
            this.afterFormat(textarea);
            return true;
        }
        const bulletMatch = lineBeforeCaret.match(/^(\s*)([-*+]) (.*)$/);
        if (bulletMatch) {
            if (bulletMatch[3].trim() === "") {
                return this.exitListLine(textarea, lineStart, start, event);
            }
            event.preventDefault();
            event.stopPropagation();
            textarea.setRangeText(`\n${bulletMatch[1]}${bulletMatch[2]} `, start, start, "end");
            this.afterFormat(textarea);
            return true;
        }
        const orderedMatch = lineBeforeCaret.match(/^(\s*)(\d+)([.)]) (.*)$/);
        if (orderedMatch) {
            if (orderedMatch[4].trim() === "") {
                return this.exitListLine(textarea, lineStart, start, event);
            }
            const nextNumber = Number(orderedMatch[2]) + 1;
            event.preventDefault();
            event.stopPropagation();
            textarea.setRangeText(`\n${orderedMatch[1]}${nextNumber}${orderedMatch[3]} `, start, start, "end");
            this.afterFormat(textarea);
            return true;
        }
        const quoteMatch = lineBeforeCaret.match(/^(\s*)> ?(.*)$/);
        if (quoteMatch) {
            if (quoteMatch[2].trim() === "") {
                return this.exitListLine(textarea, lineStart, start, event);
            }
            event.preventDefault();
            event.stopPropagation();
            textarea.setRangeText(`\n${quoteMatch[1]}> `, start, start, "end");
            this.afterFormat(textarea);
            return true;
        }
        return false;
    }

    private exitListLine(textarea: HTMLTextAreaElement, lineStart: number, caret: number, event: KeyboardEvent): boolean {
        event.preventDefault();
        event.stopPropagation();
        const value = textarea.value;
        textarea.value = value.slice(0, lineStart) + value.slice(caret);
        textarea.focus();
        textarea.setSelectionRange(lineStart, lineStart);
        this.afterFormat(textarea);
        return true;
    }

    // ---------------------------------------------------------------- screenshot

    private getElectron(): ElectronLike | null {
        try {
            const req = (window as unknown as {require?: (name: string) => unknown}).require;
            if (typeof req !== "function") {
                return null;
            }
            const direct = req("electron") as ElectronLike | undefined;
            if (direct?.desktopCapturer) {
                return direct;
            }
            const remote = req("@electron/remote") as ElectronLike | undefined;
            if (remote?.desktopCapturer) {
                return remote;
            }
            return direct || remote || null;
        } catch (error) {
            console.warn(`[${this.name}] failed to load electron module`, error);
            return null;
        }
    }

    private async startScreenshot(): Promise<void> {
        if (this.screenshotting || this.shot) {
            return;
        }
        const electron = this.getElectron();
        if (!electron?.desktopCapturer) {
            const message = this.t("screenshotUnsupported");
            this.showStatus(message);
            showMessage(message, 4000, "error");
            return;
        }
        this.screenshotting = true;
        this.captureSelection = this.textarea
            ? {start: this.textarea.selectionStart ?? 0, end: this.textarea.selectionEnd ?? 0}
            : null;
        if (this.overlay) {
            this.overlay.style.visibility = "hidden";
        }
        try {
            await new Promise((resolve) => window.setTimeout(resolve, 220));
            if (!this.overlay) {
                this.screenshotting = false;
                return;
            }
            const dataUrl = await this.captureScreen(electron);
            this.screenshotting = false;
            this.openShotSelector(dataUrl);
        } catch (error) {
            this.screenshotting = false;
            this.restorePopupAfterShot();
            const message = error instanceof Error ? error.message : String(error);
            this.showStatus(this.t("screenshotFailed", {msg: message}));
            showMessage(this.t("screenshotFailed", {msg: message}), 5000, "error");
        }
    }

    private async captureScreen(electron: ElectronLike): Promise<string> {
        const desktopCapturer = electron.desktopCapturer;
        if (!desktopCapturer) {
            throw new Error(this.t("screenshotUnsupported"));
        }
        let display: ElectronDisplay | null = null;
        try {
            const screen = electron.screen;
            const point = {
                x: Math.round(window.screenX + window.innerWidth / 2),
                y: Math.round(window.screenY + window.innerHeight / 2),
            };
            if (screen?.getDisplayNearestPoint) {
                display = screen.getDisplayNearestPoint(point);
            } else if (screen?.getPrimaryDisplay) {
                display = screen.getPrimaryDisplay();
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to resolve display`, error);
        }
        const scale = display?.scaleFactor || window.devicePixelRatio || 1;
        const width = Math.round((display?.size?.width || window.screen.width) * scale);
        const height = Math.round((display?.size?.height || window.screen.height) * scale);
        const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: {width, height},
        });
        if (!sources || sources.length === 0) {
            throw new Error(this.t("errNoScreenSource"));
        }
        let source = sources[0];
        if (display && display.id !== undefined) {
            const matched = sources.find((item) => String(item.display_id) === String(display?.id));
            if (matched) {
                source = matched;
            }
        }
        return await this.sourceToDataURL(source);
    }

    private async sourceToDataURL(source: ElectronDesktopSource): Promise<string> {
        const thumb = source?.thumbnail;
        if (!thumb) {
            throw new Error(this.t("errNoScreenSource"));
        }
        if (typeof thumb.toDataURL === "function") {
            const url = thumb.toDataURL();
            if (typeof url === "string" && url.startsWith("data:image")) {
                return url;
            }
        }
        if (typeof thumb.toPNG === "function") {
            const png = thumb.toPNG();
            const bytes: Uint8Array = png instanceof Uint8Array ? png : new Uint8Array(png as unknown as ArrayBuffer);
            const blob = new Blob([bytes as unknown as BlobPart], {type: "image/png"});
            return await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(new Error(this.t("errNoScreenSource")));
                reader.readAsDataURL(blob);
            });
        }
        throw new Error(this.t("errNoScreenSource"));
    }

    private openShotSelector(dataUrl: string): void {
        const overlay = document.createElement("div");
        overlay.className = "quick-note-shot";
        overlay.tabIndex = -1;
        overlay.innerHTML = `
<img class="quick-note-shot-image" alt="" draggable="false">
<div class="quick-note-shot-tip"></div>
<div class="quick-note-shot-selection" hidden></div>
<div class="quick-note-shot-size" hidden></div>`;
        const image = overlay.querySelector(".quick-note-shot-image") as HTMLImageElement;
        const tip = overlay.querySelector(".quick-note-shot-tip") as HTMLDivElement;
        const selection = overlay.querySelector(".quick-note-shot-selection") as HTMLDivElement;
        const sizeLabel = overlay.querySelector(".quick-note-shot-size") as HTMLDivElement;
        tip.textContent = this.t("screenshotTip");

        const state: ShotState = {
            overlay,
            imageDataUrl: dataUrl,
            tip,
            selection,
            sizeLabel,
            imageRect: null,
            startX: 0,
            startY: 0,
            dragging: false,
            pointerId: null,
            handlers: null as unknown as ShotHandlers,
        };
        this.shot = state;

        const clampToImage = (x: number, y: number): {x: number; y: number} => {
            const r = state.imageRect;
            if (!r) {
                return {x: clamp(x, 0, window.innerWidth), y: clamp(y, 0, window.innerHeight)};
            }
            return {
                x: clamp(x, r.left, r.left + r.width),
                y: clamp(y, r.top, r.top + r.height),
            };
        };

        const onKeydown = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                this.cancelScreenshot();
            }
        };
        const onPointerDown = (event: PointerEvent): void => {            if (event.button !== 0 || !state.imageRect) {
                return;
            }
            const point = clampToImage(event.clientX, event.clientY);
            state.startX = point.x;
            state.startY = point.y;
            state.dragging = true;
            state.pointerId = event.pointerId;
            tip.hidden = true;
            selection.hidden = true;
            sizeLabel.hidden = true;
            try {
                overlay.setPointerCapture(event.pointerId);
            } catch {
                // ignore
            }
            event.preventDefault();
        };
        const onPointerMove = (event: PointerEvent): void => {
            if (!state.dragging || event.pointerId !== state.pointerId || !state.imageRect) {
                return;
            }
            const point = clampToImage(event.clientX, event.clientY);
            const left = Math.min(state.startX, point.x);
            const top = Math.min(state.startY, point.y);
            const width = Math.abs(point.x - state.startX);
            const height = Math.abs(point.y - state.startY);
            selection.hidden = false;
            selection.style.left = `${left}px`;
            selection.style.top = `${top}px`;
            selection.style.width = `${width}px`;
            selection.style.height = `${height}px`;
            if (width >= 4 && height >= 4) {
                const r = state.imageRect;
                const pxWidth = Math.max(1, Math.round(width / r.width * r.naturalWidth));
                const pxHeight = Math.max(1, Math.round(height / r.height * r.naturalHeight));
                sizeLabel.textContent = `${pxWidth} × ${pxHeight}`;
                sizeLabel.hidden = false;
                const labelTop = top > 30 ? top - 26 : Math.min(window.innerHeight - 26, top + 6);
                const labelLeft = Math.min(Math.max(4, left), Math.max(4, window.innerWidth - 110));
                sizeLabel.style.left = `${labelLeft}px`;
                sizeLabel.style.top = `${labelTop}px`;
            } else {
                sizeLabel.hidden = true;
            }
        };
        const onPointerUp = (event: PointerEvent): void => {
            if (!state.dragging || event.pointerId !== state.pointerId) {
                return;
            }
            state.dragging = false;
            try {
                overlay.releasePointerCapture(event.pointerId);
            } catch {
                // ignore
            }
            const rect = selection.getBoundingClientRect();
            const r = state.imageRect;
            if (!r || selection.hidden || rect.width < 6 || rect.height < 6) {
                selection.hidden = true;
                sizeLabel.hidden = true;
                tip.hidden = false;
                return;
            }
            void this.completeScreenshot(rect, r, state.imageDataUrl);
        };
        const onContextMenu = (event: MouseEvent): void => {
            event.preventDefault();
            this.cancelScreenshot();
        };

        state.handlers = {onKeydown, onPointerDown, onPointerMove, onPointerUp, onContextMenu};
        window.addEventListener("keydown", onKeydown, true);
        overlay.addEventListener("pointerdown", onPointerDown);
        overlay.addEventListener("pointermove", onPointerMove);
        overlay.addEventListener("pointerup", onPointerUp);
        overlay.addEventListener("pointercancel", onPointerUp);
        overlay.addEventListener("contextmenu", onContextMenu);

        image.onload = () => {
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const nw = image.naturalWidth || vw;
            const nh = image.naturalHeight || vh;
            const scale = Math.min(vw / nw, vh / nh);
            const dw = nw * scale;
            const dh = nh * scale;
            const left = (vw - dw) / 2;
            const top = (vh - dh) / 2;
            image.style.left = `${left}px`;
            image.style.top = `${top}px`;
            image.style.width = `${dw}px`;
            image.style.height = `${dh}px`;
            state.imageRect = {left, top, width: dw, height: dh, naturalWidth: nw, naturalHeight: nh};
        };
        image.src = dataUrl;
        document.body.appendChild(overlay);
        overlay.focus();
    }

    private async completeScreenshot(rect: DOMRect, imageRect: ShotImageRect, dataUrl: string): Promise<void> {
        try {
            const sx = (rect.left - imageRect.left) / imageRect.width * imageRect.naturalWidth;
            const sy = (rect.top - imageRect.top) / imageRect.height * imageRect.naturalHeight;
            const sw = rect.width / imageRect.width * imageRect.naturalWidth;
            const sh = rect.height / imageRect.height * imageRect.naturalHeight;
            const file = await this.cropToFile(dataUrl, sx, sy, sw, sh);
            this.closeShotSelector();
            this.restorePopupAfterShot();
            await this.uploadImages([file]);
        } catch (error) {
            this.closeShotSelector();
            this.restorePopupAfterShot();
            const message = error instanceof Error ? error.message : String(error);
            this.showStatus(this.t("screenshotFailed", {msg: message}));
            showMessage(this.t("screenshotFailed", {msg: message}), 5000, "error");
        }
    }

    private async cropToFile(dataUrl: string, sx: number, sy: number, sw: number, sh: number): Promise<File> {
        const image = new Image();
        image.src = dataUrl;
        if (typeof image.decode === "function") {
            await image.decode();
        } else {
            await new Promise<void>((resolve, reject) => {
                image.onload = () => resolve();
                image.onerror = () => reject(new Error(this.t("errCropScreenshot")));
            });
        }
        const canvas = document.createElement("canvas");
        const cw = Math.max(1, Math.round(sw));
        const ch = Math.max(1, Math.round(sh));
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            throw new Error(this.t("errCropScreenshot"));
        }
        ctx.drawImage(image, sx, sy, sw, sh, 0, 0, cw, ch);
        const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((result) => {
                if (result) {
                    resolve(result);
                } else {
                    reject(new Error(this.t("errCropScreenshot")));
                }
            }, "image/png");
        });
        const name = `screenshot-${formatFileStamp(new Date())}.png`;
        return new File([blob], name, {type: "image/png"});
    }

    private cancelScreenshot(): void {
        this.closeShotSelector();
        this.restorePopupAfterShot();
    }

    private closeShotSelector(): void {
        const shot = this.shot;
        if (!shot) {
            return;
        }
        this.shot = null;
        const handlers = shot.handlers;
        window.removeEventListener("keydown", handlers.onKeydown, true);
        shot.overlay.removeEventListener("pointerdown", handlers.onPointerDown);
        shot.overlay.removeEventListener("pointermove", handlers.onPointerMove);
        shot.overlay.removeEventListener("pointerup", handlers.onPointerUp);
        shot.overlay.removeEventListener("pointercancel", handlers.onPointerUp);
        shot.overlay.removeEventListener("contextmenu", handlers.onContextMenu);
        shot.overlay.remove();
    }

    private restorePopupAfterShot(): void {
        if (this.overlay) {
            this.overlay.style.visibility = "";
        }
        if (this.textarea) {
            const selection = this.captureSelection;
            this.textarea.focus();
            if (selection) {
                const length = this.textarea.value.length;
                const start = Math.min(selection.start, length);
                const end = Math.min(selection.end, length);
                this.textarea.setSelectionRange(start, end);
            }
        }
        this.captureSelection = null;
    }

    // ---------------------------------------------------------------- images

    private imageFilesFromClipboard(data: DataTransfer | null): File[] {
        const files: File[] = [];
        if (!data) {
            return files;
        }
        if (data.items) {
            Array.from(data.items).forEach((item) => {
                if (item.kind === "file" && item.type.startsWith("image/")) {
                    const file = item.getAsFile();
                    if (file) {
                        files.push(file);
                    }
                }
            });
        }
        if (files.length === 0 && data.files) {
            Array.from(data.files).forEach((file) => {
                if (file.type.startsWith("image/")) {
                    files.push(file);
                }
            });
        }
        return files;
    }

    private isImageFile(file: File): boolean {
        return file.type.startsWith("image/")
            || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name);
    }

    private normalizeImageFile(file: File): File {
        const hasExtension = /\.[^.]+$/.test(file.name || "");
        if (hasExtension) {
            return file;
        }
        const extension = ({
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "image/gif": ".gif",
            "image/webp": ".webp",
            "image/bmp": ".bmp",
            "image/svg+xml": ".svg",
        } as Record<string, string>)[file.type] || ".png";
        return new File([file], `image${extension}`, {type: file.type || "image/png"});
    }

    private async uploadImages(files: File[]): Promise<void> {
        const images = files.filter((file) => this.isImageFile(file));
        if (images.length === 0) {
            this.showStatus(this.t("onlyImages"));
            return;
        }
        this.showStatus(this.t("uploadingImage"), false);
        try {
            const form = new FormData();
            form.append("assetsDirPath", "/assets/");
            images.forEach((file) => {
                form.append("file[]", this.normalizeImageFile(file));
            });
            const res = await fetchSyncPost("/api/asset/upload", form as any, undefined, false) as unknown as ApiResponse<AssetUploadData>;
            if (res.code !== 0) {
                throw new Error(res.msg || `upload failed (${res.code})`);
            }
            const data = res.data;
            const uploaded: Array<{name: string; path: string}> = [];
            if (Array.isArray(data?.succFiles) && data.succFiles.length > 0) {
                data.succFiles.slice().sort((a, b) => a.index - b.index).forEach((item) => {
                    if (item && typeof item.path === "string" && item.path) {
                        uploaded.push({name: item.name || "image", path: item.path});
                    }
                });
            } else if (data?.succMap) {
                Object.entries(data.succMap).forEach(([name, path]) => {
                    if (typeof path === "string" && path) {
                        uploaded.push({name, path});
                    }
                });
            }
            if (uploaded.length === 0) {
                throw new Error(this.t("errUploadImage"));
            }
            const markdown = uploaded.map((item) => {
                const alt = (item.name || "image").replace(/\.[^.]+$/, "").replace(/[[\]]/g, "").trim() || "image";
                const path = item.path.replace(/^\/+/, "");
                return `![${alt}](${path})`;
            }).join("\n");
            this.insertTextAtCursor(markdown);
            const failed = Array.isArray(data?.errFiles) ? data.errFiles.length : 0;
            if (failed > 0) {
                this.showStatus(this.t("partialUploadFailed", {count: failed}));
            } else {
                this.clearStatus();
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.showStatus(this.t("uploadFailed", {msg: message}));
            showMessage(this.t("uploadFailed", {msg: message}), 5000, "error");
        }
    }

    private insertTextAtCursor(text: string): void {
        const textarea = this.textarea;
        if (!textarea) {
            return;
        }
        const value = textarea.value;
        const start = textarea.selectionStart ?? value.length;
        const end = textarea.selectionEnd ?? start;
        const before = value.slice(0, start);
        const after = value.slice(end);
        let insert = text;
        if (before && !before.endsWith("\n")) {
            insert = `\n${insert}`;
        }
        if (after && !after.startsWith("\n")) {
            insert = `${insert}\n`;
        }
        textarea.value = before + insert + after;
        const caret = (before + insert).length;
        textarea.focus();
        textarea.setSelectionRange(caret, caret);
        this.saveDraft(textarea.value);
        this.autoGrow();
        this.updateToolbarState();
    }

    // ---------------------------------------------------------------- comment dock

    private initCommentDock(element: HTMLElement): void {
        this.dockRequestId++;
        element.innerHTML = `
<div class="fn__flex-1 fn__flex-column quick-note-dock">
  <div class="block__icons">
    <div class="block__logo">
      <svg class="block__logoicon"><use xlink:href="#${COMMENT_ICON_ID}"></use></svg>
      <span class="quick-note-dock__title"></span>
    </div>
    <span class="quick-note-list-count"></span>
    <span class="fn__flex-1 fn__space"></span>
    <span class="block__icon ariaLabel quick-note-dock__refresh" data-action="refresh" data-position="north"><svg><use xlink:href="#iconRefresh"></use></svg></span>
    <span data-type="min" class="block__icon ariaLabel" data-position="north"><svg><use xlink:href="#iconMin"></use></svg></span>
  </div>
  <div class="quick-note-dock__body">
    <div class="quick-note-list-state quick-note-dock__state"></div>
  </div>
</div>`;
        const titleEl = element.querySelector(".quick-note-dock__title") as HTMLSpanElement;
        const countEl = element.querySelector(".quick-note-list-count") as HTMLSpanElement;
        const refreshBtn = element.querySelector(".quick-note-dock__refresh") as HTMLElement;
        const minBtn = element.querySelector('[data-type="min"]') as HTMLElement;
        const body = element.querySelector(".quick-note-dock__body") as HTMLDivElement;
        const stateEl = element.querySelector(".quick-note-dock__state") as HTMLDivElement;
        titleEl.textContent = this.t("listTitle");
        refreshBtn.setAttribute("aria-label", this.t("listRefresh"));
        refreshBtn.title = this.t("listRefresh");
        minBtn.setAttribute("aria-label", this.t("listMinimize"));
        minBtn.title = this.t("listMinimize");
        stateEl.textContent = this.t("listLoading");
        this.dockBody = body;
        this.dockCountEl = countEl;
        refreshBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            void this.loadCommentDock();
        });
        void this.loadCommentDock();
    }

    private async loadCommentDock(): Promise<void> {
        const body = this.dockBody;
        if (!body) {
            return;
        }
        const requestId = ++this.dockRequestId;
        if (!body.querySelector(".quick-note-comment-card")) {
            const state = body.querySelector(".quick-note-dock__state") as HTMLDivElement | null;
            if (state) {
                state.textContent = this.t("listLoading");
            }
        }
        try {
            const entries = await this.fetchComments();
            if (requestId !== this.dockRequestId || this.dockBody !== body) {
                return;
            }
            this.renderCommentCards(body, entries, this.dockCountEl);
        } catch (error) {
            if (requestId !== this.dockRequestId || this.dockBody !== body) {
                return;
            }
            body.innerHTML = "";
            const failed = document.createElement("div");
            failed.className = "quick-note-list-state";
            const message = error instanceof Error ? error.message : String(error);
            failed.textContent = this.t("listLoadFailed", {msg: message});
            body.append(failed);
        }
    }

    // ---------------------------------------------------------------- comment list

    private async openCommentList(): Promise<void> {
        if (this.listOverlay) {
            return;
        }
        const overlay = document.createElement("div");
        overlay.className = "quick-note-list-overlay";
        overlay.tabIndex = -1;
        overlay.innerHTML = `
<div class="quick-note-list-panel" role="dialog" aria-modal="true" aria-labelledby="quick-note-list-title">
  <div class="quick-note-list-header">
    <div class="quick-note-list-heading">
      <span class="quick-note-list-logo" aria-hidden="true">
        <svg viewBox="0 0 32 32"><path d="M6 7.5h20a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5h-9L11 25v-4.5H6A2.5 2.5 0 0 1 3.5 18v-8A2.5 2.5 0 0 1 6 7.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9.5 12h13M9.5 16h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </span>
      <span class="quick-note-list-title" id="quick-note-list-title"></span>
      <span class="quick-note-list-count"></span>
    </div>
    <button class="quick-note-list-close" type="button">
      <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M9 9l14 14M23 9L9 23" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
    </button>
  </div>
  <div class="quick-note-list-body">
    <div class="quick-note-list-state"></div>
  </div>
</div>`;
        const titleEl = overlay.querySelector(".quick-note-list-title") as HTMLSpanElement;
        const countEl = overlay.querySelector(".quick-note-list-count") as HTMLSpanElement;
        const closeBtn = overlay.querySelector(".quick-note-list-close") as HTMLButtonElement;
        const body = overlay.querySelector(".quick-note-list-body") as HTMLDivElement;
        const stateEl = overlay.querySelector(".quick-note-list-state") as HTMLDivElement;
        titleEl.textContent = this.t("listTitle");
        closeBtn.title = this.t("closeTitle");
        closeBtn.setAttribute("aria-label", this.t("closeTitle"));
        stateEl.textContent = this.t("listLoading");

        this.listOverlay = overlay;
        this.listBody = body;
        this.listCountEl = countEl;
        this.listReturnPopup = Boolean(this.overlay);
        if (this.overlay) {
            this.overlay.style.visibility = "hidden";
        }
        const keyHandler = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                this.closeCommentList();
            }
        };
        this.listKeyHandler = keyHandler;
        window.addEventListener("keydown", keyHandler, true);
        overlay.addEventListener("mousedown", (event) => {
            if (event.target === overlay) {
                this.closeCommentList();
            }
        });
        closeBtn.addEventListener("click", () => this.closeCommentList());
        document.body.appendChild(overlay);
        overlay.focus();

        try {
            const entries = await this.fetchComments();
            if (this.listOverlay !== overlay) {
                return;
            }
            this.renderCommentList(entries);
        } catch (error) {
            if (this.listOverlay !== overlay) {
                return;
            }
            body.innerHTML = "";
            const failed = document.createElement("div");
            failed.className = "quick-note-list-state";
            const message = error instanceof Error ? error.message : String(error);
            failed.textContent = this.t("listLoadFailed", {msg: message});
            body.append(failed);
        }
    }

    private closeCommentList(restorePopup = true): void {
        if (this.listOverlay) {
            this.listOverlay.remove();
            this.listOverlay = null;
            this.listBody = null;
            this.listCountEl = null;
        }
        if (this.listKeyHandler) {
            window.removeEventListener("keydown", this.listKeyHandler, true);
            this.listKeyHandler = null;
        }
        const returnPopup = this.listReturnPopup;
        this.listReturnPopup = false;
        if (restorePopup && returnPopup && this.overlay) {
            this.overlay.style.visibility = "";
            this.textarea?.focus();
        }
    }

    private async fetchComments(): Promise<CommentEntry[]> {
        const docId = this.config.docId;
        if (!docId) {
            return [];
        }
        let res: ApiResponse<BlockChild[]>;
        try {
            res = await api<BlockChild[]>("/api/block/getChildBlocks", {id: docId});
        } catch (error) {
            console.warn(`[${this.name}] failed to fetch comment blocks`, error);
            return [];
        }
        if (res.code !== 0 || !Array.isArray(res.data)) {
            return [];
        }
        await this.migrateLegacyQuoteRefs(res.data);
        return this.parseComments(res.data);
    }

    private async migrateLegacyQuoteRefs(blocks: BlockChild[]): Promise<void> {
        const legacyRe = /\(\((\d{14}-[a-z0-9]{7})\s+["']([^"']*)["']\)\)/g;
        for (const block of blocks) {
            if (block.type !== "b") {
                continue;
            }
            const markdown = block.markdown || "";
            const next = markdown.replace(legacyRe, (_all, id: string, text: string) => `[${text}](siyuan://blocks/${id})`);
            if (next === markdown) {
                continue;
            }
            try {
                const res = await api("/api/block/updateBlock", {
                    id: block.id,
                    dataType: "markdown",
                    data: next,
                });
                if (res.code === 0) {
                    block.markdown = next;
                }
            } catch (error) {
                console.warn(`[${this.name}] failed to migrate legacy quote ref`, error);
            }
        }
    }

    private parseComments(blocks: BlockChild[]): CommentEntry[] {
        const entries: CommentEntry[] = [];
        const timestampRe = /^\*\*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\*\*$/;
        // 兼容旧格式块引用 ((id "原处")) 与新格式链接 [原处](siyuan://blocks/id)
        const refRe = /\(\((\d{14}-[a-z0-9]{7})\s+["'][^"']*["']\)\)|\[[^\]]*\]\(siyuan:\/\/blocks\/(\d{14}-[a-z0-9]{7})\)/;
        let pending: {time: string; timestampId: string} | null = null;
        let current: CommentEntry | null = null;
        const flush = (): void => {
            if (current) {
                entries.push(current);
                current = null;
            }
        };
        blocks.forEach((block) => {
            const markdown = (block.markdown || "").trim();
            const timestampMatch = block.type === "p" ? markdown.match(timestampRe) : null;
            if (timestampMatch) {
                flush();
                pending = {time: timestampMatch[1], timestampId: block.id};
                return;
            }
            if (block.type === "b" && pending && !current) {
                const lines = markdown.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/^>\s?/, ""));
                const refIndex = lines.findIndex((line) => refRe.test(line));
                const refMatch = refIndex >= 0 ? lines[refIndex].match(refRe) : null;
                const sourceId = refMatch ? (refMatch[1] || refMatch[2] || "") : "";
                const quoteRaw = lines
                    .filter((line, index) => index !== refIndex && line.trim() !== "" && !/^——\s*$/.test(line.trim()))
                    .join("\n")
                    .trim();
                const quote = this.stripMarkdown(quoteRaw);
                if (quote || sourceId) {
                    current = {
                        id: block.id,
                        timestampId: pending.timestampId,
                        time: pending.time,
                        quote,
                        comment: "",
                        sourceId,
                    };
                    pending = null;
                    return;
                }
            }
            if (current) {
                const piece = this.stripMarkdown((block.content || block.markdown || "").trim());
                if (piece) {
                    current.comment = current.comment ? `${current.comment}\n${piece}` : piece;
                }
            } else if (pending) {
                pending = null;
            }
        });
        flush();
        return entries;
    }

    private stripMarkdown(text: string): string {
        if (!text) {
            return "";
        }
        const anchor = this.t("quoteSourceAnchor");
        return text
            .replace(/!\[[^\]]*\]\([^)]*\)/g, "🖼")
            .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/\(\((\d{14}-[a-z0-9]{7})\s+["'][^"']*["']\)\)/g, anchor)
            .replace(/siyuan:\/\/blocks\/[0-9a-z-]+/g, anchor)
            .replace(/==([^=]+)==/g, "$1")
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/~~([^~]+)~~/g, "$1")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/^\s*#{1,6}\s+/gm, "")
            .replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/gm, "")
            .replace(/^\s*\d+[.)]\s+/gm, "")
            .trim();
    }

    private renderCommentList(entries: CommentEntry[]): void {
        const body = this.listBody;
        if (!body) {
            return;
        }
        this.renderCommentCards(body, entries, this.listCountEl);
    }

    private renderCommentCards(body: HTMLElement, entries: CommentEntry[], countEl: HTMLElement | null): void {
        body.innerHTML = "";
        if (countEl) {
            countEl.textContent = entries.length > 0 ? this.t("listCount", {count: entries.length}) : "";
        }
        if (entries.length === 0) {
            const empty = document.createElement("div");
            empty.className = "quick-note-list-state";
            empty.textContent = this.t("listEmpty");
            body.append(empty);
            return;
        }
        const sorted = entries.slice().reverse();
        sorted.forEach((entry) => {
            const card = document.createElement("div");
            card.className = "quick-note-comment-card";

            const quote = document.createElement("div");
            quote.className = "quick-note-comment-quote";
            quote.textContent = entry.quote || this.t("listNoQuote");
            card.append(quote);

            if (entry.comment) {
                const comment = document.createElement("div");
                comment.className = "quick-note-comment-text";
                comment.textContent = entry.comment;
                card.append(comment);
            }

            const meta = document.createElement("div");
            meta.className = "quick-note-comment-meta";
            const time = document.createElement("span");
            time.textContent = entry.time;
            meta.append(time);

            const actions = document.createElement("div");
            actions.className = "quick-note-comment-actions";
            if (entry.sourceId) {
                const sourceBtn = document.createElement("button");
                sourceBtn.type = "button";
                sourceBtn.className = "quick-note-comment-link";
                sourceBtn.textContent = this.t("listJumpSource");
                sourceBtn.title = this.t("listJumpSourceTip");
                sourceBtn.addEventListener("click", () => this.jumpToBlock(entry.sourceId));
                actions.append(sourceBtn);
            }
            const openBtn = document.createElement("button");
            openBtn.type = "button";
            openBtn.className = "quick-note-comment-link";
            openBtn.textContent = this.t("listOpenComment");
            openBtn.title = this.t("listOpenCommentTip");
            openBtn.addEventListener("click", () => this.jumpToBlock(entry.id));
            actions.append(openBtn);
            meta.append(actions);
            card.append(meta);
            body.append(card);
        });
    }

    private async jumpToBlock(id: string): Promise<void> {
        if (!id) {
            return;
        }
        this.closeCommentList(false);
        if (this.overlay) {
            this.closePopup(false);
        }
        let rootId = "";
        try {
            const info = await api<{rootID?: string}>("/api/block/getBlockInfo", {id});
            rootId = info.data?.rootID || "";
        } catch {
            rootId = "";
        }
        try {
            await openTab({
                app: this.app,
                doc: {
                    id,
                    action: ["cb-get-all", "cb-get-focus"],
                    zoomIn: false,
                },
            });
        } catch (error) {
            console.warn(`[${this.name}] failed to open block`, error);
            showMessage(this.t("listOpenFailed"), 4000, "error");
            return;
        }
        // 兼容之前以「聚焦/摘录」方式打开的页签：等渲染完成后自动退出单块聚焦，显示完整文档
        window.setTimeout(() => this.exitFocusIfNeeded(rootId, 0), 100);
    }

    private exitFocusIfNeeded(rootId: string, attempt: number): void {
        let clicked = false;
        try {
            const active = getActiveEditor() as unknown as {
                protyle?: {element?: HTMLElement; block?: {rootID?: string}};
                element?: HTMLElement;
            } | null;
            const iProtyle = active?.protyle;
            const protyleEl = iProtyle?.element || active?.element;
            const sameDoc = !rootId || !iProtyle?.block?.rootID || iProtyle.block.rootID === rootId;
            if (protyleEl && sameDoc) {
                const exitBtn = protyleEl.parentElement?.querySelector<HTMLElement>('[data-type="exit-focus"]')
                    || protyleEl.querySelector<HTMLElement>('[data-type="exit-focus"]');
                if (exitBtn && !exitBtn.classList.contains("fn__none")) {
                    exitBtn.click();
                    clicked = true;
                }
            }
        } catch {
            // ignore
        }
        if (!clicked && attempt < 6) {
            window.setTimeout(() => this.exitFocusIfNeeded(rootId, attempt + 1), 160);
        }
    }

    // ---------------------------------------------------------------- quote & comment

    private openQuotePopup(protyle: unknown): void {
        const candidate = protyle as ProtyleLike | null;
        const iProtyle = candidate?.protyle || candidate || null;
        let range = iProtyle?.toolbar?.range;
        if (!range || range.collapsed) {
            const selection = window.getSelection();
            if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
                range = selection.getRangeAt(0);
            }
        }
        if (!range) {
            return;
        }
        let text = range.toString().replace(/[\u200b\u200c\u200d\ufeff]/g, "").replace(/\u00a0/g, " ").trim();
        if (!text) {
            return;
        }
        if (text.length > MAX_QUOTE_LENGTH) {
            text = `${text.slice(0, MAX_QUOTE_LENGTH).replace(/\s+$/, "")}…`;
        }
        let blockId = "";
        try {
            const startNode = range.startContainer;
            const startEl = startNode.nodeType === Node.ELEMENT_NODE
                ? startNode as HTMLElement
                : startNode.parentElement;
            const blockEl = startEl?.closest?.("[data-node-id]") as HTMLElement | null;
            if (blockEl && !blockEl.classList.contains("protyle-wysiwyg")) {
                blockId = blockEl.getAttribute("data-node-id") || "";
            }
        } catch {
            blockId = "";
        }
        this.quote = {blockId, text};
        this.saveQuote();
        this.openPopup();
        this.updateQuotePreview();
        this.textarea?.focus();
    }

    private updateQuotePreview(): void {
        const quote = this.quote;
        if (this.quoteEl) {
            this.quoteEl.hidden = !quote;
        }
        if (quote && this.quoteText) {
            this.quoteText.textContent = quote.text;
        }
        if (this.textarea) {
            this.textarea.placeholder = this.t(quote ? "quotePlaceholder" : "placeholder");
        }
    }

    private buildNoteMarkdown(content: string): string {
        const parts: string[] = [`**${formatStamp(new Date())}**`];
        if (this.quote && this.quote.text) {
            const lines = this.quote.text.replace(/\r\n?/g, "\n").split("\n");
            const quotedLines = lines.map((line) => line.length > 0 ? `> ${line}` : ">");
            if (this.quote.blockId) {
                const anchor = this.t("quoteSourceAnchor");
                // 使用 siyuan://blocks 链接而非原生块引用 ((id))，避免思源在正文和文档标题上显示引用计数数字
                quotedLines.push(">", `> —— [${anchor}](siyuan://blocks/${this.quote.blockId})`);
            }
            parts.push(quotedLines.join("\n"));
        }
        if (content) {
            parts.push(content);
        }
        return parts.join("\n\n");
    }

    // ---------------------------------------------------------------- saving

    private async saveNote(): Promise<void> {
        if (this.saving) {
            return;
        }
        const raw = this.textarea?.value ?? "";
        if (!raw.trim() && !this.quote) {
            this.showStatus(this.t("emptyWarning"));
            this.textarea?.focus();
            return;
        }
        const content = raw.replace(/\s+$/, "");

        this.saving = true;
        this.clearStatus();
        this.setSaving(true);
        try {
            const markdown = this.buildNoteMarkdown(content);
            const target = await this.ensureTargetDoc(markdown);
            if (!target.written) {
                const res = await api("/api/block/appendBlock", {
                    dataType: "markdown",
                    data: markdown,
                    parentID: target.id,
                });
                if (res.code !== 0) {
                    throw new Error(res.msg || `appendBlock failed (${res.code})`);
                }
            }
            this.config.docTitle = target.title;
            this.saveConfig();
            this.clearDraft();
            this.quote = null;
            this.clearQuote();
            this.saving = false;
            void this.loadCommentDock();
            this.closePopup();
            showMessage(this.t("savedToast", {title: target.title}), 2000);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.showStatus(this.t("saveFailed", {msg: message}));
            showMessage(this.t("saveFailed", {msg: message}), 5000, "error");
        } finally {
            this.saving = false;
            this.setSaving(false);
        }
    }

    private async ensureTargetDoc(markdown: string): Promise<{id: string; title: string; written: boolean}> {
        if (this.config.docId) {
            try {
                const res = await api<string>("/api/filetree/getHPathByID", {id: this.config.docId});
                if (res.code === 0 && typeof res.data === "string" && res.data) {
                    const segments = res.data.split("/").filter(Boolean);
                    const title = segments[segments.length - 1] || this.config.docTitle || this.t("defaultDocTitle");
                    return {id: this.config.docId, title, written: false};
                }
            } catch (error) {
                console.warn(`[${this.name}] target doc lookup failed`, error);
            }
            this.config.docId = "";
            this.config.docTitle = "";
            this.saveConfig();
            this.updateTargetLabel();
        }

        const nbRes = await api<{notebooks: NotebookItem[]}>("/api/notebook/lsNotebooks", {});
        const notebooks = (nbRes.data?.notebooks || []).filter((item) => !item.closed);
        let notebook = this.config.notebook;
        if (!notebook || !notebooks.some((item) => item.id === notebook)) {
            notebook = notebooks[0]?.id || "";
        }
        if (!notebook) {
            throw new Error(this.t("errNoNotebook"));
        }

        const defaultTitle = this.t("defaultDocTitle");
        const docsRes = await api<{files: DocFile[]}>("/api/filetree/listDocsByPath", {
            notebook,
            path: "/",
        });
        const files = docsRes.data?.files || [];
        const existing = files.find((file) => file.name === defaultTitle);
        if (existing) {
            this.config.notebook = notebook;
            this.config.docId = existing.id;
            this.config.docTitle = existing.name;
            this.saveConfig();
            return {id: existing.id, title: existing.name, written: false};
        }

        const created = await api<string>("/api/filetree/createDocWithMd", {
            notebook,
            path: `/${defaultTitle}`,
            markdown,
        });
        if (created.code !== 0 || typeof created.data !== "string" || !created.data) {
            throw new Error(created.msg || this.t("errCreateDoc"));
        }
        this.config.notebook = notebook;
        this.config.docId = created.data;
        this.config.docTitle = defaultTitle;
        this.saveConfig();
        return {id: created.data, title: defaultTitle, written: true};
    }
}
