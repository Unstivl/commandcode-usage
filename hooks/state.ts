import { defineState } from '@minimax/mcode-plugin-extension';

export const state = defineState({
  // idle | loading | ready | error | needs-key
  status: { default: 'idle' },
  // JSON string of the last UsageSnapshot; kept as a string so it fits the Json state value.
  data: { default: '' },
  fetchedAt: { default: 0 },
  error: { default: '' },
  hasKey: { default: false },
  showBand: { default: false },
  // Keep the pane open: reopen it automatically when the user closes the tab.
  keepOpen: { default: true },
  keepHintShown: { default: false },
  keyDraft: { default: '' },
  showKey: { default: false },
  // idle | loading | ready | error
  codexStatus: { default: 'idle' },
  // JSON string of the last CodexSnapshot, served by the bundled codex-usage helper.
  codexData: { default: '' },
  codexFetchedAt: { default: 0 },
  codexError: { default: '' },
  // Loopback port of the bundled helper's HTTP bridge (0 = not discovered yet).
  codexPort: { default: 0 },
  // OpenDesign Cloud (AMR / Vela): idle | loading | ready | error | needs-auth | pending
  odStatus: { default: 'idle' },
  // JSON string of the last OpenDesignSnapshot.
  odData: { default: '' },
  odFetchedAt: { default: 0 },
  odError: { default: '' },
  odHasAuth: { default: false },
  odAccount: { default: '' },
  // Pending device-authorization details shown while the user approves in the browser.
  odAuthDeviceId: { default: '' },
  odUserCode: { default: '' },
  odAuthUrl: { default: '' },
  odAuthExpiresAt: { default: 0 },
  // OpenCode Go: idle | loading | ready | error | needs-key
  ocStatus: { default: 'idle' },
  ocData: { default: '' },
  ocFetchedAt: { default: 0 },
  ocError: { default: '' },
  ocHasKey: { default: false },
  ocKeyDraft: { default: '' },
  ocShowKey: { default: false },
  // Collapsed provider sections (persisted in ctx.store so the state survives reloads).
  foldCodex: { default: false },
  foldOd: { default: false },
  foldOc: { default: false },
  foldCc: { default: false },
});

// Gives `ctx.state` literal keys and value types in the editor.
declare module '@minimax/mcode-plugin-extension' {
  interface ExtensionStateRegistry {
    readonly spec: typeof state.spec;
  }
}
