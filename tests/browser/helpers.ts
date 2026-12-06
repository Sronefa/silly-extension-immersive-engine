import type { Page } from "@playwright/test";

const APP_URL = process.env.APP_URL ?? "http://127.0.0.1:5173";
const STUB_URL = process.env.STUB_URL ?? "http://127.0.0.1:5005";

/**
 * Open the app (playwright.engine.config.ts serves it): the stub model set up on first open, the engine's settings
 * for tests, and a small window.SillyTavern-shaped stand-in for the few context calls the specs make (they were
 * written against SillyTavern; the shim keeps them short).
 */
export async function openApp(page: Page, { waitForEngine = true } = {}) {
  await page.goto(APP_URL);
  await page.waitForFunction(
    () =>
      !!(window as { ImmersiveEngine?: { host?: unknown } }).ImmersiveEngine
        ?.host,
  );
  const fresh = await page.evaluate((stub) => {
    type H = {
      isSetUp(): boolean;
      setAiConfig(c: unknown): void;
      setImageConfig(c: unknown): void;
      aiConfig: { value: Record<string, unknown> };
      getChat(): { isUser: boolean; name: string; text: string }[];
      getChatId(): string | null;
      chats: { value: { id: string }[] };
      openChat(id: string | null): Promise<boolean>;
      newChat(): Promise<string | null>;
      continueLast(): Promise<boolean>;
      command(c: string): Promise<string | null>;
      lore: {
        load(
          n: string,
        ): Promise<{
          entries: { comment?: string; content: string; keys: string[] }[];
        } | null>;
      };
      persona: { value: { name: string } };
    };
    const w = window as unknown as {
      ImmersiveEngine: { host: H };
      SillyTavern?: unknown;
    };
    const host = w.ImmersiveEngine.host;
    const first = !host.isSetUp();
    if (first)
      host.setAiConfig({
        ...host.aiConfig.value,
        providers: [
          {
            id: "stub",
            kind: "openai",
            name: "Stub",
            baseUrl: `${stub}/v1`,
            hasKey: false,
            models: ["stub"],
          },
        ],
        story: "stub::stub",
        stream: false,
      });
    // Pictures: the stub plays AUTOMATIC1111.
    if (first)
      host.setImageConfig({
        kind: "a1111",
        baseUrl: stub,
        hasKey: false,
        model: "",
        steps: 20,
      });
    w.SillyTavern = {
      getContext: () => ({
        get chat() {
          return host
            .getChat()
            .map((m) => ({ is_user: m.isUser, name: m.name, mes: m.text }));
        },
        get name1() {
          return host.persona.value.name;
        },
        getCurrentChatId: () => host.getChatId(),
        selectCharacterById: async () => {
          if (host.getChatId()) return;
          if (!(await host.continueLast())) await host.newChat();
        },
        openCharacterChat: (id: string) => host.openChat(id),
        executeSlashCommandsWithOptions: (c: string) => host.command(c),
        loadWorldInfo: async (n: string) => {
          const b = await host.lore.load(n);
          return b
            ? {
                entries: Object.fromEntries(
                  b.entries.map((e, i) => [
                    i,
                    {
                      comment: e.comment ?? "",
                      content: e.content,
                      key: e.keys,
                    },
                  ]),
                ),
              }
            : null;
        },
        getRequestHeaders: () => ({}),
      }),
    };
    return first;
  }, STUB_URL);
  if (waitForEngine) {
    await page.waitForFunction(
      () =>
        !!(window as { ImmersiveEngine?: { app?: unknown } }).ImmersiveEngine
          ?.app,
      null,
      { timeout: 30_000 },
    );
    // Once per fresh app (a spec may change them later): no Backstage folding, no automatic narrator opening, stay in chat.
    if (fresh)
      await page.evaluate(() =>
        (
          window as unknown as {
            ImmersiveEngine: {
              app: {
                updateSettings(
                  f: (s: Record<string, Record<string, unknown>>) => unknown,
                ): void;
              };
            };
          }
        ).ImmersiveEngine.app.updateSettings((s) => ({
          ...s,
          look: { ...s.look, backstage: false },
          content: { ...s.content, opened: true },
          game: { ...s.game, autoOpen: false },
        })),
      );
  }
}

/** Start a new chat (the app's New game). */
export async function startNewChat(page: Page) {
  await page.evaluate(() =>
    (
      window as unknown as {
        ImmersiveEngine: { host: { newChat(): Promise<string | null> } };
      }
    ).ImmersiveEngine.host.newChat(),
  );
}
