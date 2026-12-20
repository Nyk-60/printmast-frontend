# Printmast — Frontend (Vue 3)

POD platform frontend for a single print center (PC) and its sub-users.
Vue 3, `<script setup>` + Composition API throughout, Pinia stores, vue-i18n.

## Structure

- `views/` — one file per page/route, grouped by area (`admin/`,
  `finance/`, `finance-pc/`, `orders/`, `reship/`, `shipping-settings/`,
  plus root views like `OrdersView.vue`, `CustomDesignSettingsView.vue`).
- `components/` — shared UI, including `layout/TopBar.vue` (has the
  language switcher).
- `stores/` — Pinia; `stores/auth.js` holds the logged-in user and
  `setLanguage()`.
- `i18n/` — `locales/{en,tr}/<namespace>.js`, one module per
  view/component area; `locales/{en,tr}/index.js` merges them.
  `common.*` holds cross-cutting strings (Save/Cancel/Delete/Edit/Confirm,
  generic loading/error copy) — batches consume it, never edit it.
- `composables/useConfirm.js` — plain singleton (no component instance);
  translates via `i18n.global.t(...)` at call time, not `useI18n()`.

## Key conventions / gotchas (don't rediscover these)

- **i18n is essentially complete** across the app (EN/TR), covering both
  PC-side and sub-user-side UI chrome and backend-originated `detail`
  error strings. Verify against code before assuming a gap — don't trust
  stale plan files.
- **vue-i18n treats a bare `|` as a pluralization separator**, even
  inside Composition-API (`legacy:false`) messages, and literal `{word}`
  as an interpolation placeholder. Never put a literal `|` or `{...}` in
  a translated string meant to display those characters as text — describe
  them in words instead. (Actual bound form values like `'Est. {year}'`
  in a plain `<input v-model>` are unaffected — only `t()`-passed display
  strings are at risk.)
- **Dynamic strings** always use named interpolation
  (`t('key', { name, status })`), applied consistently across template
  literals, ternary `:title` attributes, toast calls, and confirm dialogs.
- **Error handling**: prefer extracting `e.response.data.detail` /
  `Object.values(e.response.data)[0]?.[0]` only when `e.response.data` is
  actually a parsed object — a non-JSON error body (e.g. a Django 400
  that bypassed DRF) must fall through to a generic message, not produce
  a blank-looking one-character string.

## Conventions

- No comments unless they explain a non-obvious *why*.
- Don't add abstractions/fallbacks beyond what the task needs; match
  existing file patterns exactly when editing.
- Never commit or push without the user's explicit go-ahead in that turn.
- There is a persistent memory system outside this repo
  (`~/.claude/projects/.../memory/`) with decisions/preferences/project
  state not duplicated here — this file is the durable architectural map,
  that one is the living project journal.
