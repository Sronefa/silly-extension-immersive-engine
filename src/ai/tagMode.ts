import { z } from 'zod';

/**
 * Tag-mode fallback for models that ignore JSON schemas. The model is asked for one tag per field:
 *   <mood>tense</mood>
 *   <minutes>20</minutes>
 * The parser first looks for a JSON object anywhere in the reply (many models add one anyway),
 * then falls back to tags, coercing numbers, booleans and JSON arrays/objects.
 */

export function extractJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = fenced?.[1] ? [fenced[1], text] : [text];
  for (const candidate of candidates) {
    const start = candidate.indexOf('{');
    if (start < 0) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try {
          return JSON.parse(candidate.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  return undefined;
}

function coerce(value: string): unknown {
  const v = value.trim();
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if ((v.startsWith('[') && v.endsWith(']')) || (v.startsWith('{') && v.endsWith('}'))) {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  return v;
}

export function parseTags(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const re = /<([a-zA-Z_][\w.-]*)>([\s\S]*?)<\/\1>/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const key = m[1];
    const raw = m[2];
    if (key === undefined || raw === undefined) continue;
    const value = coerce(raw);
    const existing = out[key];
    // A repeated tag becomes a list.
    if (existing === undefined) out[key] = value;
    else out[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  return out;
}

/** Parse a model reply in either JSON or tag form. */
export function parseLoose(text: string): unknown {
  const json = extractJsonObject(text);
  if (json !== undefined) return json;
  const tags = parseTags(text);
  return Object.keys(tags).length > 0 ? tags : undefined;
}

/** Short instruction listing the expected tags, generated from the schema's top-level fields. */
export function tagInstructions(schema: z.ZodType): string {
  const json = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as {
    properties?: Record<string, { description?: string; type?: string; anyOf?: unknown[] }>;
    required?: string[];
  };
  const props = Object.entries(json.properties ?? {});
  if (props.length === 0) return 'Answer with a single JSON object.';
  const lines = props.map(([key, p]) => {
    const kind = p.type ?? (p.anyOf ? 'JSON or null' : undefined);
    const hint = [kind, p.description].filter(Boolean).join(', ');
    return `<${key}>${hint ? `(${hint})` : 'value'}</${key}>`;
  });
  return `Answer ONLY with these tags, one per line, and nothing else:\n${lines.join('\n')}`;
}
