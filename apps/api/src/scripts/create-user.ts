// Cria mais uma conta de acesso em uma empresa (a conta vê tudo daquela loja). Empresa nova: use o painel /admin.
// Uso: bun src/scripts/create-user.ts --company "Jooliv" --name "Maria" --email "maria@exemplo.com"
import { services } from '../container'
import { runInCompany } from '../db/company-context'
import { askPassword, fail, readOptions, run } from './cli'

await run(async () => {
  const { company: wanted, name, email } = readOptions(['company', 'name', 'email'])
  if (!name || !email) fail('Informe --company, --name e --email.')
  const all = await services.directory.all()
  const matches = wanted ? all.filter((c) => c.name.toLowerCase() === wanted.toLowerCase()) : all
  if (matches.length !== 1) fail(`Informe --company com o nome de uma empresa: ${all.map((c) => c.name).join(', ')}.`)
  const company = matches[0]!
  const user = await runInCompany(company, () => services.auth.createUser({ name, email, password: askPassword() }))
  console.log(`Conta criada em ${company.name}: ${user.name} <${user.email}>`)
})
