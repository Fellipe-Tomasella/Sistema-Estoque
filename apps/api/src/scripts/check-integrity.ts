// Verifica os invariantes do banco de cada empresa e sai com código 1 se algum falhar.
// Uso: bun src/scripts/check-integrity.ts
import { services } from '../container'
import { runInCompany } from '../db/company-context'
import { run } from './cli'

await run(async () => {
  for (const company of await services.directory.all()) {
    console.log(`\n${company.name}`)
    const checks = await runInCompany(company, () => services.integrity.run())
    for (const check of checks) {
      console.log(`${check.ok ? 'OK   ' : 'FALHA'} ${check.name}`)
      for (const problem of check.problems.slice(0, 20)) console.log('      ', JSON.stringify(problem))
    }
    if (checks.some((check) => !check.ok)) process.exitCode = 1
  }
})
