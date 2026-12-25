# PVAC compatibility in 3.0.8

This change targets [WebCLI 8788a535](https://github.com/octra-labs/webcli/commit/8788a535dee2b717ce99fd54def45c2f137bb197).

## Registration and migration

An opening network must admit an ordinary key switch explicitly. For an empty balance, a wallet entry offer must match the address, chain and signing domain. The wallet verifies that no key is registered and includes the key ownership proof. A renewal uses a locally key-bound source, a keyed migration offer, a verified migration and an ownership proof. Both operations send zero to the same wallet. The migration cache includes the route. A changed route, source hash, signing profile or proof policy stops signing.

A ciphertext proof requires an active rule, explicit permission, a proven cipher and a historical key. Historical replay and recovery routes that this wallet cannot verify stay unavailable. Check that the node supplies proof_math and proof_key. Only the two known devnet runtime profiles qualify for the arithmetic fallback.

Pre-opening devnet still uses WebCLI a9a6ce6's `bound_migration` with `can_v3_migrate: true`. The ordinary `can_key_switch` flag is independent. The wallet validates local key binding and the equality proofs and sends this route with historical signing. Opening networks keep their own permission checks.

## One private operation per renewal

0xio asks for an explicit, separately quoted migration before a second encrypt, decrypt, private send or claim. This is stricter than WebCLI's layer limits. A confirmed migration keeps the amount and resets the cycle. A rejected action does not spend the cycle. Public transfers and read-only operations stay available.

Four or more base layers require migration. At two layers a first deposit can look like a renewed cipher, so the wallet checks the newest confirmed outgoing private operation in up to ten pages of node history. Only a key switch reopens the cycle. Incomplete or unreadable state blocks signing and offers a retry. The signer also requires the next confirmed nonce with no pending gap.

## Historical display

An unverified historical amount is a separate hint on the Privacy screen. It is never added to the total, written to the normal decrypt cache or supplied to a proof. It can appear only after a failed canonical read, when the node explicitly reports no registered key. No automatic migration or registration follows a read. A hint alone cannot establish ownership.

## Builds

Chrome uses the threaded artifacts in public and src/wasm. Keep the extension's checked-in worker helper, which starts workers from an extension URL. Firefox uses the checked-in single-threaded files in build/pvac-single. The sync script refreshes that directory from the sibling pvac-rs/pkg after a single-threaded build. It refuses a threaded package.

A paired desktop can return historicalOwnerDisplay via pvac-handler 0.2.1. The extension also has its own worker path. Updating a Rust crate does not update an installed native application.
