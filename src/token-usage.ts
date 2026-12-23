export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

const MAX_JSON_BUFFER_BYTES = 2 * 1024 * 1024;
const MAX_SSE_LINE_CHARS = 256 * 1024;
const TAIL_WINDOW_CHARS = 16 * 1024;
const SSE_DATA_PREFIX = "data:";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonNegInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value);
}

function extractOpenAiUsage(rawUsage: unknown): TokenUsage | null {
  const u = asRecord(rawUsage);
  if (!u) return null;

  const promptRaw = nonNegInt(u.prompt_tokens);
  const completionRaw = nonNegInt(u.completion_tokens);
  const totalRaw = nonNegInt(u.total_tokens);
  if (promptRaw === null && completionRaw === null && totalRaw === null) {
    return null;
  }

  const promptTokens = promptRaw ?? 0;
  const completionTokens = completionRaw ?? 0;

  const promptDetails = asRecord(u.prompt_tokens_details);
  const cachedRaw =
    nonNegInt(promptDetails?.cached_tokens) ??
    nonNegInt(u.cached_tokens) ??
    nonNegInt(u.prompt_cache_hit_tokens) ??
    0;

  const cachedTokens = promptTokens > 0 ? Math.min(cachedRaw, promptTokens) : 0;
  const totalTokens =
    totalRaw !== null && totalRaw > 0 ? totalRaw : promptTokens + completionTokens;

  if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) {
    return null;
  }

  return {
    promptTokens,
    completionTokens,
    cachedTokens,
    totalTokens,
  };
}

function extractGeminiUsage(rawMeta: unknown): TokenUsage | null {
  const m = asRecord(rawMeta);
  if (!m) return null;

  const promptRaw = nonNegInt(m.promptTokenCount);
  const toolUsePromptRaw = nonNegInt(m.toolUsePromptTokenCount);
  const candidatesRaw = nonNegInt(m.candidatesTokenCount);
  const thoughtsRaw = nonNegInt(m.thoughtsTokenCount);
  const totalRaw = nonNegInt(m.totalTokenCount);

  if (
    promptRaw === null &&
    toolUsePromptRaw === null &&
    candidatesRaw === null &&
    thoughtsRaw === null &&
    totalRaw === null
  ) {
    return null;
  }

  const promptTokens = (promptRaw ?? 0) + (toolUsePromptRaw ?? 0);
  const candidates = candidatesRaw ?? 0;
  const thoughts = thoughtsRaw ?? 0;
  const totalReported = totalRaw ?? 0;

  // Standard Gemini API reports thoughtsTokenCount separately from candidatesTokenCount,
  // whereas some wrappers fold thoughts into candidatesTokenCount. Avoid double-counting.
  const thoughtsBundled =
    thoughts > 0 &&
    totalReported > 0 &&
    promptTokens + candidates === totalReported;
  const completionTokens = thoughtsBundled ? candidates : candidates + thoughts;

  const cachedRaw = nonNegInt(m.cachedContentTokenCount) ?? 0;
  const cachedTokens = promptTokens > 0 ? Math.min(cachedRaw, promptTokens) : 0;
  const totalTokens =
    totalReported > 0 ? totalReported : promptTokens + completionTokens;

  if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) {
    return null;
  }

  return {
    promptTokens,
    completionTokens,
    cachedTokens,
    totalTokens,
  };
}

export function extractTokenUsageFromObject(raw: unknown): TokenUsage | null {
  if (Array.isArray(raw)) {
    for (let i = raw.length - 1; i >= 0; i--) {
      const found = extractTokenUsageFromObject(raw[i]);
      if (found) return found;
    }
    return null;
  }

  const obj = asRecord(raw);
  if (!obj) return null;

  if ("usage" in obj) {
    const openAi = extractOpenAiUsage(obj.usage);
    if (openAi) return openAi;
  }

  if ("usageMetadata" in obj) {
    const gemini = extractGeminiUsage(obj.usageMetadata);
    if (gemini) return gemini;
  }

  return null;
}

function extractBalancedObject(text: string, braceStart: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = braceStart; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(braceStart, i + 1);
      }
    }
  }
  return null;
}

function extractUsageFromTail(text: string): TokenUsage | null {
  for (const key of ["usageMetadata", "usage"] as const) {
    const needle = `"${key}"`;
    let searchFrom = text.length;
    while (searchFrom > 0) {
      const idx = text.lastIndexOf(needle, searchFrom - 1);
      if (idx === -1) break;
      searchFrom = idx;

      let pos = idx + needle.length;
      while (pos < text.length && /\s/.test(text[pos]!)) pos++;
      if (text[pos] !== ":") continue;
      pos++;
      while (pos < text.length && /\s/.test(text[pos]!)) pos++;
      if (text[pos] !== "{") continue;

      const slice = extractBalancedObject(text, pos);
      if (!slice) continue;
      try {
        const parsed = JSON.parse(slice) as unknown;
        const usage = extractTokenUsageFromObject({ [key]: parsed });
        if (usage) return usage;
      } catch {
        // Ignore malformed slice and continue scanning earlier occurrence
      }
    }
  }
  return null;
}

type ObserverMode = "sse" | "json" | "ignore";

function selectMode(contentType: string | null | undefined, isStreamHint: boolean): ObserverMode {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("text/event-stream")) return "sse";
  if (
    ct.startsWith("image/") ||
    ct.startsWith("audio/") ||
    ct.startsWith("video/") ||
    ct.startsWith("font/") ||
    ct.includes("application/octet-stream")
  ) {
    return "ignore";
  }
  if (ct.includes("application/json") || ct.includes("+json")) return "json";
  return isStreamHint ? "sse" : "json";
}

