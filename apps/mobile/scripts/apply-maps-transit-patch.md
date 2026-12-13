# Google Maps `showsTransit` bridge (durable)

`react-native-maps@1.27.2` did not expose the Google transit layer. Hither adds a
minimal `showsTransit` prop via **patch-package**.

## Automated apply

- Patch file: `patches/react-native-maps+1.27.2.patch`
- `package.json` → `"postinstall": "patch-package"`
- After `npm install` / `npm ci` (with scripts), the bridge is re-applied.

## App usage

`src/native/mapTransitDefaults.ts` supplies the transit props that `GroupMap.tsx` passes on Android. The patch file is the source of truth for the native and TypeScript files it touches.

## Regenerating

```bash
# After editing node_modules/react-native-maps
npx patch-package react-native-maps
```

Native rebuild is still required for the binary to include the bridged prop.
