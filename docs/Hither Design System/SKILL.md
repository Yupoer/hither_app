---
name: hither-design
description: Reference for how the Hither mobile app looks, copied from its React Native code into static HTML/CSS. Use for mocks, prototypes or design review of Hither screens. For production UI, edit apps/mobile/src; this kit only mirrors it.
user-invocable: true
---

Read `readme.md` first. Then:

- For production changes, edit the RN files under `apps/mobile/src`. Each token and class here names its source line (`/* apps/mobile/src/...:N */`). Start from that line, then update this kit to match.
- For mocks, link `styles.css` and build from the classes in `components/<group>/<group>.css`. Each group has a `.prompt.md` with markup, and `ui_kits/hither_ios/index.html` shows full screens.
- iOS uses the D6 chrome: dark green-grey glass, white text, accent `#4C6FFF`, 26pt sheet corners and 44pt corner buttons. Android uses the `src/theme.ts` palettes; night is the default.
- Take copy from `apps/mobile/src/i18n/locales/zh.ts` or `en.ts`. Those are the only two locales.
- Do not invent tokens. If a value is not in `tokens/`, find it in the RN code and add it with its source line.
