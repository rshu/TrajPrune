import type { PeekDiffEntry, PeekMessage, PeekPart } from "../../shared/types.js";
import { normalizeEpochMs, safeJsonParse } from "../sqlite-driver.js";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function extractModelLabel(model: unknown): string | null {
  if (!model) return null;
  if (typeof model === "string") {
    const trimmed = model.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("{")) {
      const parsed = safeJsonParse<Record<string, unknown>>(trimmed);
      if (parsed) return extractModelLabel(parsed);
    }
    return trimmed;
  }
  const rec = asRecord(model);
  if (!rec) return null;
  const provider =
    typeof rec.providerID === "string"
      ? rec.providerID
      : typeof rec.provider === "string"
      ? rec.provider
      : typeof rec.provider_id === "string"
      ? rec.provider_id
      : null;
  const modelId =
    typeof rec.modelID === "string"
      ? rec.modelID
      : typeof rec.id === "string"
      ? rec.id
      : typeof rec.model === "string"
      ? rec.model
      : typeof rec.model_id === "string"
      ? rec.model_id
      : null;
  if (provider && modelId) return `${provider}/${modelId}`;
  return modelId ?? provider ?? null;
}

function stringifyMaybe(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function normalizePart(id: string, rawInput: unknown): PeekPart {
  const parsed =
    typeof rawInput === "string" ? safeJsonParse(rawInput) ?? rawInput : rawInput;
  const rec = asRecord(parsed);

  if (!rec) {
    return {
      id,
      type: "text",
      text: typeof parsed === "string" ? parsed : String(parsed ?? ""),
      raw: parsed,
    };
  }

  const rawType = typeof rec.type === "string" ? rec.type : "other";
  const normalizedType =
    rawType === "tool_use" || rawType === "tool-invocation" || rawType === "tool"
      ? "tool"
      : rawType;

  if (normalizedType === "text" || normalizedType === "reasoning") {
    const text =
      typeof rec.text === "string"
        ? rec.text
        : typeof rec.content === "string"
        ? rec.content
        : typeof rec.thinking === "string"
        ? rec.thinking
        : "";
    return { id, type: normalizedType, text, raw: rec };
  }

  if (normalizedType === "tool") {
    const state = asRecord(rec.state);
    const toolName =
      typeof rec.tool === "string"
        ? rec.tool
        : typeof rec.name === "string"
        ? rec.name
        : typeof rec.toolName === "string"
        ? rec.toolName
        : "tool";
    const toolStatus =
      typeof state?.status === "string"
        ? state.status
        : typeof rec.status === "string"
        ? rec.status
        : undefined;
    const toolInput = state?.input ?? rec.input ?? rec.args;
    const rawOutput = state?.output ?? state?.error ?? rec.output ?? rec.result;
    return {
      id,
      type: "tool",
      toolName,
      toolStatus,
      toolInput,
      toolOutput: stringifyMaybe(rawOutput),
      raw: rec,
    };
  }

  if (normalizedType === "file" || normalizedType === "patch") {
    const filePath =
      typeof rec.filename === "string"
        ? rec.filename
        : typeof rec.path === "string"
        ? rec.path
        : typeof rec.url === "string"
        ? rec.url
        : undefined;
    const text =
      typeof rec.text === "string"
        ? rec.text
        : typeof rec.diff === "string"
        ? rec.diff
        : undefined;
    return { id, type: normalizedType, filePath, text, raw: rec };
  }

  if (normalizedType === "step-finish" || normalizedType === "step-start") {
    const reason = typeof rec.reason === "string" ? rec.reason : undefined;
    const cost = typeof rec.cost === "number" && rec.cost > 0 ? `$${rec.cost.toFixed(4)}` : undefined;
    const summary = [reason, cost].filter(Boolean).join(" · ");
    return { id, type: normalizedType, text: summary || undefined, raw: rec };
  }

  return {
    id,
    type: normalizedType,
    text:
      typeof rec.text === "string"
        ? rec.text
        : typeof rec.outcome === "string"
        ? `outcome: ${rec.outcome}`
        : undefined,
    raw: rec,
  };
}

/**
 * Normalize an OpenCode v2 `session_message` row (whose `data` JSON may hold inline
 * text/content/parts, or be supplemented by `session_part` rows).
 */
export function normalizeV2Message(params: {
  id: string;
  type: string;
  seq: number | null;
  timeCreated: number | null;
  rawData: unknown;
  externalParts?: PeekPart[];
}): PeekMessage {
  const parsed =
    typeof params.rawData === "string"
      ? safeJsonParse(params.rawData) ?? params.rawData
      : params.rawData;
  const rec = asRecord(parsed);

  let role = params.type || "unknown";
  if (rec && typeof rec.role === "string") {
    role = rec.role;
  }

  const model = rec
    ? extractModelLabel(rec.model) ??
      extractModelLabel({ providerID: rec.providerID, modelID: rec.modelID })
    : null;

  const parts: PeekPart[] = [];

  if (params.externalParts && params.externalParts.length > 0) {
    parts.push(...params.externalParts);
  } else if (rec) {
    if (typeof rec.text === "string" && rec.text.length > 0) {
      parts.push({ id: `${params.id}:text`, type: "text", text: rec.text, raw: rec });
    }
    if (typeof rec.reasoning === "string" && rec.reasoning.length > 0) {
      parts.push({
        id: `${params.id}:reasoning`,
        type: "reasoning",
        text: rec.reasoning,
        raw: rec,
      });
    }
    if (typeof rec.content === "string" && rec.content.length > 0) {
      parts.push({
        id: `${params.id}:content`,
        type: "text",
        text: rec.content,
        raw: rec,
      });
    } else if (Array.isArray(rec.content)) {
      rec.content.forEach((item, idx) => {
        parts.push(normalizePart(`${params.id}:c${idx}`, item));
      });
    }
    if (Array.isArray(rec.parts)) {
      rec.parts.forEach((item, idx) => {
        parts.push(normalizePart(`${params.id}:p${idx}`, item));
      });
    }
    if (Array.isArray(rec.files)) {
      rec.files.forEach((f, idx) => {
        const fRec = asRecord(f);
        parts.push({
          id: `${params.id}:f${idx}`,
          type: "file",
          filePath:
            typeof f === "string"
              ? f
              : typeof fRec?.path === "string"
              ? fRec.path
              : typeof fRec?.filename === "string"
              ? fRec.filename
              : `file-${idx + 1}`,
          raw: f,
        });
      });
    }
    if (parts.length === 0) {
      parts.push(normalizePart(`${params.id}:raw`, rec));
    }
  } else if (typeof parsed === "string" && parsed.length > 0) {
    parts.push({ id: `${params.id}:text`, type: "text", text: parsed, raw: parsed });
  }

  return {
    id: params.id,
    role,
    seq: params.seq,
    timeCreated: params.timeCreated ? normalizeEpochMs(params.timeCreated) : null,
    model,
    parts,
    raw: parsed,
  };
}

export function normalizeDiffs(rawDiff: unknown): PeekDiffEntry[] {
  const parsed =
    typeof rawDiff === "string" ? safeJsonParse(rawDiff) : rawDiff;
  if (!parsed) return [];

  if (Array.isArray(parsed)) {
    return parsed.map((entry, idx) => {
      const rec = asRecord(entry);
      const file =
        typeof rec?.file === "string"
          ? rec.file
          : typeof rec?.path === "string"
          ? rec.path
          : `change-${idx + 1}`;
      return {
        file,
        additions: typeof rec?.additions === "number" ? rec.additions : undefined,
        deletions: typeof rec?.deletions === "number" ? rec.deletions : undefined,
        before: typeof rec?.before === "string" ? rec.before : null,
        after: typeof rec?.after === "string" ? rec.after : null,
        raw: entry,
      };
    });
  }

  const obj = asRecord(parsed);
  if (!obj) return [];

  return Object.entries(obj).map(([file, val]) => {
    const rec = asRecord(val);
    return {
      file,
      additions: typeof rec?.additions === "number" ? rec.additions : undefined,
      deletions: typeof rec?.deletions === "number" ? rec.deletions : undefined,
      before: typeof rec?.before === "string" ? rec.before : null,
      after: typeof rec?.after === "string" ? rec.after : null,
      raw: val,
    };
  });
}
