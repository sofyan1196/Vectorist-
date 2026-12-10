# Security Specification — Vektoris Studio Firestore Rules

## 1. Data Invariants (`ConversionHistoryItem` at `/conversions/{conversionId}`)
1. Every document in `/conversions/{conversionId}` MUST belong to the authenticated, email-verified user creating it (`ownerId == request.auth.uid`).
2. `conversionId` MUST match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
3. No user may read (`get` or `list`), update, or delete another user's conversion history document.
4. `ownerId` and `createdAt` are strictly immutable after document creation.
5. `createdAt` and `updatedAt` MUST equal `request.time` (server timestamps).
6. All strings (`title`, `sourceType`, `sampleId`, `colorMode`, `canvasBackground`, `svgContent`), numbers (`width`, `height`, `detectedColors`, `outputShapes`, `svgByteSize`, `processingTimeMs`), arrays (`paletteHexes <= 32`), and map fields (`configSnapshot`) are strictly type- and bounds-checked.
7. Updates are action-scoped: only `title` and `updatedAt` may be modified via `affectedKeys().hasOnly(['title', 'updatedAt'])`.
8. Unmatched paths are denied by default (`match /{document=**} { allow read, write: if false; }`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Create/Read**: `auth = null` attempting `get`, `list`, `create`, `update`, or `delete` on `/conversions/conv1` -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: `auth.token.email_verified = false` attempting `create` -> `PERMISSION_DENIED`.
3. **Identity Spoofing on Create**: User A (`uid-a`) creates `/conversions/conv1` with `ownerId: "uid-b"` -> `PERMISSION_DENIED`.
4. **Cross-Owner Read/List**: User A (`uid-a`) reads or runs unbounded `list` query without `where('ownerId', '==', 'uid-a')` -> `PERMISSION_DENIED`.
5. **ID Poisoning**: Creating `/conversions/bad..id` or a 200-char ID -> `PERMISSION_DENIED` (`isValidId` rejects).
6. **Shadow / Ghost Field Injection**: Adding `isAdmin: true` or `publicShared: true` alongside valid fields -> `PERMISSION_DENIED` (`hasOnly` rejects).
7. **Timestamp Forgery**: Providing a client-supplied past/future timestamp for `createdAt` or `updatedAt` instead of `serverTimestamp()` -> `PERMISSION_DENIED` (`!= request.time`).
8. **Immutable Owner Tampering**: Owner tries updating `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
9. **Disallowed Field Mutation**: Owner tries overwriting `svgContent` or `width` during `update` instead of `rename` (`title` + `updatedAt`) -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(['title', 'updatedAt'])`).
10. **Denial-of-Wallet Oversized String**: Sending `svgContent` > 250,000 chars or `title` > 120 chars -> `PERMISSION_DENIED`.
11. **Array Poisoning**: Sending `paletteHexes` with > 32 items or non-string first element `[123]` -> `PERMISSION_DENIED`.
12. **Type Poisoning**: Sending `width: "320"` (string) or `width: -5` -> `PERMISSION_DENIED`.
