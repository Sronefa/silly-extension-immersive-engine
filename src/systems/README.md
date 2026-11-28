# systems/

One folder per simulation system (time, body, needs, wounds, ...), added from Phase 1 on.
Every system follows the same contract: schema fragment, patch types and validators,
scheduler hooks, word scales, prompt snippet and an optional UI tile. Systems are pure
TypeScript: lint forbids imports from `host/`, `ui/`, `ai/` and any DOM or SillyTavern global.
