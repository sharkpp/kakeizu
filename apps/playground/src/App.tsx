import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Button,
  ListBox,
  ListBoxItem,
  Popover,
  Select,
  SelectValue,
  ToggleButton,
  ToggleButtonGroup,
} from "react-aria-components";
import {
  IconAlertTriangle,
  IconBrandGithub,
  IconHelp,
  IconLicense,
  IconArrowsMaximize,
  IconCheck,
  IconChevronDown,
  IconCode,
  IconCopy,
  IconEye,
  IconFileImport,
  IconFileTypePng,
  IconFileTypeSvg,
  IconInfoCircle,
  IconMoon,
  IconShare,
  IconSitemap,
  IconX,
  IconSun,
  IconZoomIn,
  IconZoomOut,
} from "@tabler/icons-react";
import { importGedcom, renderKakeizu, type GedcomImportReport } from "kakeizu";
import { SAMPLES } from "./samples";
import { decodeSource, encodedSourceFromLocation, requestShare, shareUrl } from "./share";

const STORAGE_KEY = "kakeizu-playground:source";
const THEME_KEY = "kakeizu-playground:ui-theme";

type UiTheme = "auto" | "light" | "dark";
type MobilePanel = "edit" | "preview";

function MySelect(props: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Select
      className="field"
      selectedKey={props.value || null}
      onSelectionChange={(key) => props.onChange(String(key))}
      aria-label={props.label}
    >
      <span className="field-label">{props.label}</span>
      <Button className="select-button">
        <SelectValue />
        <IconChevronDown size={16} aria-hidden />
      </Button>
      <Popover className="select-popover">
        <ListBox className="select-listbox">
          {props.options.map((o) => (
            <ListBoxItem key={o.id} id={o.id} className="select-item">
              {o.label}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}

/** Replace or insert a directive (direction / theme / notation / writing) in the source. */
function setDirective(source: string, key: string, value: string): string {
  const lines = source.split("\n");
  const index = lines.findIndex((line) => new RegExp(`^\\s*${key}\\s+\\S+\\s*(#.*)?$`).test(line));
  if (index >= 0) {
    lines[index] = `${key} ${value}`;
    return lines.join("\n");
  }
  const header = lines.findIndex((line) => /^\s*kakeizu\s+1\b/.test(line));
  lines.splice(header >= 0 ? header + 1 : 0, 0, `${key} ${value}`);
  return lines.join("\n");
}

/** Read a directive value straight from the source (stays in sync while a heavy render is debounced). */
function getDirective(source: string, key: string): string | undefined {
  const match = source.match(new RegExp(`^\\s*${key}\\s+(\\S+)`, "m"));
  return match?.[1];
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface TurnstileApi {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      size: "invisible";
      callback: (token: string) => void;
      "error-callback": () => void;
    },
  ) => string;
  execute: (widgetId: string) => void;
  reset: (widgetId: string) => void;
}

/** Preload the Turnstile script so token acquisition is not delayed. */
function preloadTurnstile(): void {
  if (!import.meta.env.VITE_TURNSTILE_SITE_KEY) return;
  if ((window as { turnstile?: TurnstileApi }).turnstile) return;
  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  document.head.appendChild(script);
}

/** Obtain a Turnstile token when a site key is configured. */
async function turnstileToken(): Promise<string | undefined> {
  const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  if (!sitekey) return undefined;
  const loadScript = () =>
    new Promise<void>((resolve, reject) => {
      if ((window as { turnstile?: TurnstileApi }).turnstile) {
        resolve();
        return;
      }
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("人間確認の読み込みに失敗しました"));
      document.head.appendChild(script);
    });
  await loadScript();
  const api = (window as { turnstile?: TurnstileApi }).turnstile;
  if (!api) return undefined;
  return new Promise<string>((resolve, reject) => {
    const holder = document.createElement("div");
    holder.style.display = "none";
    document.body.appendChild(holder);
    const widgetId = api.render(holder, {
      sitekey,
      size: "invisible",
      callback: (token) => {
        holder.remove();
        resolve(token);
      },
      "error-callback": () => {
        holder.remove();
        reject(new Error("人間確認に失敗しました"));
      },
    });
    api.execute(widgetId);
    setTimeout(() => reject(new Error("人間確認がタイムアウトしました")), 30000);
  });
}

export default function App() {
  const [source, setSource] = useState<string>(
    () => localStorage.getItem(STORAGE_KEY) ?? SAMPLES[0].source,
  );
  // The source the preview/diagnostics currently reflect. For heavy trees
  // (a render taking >=80ms, e.g. the Shotoku sample) this lags typing by a
  // short debounce so keystrokes never block on a ~1s layout; light trees
  // update immediately as before.
  const [renderSource, setRenderSource] = useState<string>(
    () => localStorage.getItem(STORAGE_KEY) ?? SAMPLES[0].source,
  );
  const lastRenderMsRef = useRef(0);
  const [sampleId, setSampleId] = useState(SAMPLES[0].id);
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>("edit");
  const [uiTheme, setUiTheme] = useState<UiTheme>(
    () => (localStorage.getItem(THEME_KEY) as UiTheme) ?? "auto",
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [gedcomReport, setGedcomReport] = useState<GedcomImportReport | null>(null);
  const [dialog, setDialog] = useState<"help" | "licenses" | null>(null);
  const gedcomInputRef = useRef<HTMLInputElement>(null);

  const importGedcomFile = async (file: File) => {
    const text = await file.text();
    const { source: imported, report } = importGedcom(text);
    if (report.persons === 0) {
      setNotice("GEDCOMとして読み取れる人物が見つかりませんでした");
      return;
    }
    setSource(imported);
    setGedcomReport(report);
    setMobilePanel("preview");
    setNotice(
      `GEDCOMを取り込みました（${report.persons}人・${report.unions}組・子${report.children}件）`,
    );
  };
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  useEffect(() => {
    preloadTurnstile();
  }, []);

  // A shared link wins over the autosave.
  useEffect(() => {
    const encoded = encodedSourceFromLocation();
    if (!encoded) return;
    let cancelled = false;
    void decodeSource(encoded).then((decoded) => {
      if (!cancelled && decoded) {
        setSource(decoded);
        setMobilePanel("preview");
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, source);
  }, [source]);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, uiTheme);
    if (uiTheme === "auto") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = uiTheme;
    }
  }, [uiTheme]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.includes("…") ? 6500 : 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (source === renderSource) return;
    if (lastRenderMsRef.current < 80) {
      setRenderSource(source);
      return;
    }
    const timer = setTimeout(() => setRenderSource(source), 350);
    return () => clearTimeout(timer);
  }, [source, renderSource]);

  const result = useMemo(() => {
    const started = performance.now();
    const rendered = renderKakeizu(renderSource);
    lastRenderMsRef.current = performance.now() - started;
    return rendered;
  }, [renderSource]);
  const previewStale = source !== renderSource;
  const errors = result.diagnostics.filter((d) => d.severity === "error");
  const warnings = result.diagnostics.filter((d) => d.severity === "warning");
  const lineCount = source.split("\n").length;

  const fitView = useCallback(() => {
    const box = previewRef.current;
    if (!box || result.width === 0) return;
    const scale = Math.min(
      (box.clientWidth - 24) / result.width,
      (box.clientHeight - 24) / result.height,
      1.5,
    );
    setView({
      scale,
      x: (box.clientWidth - result.width * scale) / 2,
      y: (box.clientHeight - result.height * scale) / 2,
    });
  }, [result.width, result.height]);

  useEffect(() => {
    fitView();
  }, [fitView, mobilePanel]);

  useEffect(() => {
    const onResize = () => fitView();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [fitView]);

  const zoomBy = (factor: number) => {
    const box = previewRef.current;
    if (!box) return;
    setView((v) => {
      const scale = Math.min(4, Math.max(0.05, v.scale * factor));
      const cx = box.clientWidth / 2;
      const cy = box.clientHeight / 2;
      return {
        scale,
        x: cx - ((cx - v.x) / v.scale) * scale,
        y: cy - ((cy - v.y) / v.scale) * scale,
      };
    });
  };

  const onPreviewPointerDown = (event: ReactPointerEvent) => {
    (event.target as Element).setPointerCapture(event.pointerId);
    dragRef.current = {
      px: event.clientX,
      py: event.clientY,
      x: view.x,
      y: view.y,
    };
  };
  const onPreviewPointerMove = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    setView((v) => ({
      ...v,
      x: drag.x + (event.clientX - drag.px),
      y: drag.y + (event.clientY - drag.py),
    }));
  };

  const jumpToLine = (line: number, column: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    setMobilePanel("edit");
    const lines = source.split("\n");
    let offset = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) {
      offset += lines[i].length + 1;
    }
    offset += Math.max(0, column - 1);
    editor.focus();
    editor.setSelectionRange(offset, offset);
    const lineHeight = 20;
    editor.scrollTop = Math.max(0, (line - 4) * lineHeight);
  };

  const copyText = async (text: string, doneMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(doneMessage);
    } catch {
      setNotice(text);
    }
  };

  /** 1200x630 OG card PNG (base64), matching the CI-rendered card layout. */
  const makeOgPngBase64 = async (): Promise<string> => {
    const current = renderKakeizu(source, { title: false });
    if (!current.svg || !current.ast) throw new Error("描画できないため共有できません");
    const title = current.ast.title ?? "家系図";
    const description = `${current.ast.persons.length}人の家系図（Kakeizu Playgroundで作成）`;
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 630;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvasが使えません");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, 1200, 630);
    context.fillStyle = "#1c2430";
    context.font = "600 40px 'Noto Sans JP', 'Hiragino Kaku Gothic ProN', sans-serif";
    context.fillText(title, 48, 68, 820);
    context.fillStyle = "#5b6672";
    context.font = "20px 'Noto Sans JP', 'Hiragino Kaku Gothic ProN', sans-serif";
    context.fillText(description, 48, 100, 1104);
    context.fillStyle = "#2b6cb0";
    context.fillRect(0, 116, 1200, 3);
    context.fillStyle = "#5b6672";
    context.font = "18px 'Noto Sans JP', 'Hiragino Kaku Gothic ProN', sans-serif";
    context.fillText("Kakeizu Playground — テキストで家系図を書く", 48, 600);
    const image = new Image();
    const svgUrl = URL.createObjectURL(new Blob([current.svg], { type: "image/svg+xml" }));
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("SVGの読み込みに失敗"));
        image.src = svgUrl;
      });
      const scale = Math.min(1128 / current.width, 440 / current.height, 2);
      const width = current.width * scale;
      const height = current.height * scale;
      context.drawImage(image, (1200 - width) / 2, 132 + (440 - height) / 2, width, height);
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNGの生成に失敗しました");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };

  const copyShareLink = async () => {
    // Same-origin API when served by the Worker; VITE_SHARE_API_URL overrides.
    const apiUrl =
      import.meta.env.VITE_SHARE_API_URL ??
      (location.protocol === "http:" || location.protocol === "https:" ? "" : undefined);
    if (apiUrl === undefined) {
      const url = await shareUrl(source);
      history.replaceState(null, "", url);
      await copyText(url, "共有リンクをコピーしました（ソースはURLの中に含まれます）");
      return;
    }
    const confirmed = window.confirm(
      "共有ページとサムネイル画像が公開されます。家系図の内容（名前・生没年など）も公開されるので、個人情報を含む場合は注意してください。続けますか？",
    );
    if (!confirmed) return;
    try {
      setNotice("サムネイル付き共有リンクを作成しています…");
      const [token, png] = await Promise.all([turnstileToken(), makeOgPngBase64()]);
      const status = await requestShare(apiUrl, source, png, token);
      await copyText(status.url, "サムネイル付き共有リンクをコピーしました");
    } catch {
      // API unreachable (e.g. static hosting): fall back to a fragment link.
      const url = await shareUrl(source);
      history.replaceState(null, "", url);
      await copyText(
        url,
        "共有リンクをコピーしました（サムネイルなし・ソースはURLの中に含まれます）",
      );
    }
  };

  // Exports must never ship the debounced (stale) preview: flush first.
  const freshResult = () => {
    if (!previewStale) return result;
    setRenderSource(source);
    return renderKakeizu(source);
  };

  const downloadSvg = () => {
    const current = freshResult();
    if (!current.svg) return;
    downloadBlob(new Blob([current.svg], { type: "image/svg+xml" }), "kakeizu.svg");
  };

  const downloadPng = async () => {
    const current = freshResult();
    if (!current.svg) return;
    const scale = 2;
    const image = new Image();
    const svgUrl = URL.createObjectURL(new Blob([current.svg], { type: "image/svg+xml" }));
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("SVGの読み込みに失敗"));
        image.src = svgUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(current.width * scale);
      canvas.height = Math.ceil(current.height * scale);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.scale(scale, scale);
      context.drawImage(image, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob) downloadBlob(blob, "kakeizu.png");
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
  };

  const direction = getDirective(source, "direction") ?? result.ast?.direction ?? "top-down";
  const theme = getDirective(source, "theme") ?? result.ast?.theme ?? "default";
  const notation = getDirective(source, "notation") ?? result.ast?.notation ?? "standard";
  const writing = getDirective(source, "writing") ?? result.ast?.writing ?? "horizontal";
  const mode = getDirective(source, "mode") ?? result.ast?.mode ?? "tree";

  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand">
          <IconSitemap size={24} aria-hidden />
          <div>
            <h1>Kakeizu Playground</h1>
            <p>テキストで家系図を書く</p>
          </div>
        </div>
        <div className="toolbar-controls">
          <MySelect
            label="サンプル"
            value={sampleId}
            options={SAMPLES.map((s) => ({ id: s.id, label: s.label }))}
            onChange={(id) => {
              setSampleId(id);
              const sample = SAMPLES.find((s) => s.id === id);
              if (sample) setSource(sample.source);
            }}
          />
          <MySelect
            label="モード"
            value={mode}
            options={[
              { id: "tree", label: "家系図" },
              { id: "timeline", label: "人物年表" },
            ]}
            onChange={(value) => setSource((s) => setDirective(s, "mode", value))}
          />
          <MySelect
            label="向き"
            value={direction}
            options={[
              { id: "top-down", label: "上から下" },
              { id: "bottom-up", label: "下から上" },
              { id: "left-right", label: "左から右" },
              { id: "right-left", label: "右から左" },
            ]}
            onChange={(value) => setSource((s) => setDirective(s, "direction", value))}
          />
          <MySelect
            label="テーマ"
            value={theme}
            options={[
              { id: "default", label: "標準" },
              { id: "monochrome", label: "モノクロ" },
              { id: "warm", label: "暖色" },
              { id: "cool", label: "寒色" },
            ]}
            onChange={(value) => setSource((s) => setDirective(s, "theme", value))}
          />
          <MySelect
            label="線の表記"
            value={notation}
            options={[
              { id: "standard", label: "標準" },
              { id: "japanese", label: "日本式（二重線）" },
              { id: "japanese-dotted", label: "日本式（点線）" },
            ]}
            onChange={(value) => setSource((s) => setDirective(s, "notation", value))}
          />
          <MySelect
            label="文字"
            value={writing}
            options={[
              { id: "horizontal", label: "横書き" },
              { id: "vertical", label: "縦書き" },
            ]}
            onChange={(value) => setSource((s) => setDirective(s, "writing", value))}
          />
          <Button
            className="btn icon-btn"
            aria-label="表示テーマ切り替え"
            onPress={() =>
              setUiTheme((t) => (t === "auto" ? "dark" : t === "dark" ? "light" : "auto"))
            }
          >
            {uiTheme === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />}
          </Button>
        </div>
        <div className="toolbar-actions">
          <Button className="btn primary" onPress={() => void copyShareLink()}>
            <IconShare size={17} aria-hidden /> 共有リンク
          </Button>
          <Button className="btn" isDisabled={!result.svg} onPress={downloadSvg}>
            <IconFileTypeSvg size={17} aria-hidden /> SVG
          </Button>
          <Button className="btn" isDisabled={!result.svg} onPress={() => void downloadPng()}>
            <IconFileTypePng size={17} aria-hidden /> PNG
          </Button>
          <Button className="btn" onPress={() => gedcomInputRef.current?.click()}>
            <IconFileImport size={17} aria-hidden /> GEDCOM
          </Button>
          <input
            ref={gedcomInputRef}
            type="file"
            accept=".ged,.gedcom,text/plain"
            hidden
            aria-label="GEDCOMファイルを選ぶ"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importGedcomFile(file);
            }}
          />
          <Button
            className="btn"
            onPress={() => {
              void navigator.clipboard.writeText(source);
              setNotice("ソースをコピーしました");
            }}
          >
            <IconCopy size={17} aria-hidden /> ソース
          </Button>
          <Button className="btn" onPress={() => setDialog("help")}>
            <IconHelp size={17} aria-hidden /> ヘルプ
          </Button>
          <a
            className="btn"
            href="https://github.com/sharkpp/kakeizu"
            target="_blank"
            rel="noreferrer"
          >
            <IconBrandGithub size={17} aria-hidden /> GitHub
          </a>
          <Button className="btn" onPress={() => setDialog("licenses")}>
            <IconLicense size={17} aria-hidden /> ライセンス
          </Button>
        </div>
      </header>

      <ToggleButtonGroup
        className="mobile-switch"
        aria-label="編集とプレビューの切り替え"
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[mobilePanel]}
        onSelectionChange={(keys) => {
          const key = [...keys][0];
          if (key) setMobilePanel(String(key) as MobilePanel);
        }}
      >
        <ToggleButton id="edit" className="mobile-switch-btn">
          <IconCode size={16} aria-hidden /> 編集
        </ToggleButton>
        <ToggleButton id="preview" className="mobile-switch-btn">
          <IconEye size={16} aria-hidden /> プレビュー
          {errors.length > 0 && <span className="badge">{errors.length}</span>}
        </ToggleButton>
      </ToggleButtonGroup>

      <main className="workspace">
        <section
          className={`panel editor-panel ${mobilePanel === "edit" ? "" : "mobile-hidden"}`}
          aria-label="ソースエディタ"
        >
          <div className="editor-wrap">
            <div className="gutter" ref={gutterRef} aria-hidden>
              {Array.from({ length: lineCount }, (_, i) => (
                <div key={i} className={errors.some((d) => d.line === i + 1) ? "gutter-error" : ""}>
                  {i + 1}
                </div>
              ))}
            </div>
            <textarea
              ref={editorRef}
              className="editor"
              value={source}
              spellCheck={false}
              aria-label="家系図のソース"
              onChange={(event) => setSource(event.target.value)}
              onScroll={(event) => {
                if (gutterRef.current) {
                  gutterRef.current.scrollTop = event.currentTarget.scrollTop;
                }
              }}
            />
          </div>
          <div className="diagnostics" aria-live="polite">
            {previewStale && <p className="diag-note">入力が止まるとプレビューを更新します…</p>}
            {result.diagnostics.length === 0 ? (
              <p className="diag-ok">
                <IconCheck size={15} aria-hidden />
                {result.ast
                  ? `${result.ast.persons.length}人・${result.ast.unions.filter((u) => !u.implicit).length}組の関係`
                  : "問題ありません"}
              </p>
            ) : (
              <ul>
                {result.diagnostics.map((d, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className={`diag diag-${d.severity}`}
                      onClick={() => jumpToLine(d.line, d.column)}
                    >
                      {d.severity === "error" ? (
                        <IconAlertTriangle size={15} aria-hidden />
                      ) : (
                        <IconInfoCircle size={15} aria-hidden />
                      )}
                      <span className="diag-pos">
                        {d.line}行{d.column}列
                      </span>
                      <span className="diag-code">{d.code}</span>
                      {d.message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {warnings.length > 0 && errors.length === 0 && (
              <p className="diag-note">警告があっても描画はできます</p>
            )}
            {gedcomReport && (
              <div className="gedcom-report">
                <p className="gedcom-report-head">
                  GEDCOM{gedcomReport.version ? ` ${gedcomReport.version}` : ""} 変換レポート
                  <button
                    type="button"
                    className="gedcom-report-close"
                    aria-label="変換レポートを閉じる"
                    onClick={() => setGedcomReport(null)}
                  >
                    <IconX size={16} aria-hidden />
                  </button>
                </p>
                {gedcomReport.warnings.map((w, i) => (
                  <p key={i} className="gedcom-report-warn">
                    {w}
                  </p>
                ))}
                {gedcomReport.dropped.length > 0 ? (
                  <>
                    <p>図の記法に表せず取り込まなかった情報:</p>
                    <ul>
                      {gedcomReport.dropped.map((d) => (
                        <li key={d.label}>
                          {d.label} × {d.count}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>取りこぼしはありませんでした</p>
                )}
              </div>
            )}
          </div>
        </section>

        <section
          className={`panel preview-panel ${mobilePanel === "preview" ? "" : "mobile-hidden"}`}
          aria-label="プレビュー"
        >
          <div
            className="preview"
            ref={previewRef}
            onPointerDown={onPreviewPointerDown}
            onPointerMove={onPreviewPointerMove}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onWheel={(event) => zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1)}
          >
            {result.svg ? (
              <div
                className="preview-canvas"
                style={{
                  width: result.width,
                  height: result.height,
                  transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
                }}
                dangerouslySetInnerHTML={{ __html: result.svg }}
              />
            ) : (
              <p className="preview-empty">エラーを直すとここに家系図が表示されます</p>
            )}
          </div>
          <div className="preview-tools">
            <Button className="btn icon-btn" aria-label="縮小" onPress={() => zoomBy(1 / 1.25)}>
              <IconZoomOut size={18} />
            </Button>
            <span className="zoom-label">{Math.round(view.scale * 100)}%</span>
            <Button className="btn icon-btn" aria-label="拡大" onPress={() => zoomBy(1.25)}>
              <IconZoomIn size={18} />
            </Button>
            <Button className="btn icon-btn" aria-label="全体を表示" onPress={fitView}>
              <IconArrowsMaximize size={18} />
            </Button>
          </div>
        </section>
      </main>

      <footer className="footer">
        <span>
          共有リンクはソースをURLに埋め込むので、個人情報を含む家系図の共有には注意してください。
        </span>
      </footer>

      {dialog && (
        <div className="dialog-backdrop" onClick={() => setDialog(null)}>
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label={dialog === "help" ? "記述言語のヘルプ" : "ライセンス"}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dialog-header">
              <h2>{dialog === "help" ? "記述言語のヘルプ" : "ライセンス"}</h2>
              <Button className="btn icon-btn" aria-label="閉じる" onPress={() => setDialog(null)}>
                <IconX size={18} />
              </Button>
            </div>
            {dialog === "help" ? <HelpContent /> : <LicensesContent />}
          </div>
        </div>
      )}

      {notice && (
        <div className="notice" role="status">
          <IconCheck size={16} aria-hidden /> {notice}
        </div>
      )}
    </div>
  );
}

function HelpContent() {
  return (
    <div className="dialog-body">
      <p>
        1行に1文を書きます。最初の行は <code>kakeizu 1</code>、<code>#</code>{" "}
        から行末はコメントです。
      </p>
      <pre>{`kakeizu 1
title "山田家"
person taro name="山田 太郎" gender=male birth=1950-04-01 death=2020-01-02
person hanako name="山田 花子" gender=female birth=1952
person ichiro name="山田 一郎" gender=male birth=1978
union taro + hanako status=married since=1975
child ichiro of taro + hanako`}</pre>
      <h3>人物</h3>
      <p>
        <code>person &lt;id&gt;</code> に属性を付けます。idは英数字と <code>_</code> <code>-</code>
        。
      </p>
      <ul>
        <li>
          <code>name="…"</code> 表示名（省略時はid）、<code>reading="…"</code> ふりがな
        </li>
        <li>
          <code>gender=male|female|other|unknown</code>
        </li>
        <li>
          <code>birth</code> / <code>death</code> 日付（下記）
        </li>
        <li>
          <code>note="…"</code> 備考、<code>badge="①"</code> 印、<code>emphasis=true</code> 強調
        </li>
        <li>
          <code>color=#rrggbb</code> 色指定、<code>shape=square</code> 名前なしの小さい四角
        </li>
        <li>
          <code>generation=0</code> 世代を固定
        </li>
      </ul>
      <h3>関係</h3>
      <ul>
        <li>
          <code>union a + b</code> 夫婦・パートナー。
          <code>status=married|partner|divorced|separated|widowed</code>、<code>since</code> /{" "}
          <code>until</code> で期間
        </li>
        <li>
          <code>child c of a + b</code> 子供。
          <code>relation=biological|adopted|step|foster</code>（実子・養子・継子・里子）、
          <code>order=1</code> 兄弟順
        </li>
        <li>
          <code>child c of a</code> 片親だけでも書けます
        </li>
      </ul>
      <h3>日付</h3>
      <p>
        <code>1950</code>、<code>1950-04</code>、<code>1950-04-01</code> のほか、
        <code>~1950</code>（頃）、<code>-2589</code>（紀元前）、<code>unknown</code>（不明）。
      </p>
      <h3>全体の設定</h3>
      <ul>
        <li>
          <code>title "…"</code> 題名
        </li>
        <li>
          <code>mode tree|timeline</code> 家系図／人物年表
        </li>
        <li>
          <code>direction top-down|bottom-up|left-right|right-left</code> 向き
        </li>
        <li>
          <code>notation standard|japanese|japanese-dotted</code> 線の表記
        </li>
        <li>
          <code>writing horizontal|vertical</code> 横書き／縦書き
        </li>
        <li>
          <code>theme default|monochrome|warm|cool</code>、<code>legend show|hide</code> 凡例
        </li>
      </ul>
      <p>
        詳しい仕様は{" "}
        <a
          href="https://github.com/sharkpp/kakeizu/blob/main/packages/kakeizu/SPEC.md"
          target="_blank"
          rel="noreferrer"
        >
          SPEC.md
        </a>{" "}
        を参照してください。GEDCOMファイルはツールバーの GEDCOM ボタンから取り込めます。
      </p>
    </div>
  );
}

const LICENSES: { name: string; license: string; url: string }[] = [
  {
    name: "kakeizu（本体・ライブラリ）",
    license: "MIT",
    url: "https://github.com/sharkpp/kakeizu/blob/main/LICENSE",
  },
  {
    name: "React / React DOM",
    license: "MIT",
    url: "https://github.com/facebook/react/blob/main/LICENSE",
  },
  {
    name: "React Aria Components",
    license: "Apache-2.0",
    url: "https://github.com/adobe/react-spectrum/blob/main/LICENSE",
  },
  {
    name: "Tabler Icons",
    license: "MIT",
    url: "https://github.com/tabler/tabler-icons/blob/main/LICENSE",
  },
];

function LicensesContent() {
  return (
    <div className="dialog-body">
      <p>このプレイグランドは次のオープンソースソフトウェアを利用しています。</p>
      <ul className="license-list">
        {LICENSES.map((item) => (
          <li key={item.name}>
            <a href={item.url} target="_blank" rel="noreferrer">
              {item.name}
            </a>
            <span>{item.license}</span>
          </li>
        ))}
      </ul>
      <p>
        ソースコードは{" "}
        <a href="https://github.com/sharkpp/kakeizu" target="_blank" rel="noreferrer">
          github.com/sharkpp/kakeizu
        </a>{" "}
        で公開しています。
      </p>
    </div>
  );
}
