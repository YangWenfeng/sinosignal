# @sinosignal/cli

Command-line interface for [SinoSignal](https://sinosignal.dev): English release notes from Chinese AI labs, in your terminal.

```bash
git clone https://github.com/YangWenfeng/sinosignal.git && cd sinosignal && npm install
node packages/cli/src/index.js latest --limit 10
node packages/cli/src/index.js search "reasoning" --json
node packages/cli/src/index.js labs
node packages/cli/src/index.js products --company alibaba
node packages/cli/src/index.js release 380
node packages/cli/src/index.js auth set YOUR_SINOSIGNAL_API_KEY
```

See the [repository README](../../README.md) for full documentation. MIT licensed.
