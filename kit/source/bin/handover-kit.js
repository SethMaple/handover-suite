#!/usr/bin/env node
import { main } from '../src/cli.js'

main()
  .then((code) => {
    if (typeof code === 'number') process.exitCode = code
  })
  .catch((error) => {
    process.stderr.write(`handover-kit: ${error?.message ?? error}\n`)
    if (process.env.HANDOVER_DEBUG) process.stderr.write(`${error?.stack ?? ''}\n`)
    process.exitCode = 1
  })
