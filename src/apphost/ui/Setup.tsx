import { useState } from 'preact/hooks';
import { profileId, secretIdOf, splitProfile } from '../ai';
import type { AiConfig } from '../ai';
import type { AppHost } from '../host';
import { DEFAULT_BASE, KIND_LABEL, SUGGESTED_MODELS } from '../providers';
import type { ProviderConfig, ProviderKind } from '../providers';

const KINDS: ProviderKind[] = ['openai', 'anthropic', 'gemini', 'decisions'];
const KIND_NAME: Record<ProviderKind, string> = { openai: 'OpenRouter', anthropic: 'Anthropic', gemini: 'Gemini', decisions: 'Jev' };

const newProviderId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

interface Draft {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  key: string;
  hasKey: boolean;
  models: string[];
  /** Models the provider listed (to pick from). */
  listed: string[];
}

const draftOf = (p?: ProviderConfig): Draft =>
  p ? { ...p, key: '', listed: [] } : { id: newProviderId(), kind: 'openai', name: KIND_NAME.openai, baseUrl: '', key: '', hasKey: false, models: [], listed: [] };

/** One provider: kind, URL, key (write-only), models; with Fetch models and Test. */
function ProviderForm({ host, initial, onDone, onCancel }: { host: AppHost; initial?: ProviderConfig; onDone: (p: ProviderConfig) => void; onCancel?: () => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(initial));
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [typed, setTyped] = useState('');
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  /** Save the key (if one was typed) and give back the provider as stored. */
  const commit = async (): Promise<ProviderConfig> => {
    let hasKey = d.hasKey;
    if (d.key.trim()) {
      const where = await host.bridge.secretSet(secretIdOf(d.id), d.key.trim());
      hasKey = true;
      set({ key: '', hasKey: true });
      setNote({ ok: true, text: `Key saved (${where === 'keychain' ? 'in the system keychain' : where === 'app-data' ? "in the app's private storage" : where}).` });
    }
    return { id: d.id, kind: d.kind, name: d.name.trim() || KIND_NAME[d.kind], baseUrl: d.baseUrl.trim(), hasKey, models: d.models };
  };

  const fetchModels = async () => {
    setBusy('models');
    setNote(null);
    try {
      const p = await commit();
      const list = await host.ai.listModels(p);
      set({ listed: list });
      setNote({ ok: true, text: `${list.length} models found.` });
    } catch (error) {
      setNote({ ok: false, text: `Could not list models: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    const model = d.models[0];
    if (!model) return setNote({ ok: false, text: 'Add a model first.' });
    setBusy('test');
    setNote(null);
    try {
      const p = await commit();
      const said = await host.ai.test(p, model);
      setNote({ ok: true, text: `It works: ${model} answered “${said.slice(0, 60)}”.` });
    } catch (error) {
      setNote({ ok: false, text: `Test failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const addModel = (m: string) => {
    const v = m.trim();
    if (v && !d.models.includes(v)) set({ models: [...d.models, v] });
    setTyped('');
  };

  const suggestions = d.listed.length ? d.listed : [SUGGESTED_MODELS[d.kind].story, SUGGESTED_MODELS[d.kind].side];

  return (
    <div class="iee-app-card" data-testid="app-provider-form">
      <label class="iee-app-field">
        <span>Provider</span>
        <select
          value={d.kind}
          data-testid="app-provider-kind"
          onChange={(e) => {
            const kind = (e.target as HTMLSelectElement).value as ProviderKind;
            set({ kind, name: d.name === KIND_NAME[d.kind] ? KIND_NAME[kind] : d.name, listed: [] });
          }}
        >
          {KINDS.map((k) => (
            <option value={k} key={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label class="iee-app-field">
        <span>Name</span>
        <input value={d.name} onInput={(e) => set({ name: (e.target as HTMLInputElement).value })} data-testid="app-provider-name" />
      </label>
      <label class="iee-app-field">
        <span>Address (API base URL)</span>
        <input
          value={d.baseUrl}
          placeholder={DEFAULT_BASE[d.kind]}
          inputMode="url"
          autocomplete="off"
          onInput={(e) => set({ baseUrl: (e.target as HTMLInputElement).value })}
          data-testid="app-provider-url"
        />
        {d.kind === 'openai' && <small>OpenRouter by default. For OpenAI use https://api.openai.com/v1; for a local server its address, e.g. http://192.168.1.20:1234/v1.</small>}
        {d.kind === 'decisions' && (
          <small>
            NanoGPT by default (model typesafe/jev-latest). OpenRouter: https://openrouter.ai (model typesafe/jev-1.14); TypeSafe: https://api.typesafe.ai (model jev-latest); AI/ML API:
            https://api.aimlapi.com/v1 (model typesafe/jev). Then pick it as the Decider below.
          </small>
        )}
      </label>
      <label class="iee-app-field">
        <span>API key {d.hasKey && <em class="iee-app-ok">saved</em>}</span>
        <input
          type="password"
          value={d.key}
          placeholder={d.hasKey ? '•••••••• (type to replace)' : d.kind === 'openai' ? 'Not needed for most local servers' : 'Paste your key'}
          autocomplete="off"
          onInput={(e) => set({ key: (e.target as HTMLInputElement).value })}
          data-testid="app-provider-key"
        />
        <small>Kept in your device’s keychain; the game itself never reads it back.</small>
      </label>
      <div class="iee-app-field">
        <span>Models</span>
        <div class="iee-app-chips">
          {d.models.map((m) => (
            <button type="button" class="iee-app-chip" key={m} title="Remove" onClick={() => set({ models: d.models.filter((x) => x !== m) })}>
              {m} ✕
            </button>
          ))}
        </div>
        <div class="iee-app-row">
          <input
            list={`iee-models-${d.id}`}
            value={typed}
            placeholder={`Model name, e.g. ${SUGGESTED_MODELS[d.kind].story}`}
            onInput={(e) => setTyped((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => e.key === 'Enter' && addModel(typed)}
            data-testid="app-model-input"
          />
          <button type="button" onClick={() => addModel(typed)} disabled={!typed.trim()} data-testid="app-model-add">
            Add
          </button>
          <button type="button" onClick={() => void fetchModels()} disabled={!!busy} data-testid="app-models-fetch">
            {busy === 'models' ? 'Listing…' : 'List models'}
          </button>
        </div>
        <datalist id={`iee-models-${d.id}`}>
          {suggestions.map((m) => (
            <option value={m} key={m} />
          ))}
        </datalist>
      </div>
      {note && (
        <p class={note.ok ? 'iee-app-note iee-app-note--ok' : 'iee-app-note iee-app-note--bad'} data-testid="app-provider-note">
          {note.text}
        </p>
      )}
      <div class="iee-app-row iee-app-row--end">
        {onCancel && (
          <button type="button" class="iee-app-quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" onClick={() => void test()} disabled={!!busy || !d.models.length} data-testid="app-provider-test">
          {busy === 'test' ? 'Testing…' : 'Test'}
        </button>
        <button
          type="button"
          class="iee-app-main"
          disabled={!!busy || !d.models.length}
          onClick={() => {
            setBusy('save');
            commit()
              .then(onDone)
              .catch((error: unknown) => setNote({ ok: false, text: error instanceof Error ? error.message : String(error) }))
              .finally(() => setBusy(null));
          }}
          data-testid="app-provider-save"
        >
          Save
        </button>
      </div>
    </div>
  );
}

export function ProfileSelect({ host, value, onChange, empty, testid, decider }: { host: AppHost; value: string; onChange: (v: string) => void; empty?: string; testid: string; decider?: boolean }) {
  const profiles = decider ? host.ai.deciderProfiles() : host.ai.profiles();
  return (
    <select value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)} data-testid={testid}>
      {empty !== undefined && <option value="">{empty}</option>}
      {profiles.map((p) => (
        <option value={p.id} key={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

/**
 * The AI models page: providers (first launch shows the form straight away) and which model does which job.
 * `onSideChange` passes the side model on to the engine's own setting.
 */
export function AiSetup({ host, onSideChange, firstRun }: { host: AppHost; onSideChange: (profile: string) => void; firstRun?: boolean }) {
  const cfg = host.aiConfig.value;
  const [editing, setEditing] = useState<string | null>(cfg.providers.length ? null : 'new');
  const save = (next: AiConfig) => host.setAiConfig(next);

  const saved = (p: ProviderConfig) => {
    const providers = cfg.providers.some((x) => x.id === p.id) ? cfg.providers.map((x) => (x.id === p.id ? p : x)) : [...cfg.providers, p];
    const valid = new Set(providers.flatMap((x) => x.models.map((m) => profileId(x.id, m))));
    const writes = p.kind !== 'decisions';
    const story = valid.has(cfg.story) ? cfg.story : writes && p.models[0] ? profileId(p.id, p.models[0]) : '';
    const side = valid.has(cfg.side) ? cfg.side : writes && p.models[1] ? profileId(p.id, p.models[1]) : '';
    // A new decision model goes straight into the decider slot when it is free.
    const decider = !writes && !cfg.decider && p.models[0] ? profileId(p.id, p.models[0]) : valid.has(cfg.decider) ? cfg.decider : '';
    save({ ...cfg, providers, story, side, decider });
    if (side !== cfg.side) onSideChange(side);
    setEditing(null);
  };

  const remove = async (p: ProviderConfig) => {
    await host.bridge.secretDelete(secretIdOf(p.id)).catch(() => undefined);
    const providers = cfg.providers.filter((x) => x.id !== p.id);
    const gone = (id: string) => splitProfile(id)?.providerId === p.id;
    const next = { ...cfg, providers, story: gone(cfg.story) ? '' : cfg.story, side: gone(cfg.side) ? '' : cfg.side, decider: gone(cfg.decider) ? '' : cfg.decider };
    save(next);
    if (next.side !== cfg.side) onSideChange(next.side);
  };

  return (
    <div class="iee-app-setup" data-testid="app-ai-setup">
      {firstRun && (
        <div class="iee-app-intro">
          <h2>Connect a storyteller</h2>
          <p>The world is simulated on your device; an AI model of your choice tells it. Add a provider and pick a model, then press Test.</p>
        </div>
      )}
      {cfg.providers.map((p) =>
        editing === p.id ? (
          <ProviderForm key={p.id} host={host} initial={p} onDone={saved} onCancel={() => setEditing(null)} />
        ) : (
          <div class="iee-app-card iee-app-provider" key={p.id} data-testid="app-provider">
            <div>
              <strong>{p.name}</strong> <small>{KIND_LABEL[p.kind].split(' (')[0]}</small>
              <div class="iee-app-muted">{p.models.join(', ') || 'no models'}</div>
            </div>
            <div class="iee-app-row">
              <button type="button" onClick={() => setEditing(p.id)}>
                Edit
              </button>
              <button type="button" class="iee-app-quiet" onClick={() => void remove(p)}>
                Remove
              </button>
            </div>
          </div>
        ),
      )}
      {editing === 'new' ? (
        <ProviderForm host={host} onDone={saved} onCancel={cfg.providers.length ? () => setEditing(null) : undefined} />
      ) : (
        <button type="button" class="iee-app-add" onClick={() => setEditing('new')} data-testid="app-provider-add">
          + Add a provider
        </button>
      )}
      {cfg.providers.length > 0 && (
        <div class="iee-app-card" data-testid="app-roles">
          <h3>Who does what</h3>
          <label class="iee-app-field">
            <span>Storyteller (the replies you read)</span>
            <ProfileSelect host={host} value={cfg.story} onChange={(story) => save({ ...cfg, story })} testid="app-role-story" />
          </label>
          <label class="iee-app-field">
            <span>Side jobs (tracker, decisions, the director, barks): a fast, cheap model</span>
            <ProfileSelect
              host={host}
              value={cfg.side}
              empty="Same as the storyteller"
              onChange={(side) => {
                save({ ...cfg, side });
                onSideChange(side);
              }}
              testid="app-role-side"
            />
          </label>
          <label class="iee-app-field">
            <span>Decider (what a move needs, what the memory keeps, which trackers wake): a decision model such as Jev</span>
            <ProfileSelect host={host} value={cfg.decider} empty="Same as the side jobs" onChange={(decider) => save({ ...cfg, decider })} testid="app-role-decider" decider />
            {host.ai.isDecisionProfile(cfg.decider) && (
              <small data-testid="app-role-decider-note">
                Jev answers the quick questions in a fraction of a second: plain moves skip the side model, clear checks and fights are settled at once, and the memory scores and re-reads what it
                keeps. Anything that needs words (memory notes, social moves, spells) still goes to the side model.
              </small>
            )}
          </label>
          <div class="iee-app-row">
            <label class="iee-app-field">
              <span>Context the storyteller reads (tokens)</span>
              <input type="number" min={2000} max={1000000} step={1000} value={cfg.context} onChange={(e) => save({ ...cfg, context: Math.max(2000, Number((e.target as HTMLInputElement).value) || 16000) })} />
            </label>
            <label class="iee-app-field">
              <span>Longest reply (tokens)</span>
              <input type="number" min={100} max={64000} step={50} value={cfg.reply} onChange={(e) => save({ ...cfg, reply: Math.max(100, Number((e.target as HTMLInputElement).value) || 900) })} />
            </label>
          </div>
          <label class="iee-app-check">
            <input type="checkbox" checked={cfg.stream} onChange={(e) => save({ ...cfg, stream: (e.target as HTMLInputElement).checked })} /> Show replies as they are written
          </label>
        </div>
      )}
    </div>
  );
}
