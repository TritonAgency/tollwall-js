# Shared placement fixtures

`placements.json` is the language-neutral fixture set every TollWall SDK must pass (72 cases).
It is an unmodified copy of the upstream TollWall fixture file at source commit
`906cbd7c63536ff694f8ae1f1d48d8d27d8db4aa`.

Do not edit it here. When the evaluation contract changes, copy the new file and update the
commit above.

# Webhook signature test vector

`webhook-signature.json` is an unmodified copy of `test/fixtures/webhook-signature.json` in the
TollWall API (SPEC §8) at source commit `47bbaf2d` (TritonAgency/tollwall-api#26). `verifyWebhook`
must accept it unchanged. Do not edit it here.