export class ResponseUsageObserver {
  private readonly mode: ObserverMode;
  private readonly decoder = new TextDecoder("utf-8");

  // SSE state
  private sseLineBuffer: string | null = ""; // null skips a non-data field until the next line
  private sseLineOverflow = false;
  private lastUsage: TokenUsage | null = null;

  // JSON state
  private jsonChunks: Uint8Array[] = [];
  private jsonBytes = 0;
  private jsonOverflow = false;
  private jsonTail = "";
  private finished = false;

  constructor(options: { contentType?: string | null; isStreamHint?: boolean } = {}) {
    this.mode = selectMode(options.contentType, Boolean(options.isStreamHint));
  }

  push(chunk: Uint8Array): void {
    if (this.finished || this.mode === "ignore" || chunk.byteLength === 0) return;

    if (this.mode === "sse") {
      const text = this.decoder.decode(chunk, { stream: true });
      this.consumeSseText(text);
      return;
    }

    if (this.jsonOverflow) {
      const text = this.decoder.decode(chunk, { stream: true });
      this.appendJsonTail(text);
      return;
    }

    if (this.jsonBytes + chunk.byteLength <= MAX_JSON_BUFFER_BYTES) {
      this.jsonChunks.push(chunk);
      this.jsonBytes += chunk.byteLength;
      return;
    }

    // Spill over to rolling tail mode to bound memory on huge responses
    this.jsonOverflow = true;
    const prev = Buffer.concat(this.jsonChunks, this.jsonBytes);
    this.jsonChunks = [];
    this.jsonBytes = 0;
    const prevTailBytes = prev.byteLength > TAIL_WINDOW_CHARS * 4
      ? prev.subarray(prev.byteLength - TAIL_WINDOW_CHARS * 4)
      : prev;
    this.appendJsonTail(this.decoder.decode(prevTailBytes, { stream: true }));
    this.appendJsonTail(this.decoder.decode(chunk, { stream: true }));
  }

  finish(): TokenUsage | null {
    if (this.finished) return this.lastUsage;
    this.finished = true;

    if (this.mode === "ignore") return null;

    if (this.mode === "sse") {
      const remaining = this.decoder.decode();
      if (remaining) this.consumeSseText(remaining);
      this.flushSseLine();
      return this.lastUsage;
    }

    if (this.jsonOverflow) {
      const remaining = this.decoder.decode();
      if (remaining) this.appendJsonTail(remaining);
      this.lastUsage = extractUsageFromTail(this.jsonTail);
      this.jsonTail = "";
      return this.lastUsage;
    }

    if (this.jsonBytes === 0) return null;
    const combined = Buffer.concat(this.jsonChunks, this.jsonBytes);
    this.jsonChunks = [];
    this.jsonBytes = 0;
    try {
      const parsed = JSON.parse(new TextDecoder("utf-8").decode(combined)) as unknown;
      this.lastUsage = extractTokenUsageFromObject(parsed);
    } catch {
      this.lastUsage = null;
    }
    return this.lastUsage;
  }

  private appendJsonTail(text: string): void {
    if (!text) return;
    const combined = this.jsonTail + text;
    this.jsonTail =
      combined.length > TAIL_WINDOW_CHARS
        ? combined.slice(combined.length - TAIL_WINDOW_CHARS)
        : combined;
  }

  private consumeSseText(text: string): void {
    let start = 0;
    // A CRLF split across chunks produces an extra empty line, which is ignored.
    for (const newline of text.matchAll(/\r\n?|\n/g)) {
      this.appendSseSegment(text.slice(start, newline.index));
      this.flushSseLine();
      start = newline.index + newline[0].length;
    }
    this.appendSseSegment(text.slice(start));
  }

  private appendSseSegment(segment: string): void {
    if (!segment || this.sseLineBuffer === null) return;
    const combined = this.sseLineBuffer + segment;
    // Check split field names before an oversized line loses its prefix.
    if (this.sseLineBuffer.length < SSE_DATA_PREFIX.length &&
        !SSE_DATA_PREFIX.startsWith(combined.slice(0, SSE_DATA_PREFIX.length))) {
      this.sseLineBuffer = null;
      return;
    }

    this.sseLineOverflow ||= combined.length > MAX_SSE_LINE_CHARS;
    this.sseLineBuffer = this.sseLineOverflow ? combined.slice(-TAIL_WINDOW_CHARS) : combined;
  }

  private flushSseLine(): void {
    const rawLine = this.sseLineBuffer;
    this.sseLineBuffer = "";
    if (!rawLine) return;

    if (this.sseLineOverflow) {
      this.sseLineOverflow = false;
      if (rawLine.includes('"usage"') || rawLine.includes('"usageMetadata"')) {
        const usage = extractUsageFromTail(rawLine);
        if (usage) this.lastUsage = usage;
      }
      return;
    }

    const payload = rawLine.slice(SSE_DATA_PREFIX.length).trim();
    if (!payload || payload === "[DONE]") return;
    if (!payload.includes('"usage"') && !payload.includes('"usageMetadata"')) return;

    try {
      const parsed = JSON.parse(payload) as unknown;
      const usage = extractTokenUsageFromObject(parsed);
      if (usage) {
        this.lastUsage = usage;
      }
    } catch {
      // Ignore malformed JSON SSE lines
    }
  }
}
