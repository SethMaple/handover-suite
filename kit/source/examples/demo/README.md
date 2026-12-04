# Demo handover

This directory is a finished example. It was produced by:

```bash
handover-kit init --dir examples/demo --project demo --agent claude-code
handover-kit execute --dir examples/demo --from ../demo-patch.json \
  --next "先补 test/http.test.js 的 429 用例，再跑 node --test" \
  --ratio 0.64 --threshold 0.5 --trigger threshold
```

Read [`.handover/journal.md`](.handover/journal.md) for the 12-section handover,
[`.handover/state.json`](.handover/state.json) for the machine-readable source,
and [`.handover/seed.md`](.handover/seed.md) for the exact first message a new
session receives.

The example is safe to delete.
