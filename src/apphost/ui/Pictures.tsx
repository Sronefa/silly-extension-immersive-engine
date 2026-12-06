import { useState } from 'preact/hooks';
import type { AppHost } from '../host';
import { IMAGE_BASE, IMAGE_SECRET } from '../images';
import type { ImageKind } from '../images';

const KINDS: { id: ImageKind; label: string }[] = [
  { id: 'off', label: 'None (copy the prompt into your own tool)' },
  { id: 'openai', label: 'OpenAI-compatible image API' },
  { id: 'a1111', label: 'A1111 / Forge' },
  { id: 'comfyui', label: 'ComfyUI' },
];

/** AI models → Pictures: which tool paints portraits, places and items. */
export function Pictures({ host }: { host: AppHost }) {
  const c = host.imageConfig.value;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const set = (patch: Partial<typeof c>) => host.setImageConfig({ ...c, ...patch });

  const test = async () => {
    setBusy(true);
    setNote(null);
    setPreview(null);
    try {
      if (key.trim()) {
        await host.bridge.secretSet(IMAGE_SECRET, key.trim());
        set({ hasKey: true });
        setKey('');
      }
      const url = await host.images.generate({ prompt: 'a lantern on a wooden table, painted fantasy illustration', width: 512, height: 512 });
      setPreview(url);
      setNote({ ok: true, text: 'It works.' });
    } catch (error) {
      setNote({ ok: false, text: `Test failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="iee-app-card" data-testid="app-pictures">
      <h3>Pictures</h3>
      <label class="iee-app-field">
        <span>Painted by</span>
        <select value={c.kind} onChange={(e) => set({ kind: (e.target as HTMLSelectElement).value as ImageKind })} data-testid="app-img-kind">
          {KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      {c.kind !== 'off' && (
        <>
          <label class="iee-app-field">
            <span>Address</span>
            <input value={c.baseUrl} placeholder={IMAGE_BASE[c.kind]} inputMode="url" onInput={(e) => set({ baseUrl: (e.target as HTMLInputElement).value })} data-testid="app-img-url" />
          </label>
          {c.kind === 'openai' && (
            <label class="iee-app-field">
              <span>API key {c.hasKey && <em class="iee-app-ok">saved</em>}</span>
              <input type="password" value={key} autocomplete="off" placeholder={c.hasKey ? '•••••••• (type to replace)' : 'Paste your key'} onInput={(e) => setKey((e.target as HTMLInputElement).value)} />
            </label>
          )}
          {c.kind !== 'a1111' && (
            <label class="iee-app-field">
              <span>{c.kind === 'openai' ? 'Model' : 'Checkpoint file'}</span>
              <input value={c.model} placeholder={c.kind === 'openai' ? 'gpt-image-1' : 'sd_xl_base_1.0.safetensors'} onInput={(e) => set({ model: (e.target as HTMLInputElement).value })} />
            </label>
          )}
          {c.kind !== 'openai' && (
            <label class="iee-app-field">
              <span>Steps</span>
              <input type="number" min={4} max={80} value={c.steps} onChange={(e) => set({ steps: Math.max(4, Number((e.target as HTMLInputElement).value) || 24) })} />
            </label>
          )}
          <div class="iee-app-row iee-app-row--end">
            <button type="button" onClick={() => void test()} disabled={busy} data-testid="app-img-test">
              {busy ? 'Painting…' : 'Test'}
            </button>
          </div>
          {note && <p class={note.ok ? 'iee-app-note iee-app-note--ok' : 'iee-app-note iee-app-note--bad'} data-testid="app-img-note">{note.text}</p>}
          {preview && <img src={preview} alt="Test picture" class="iee-app-preview" />}
        </>
      )}
    </div>
  );
}
