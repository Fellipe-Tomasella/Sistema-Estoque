// Cria uma conta do painel de administração (/admin), ou troca a senha de uma que existe (--reset sim).
// Uso: bun src/scripts/create-admin.ts --name "Fulano" --email "fulano@exemplo.com"
//      bun src/scripts/create-admin.ts --reset sim --email "fulano@exemplo.com"
import { services } from '../container'
import { askPassword, fail, readOptions, run } from './cli'

await run(async () => {
  const { name, email, reset } = readOptions(['name', 'email', 'reset'])
  if (!email || (!name && !reset)) fail('Informe --name e --email (ou --reset sim e --email).')
  if (reset) {
    await services.adminAuth.setPassword(email, askPassword())
    console.log('Senha trocada. Entre de novo em /admin.')
    return
  }
  const admin = await services.adminAuth.create({ name: name!, email, password: askPassword() })
  console.log(`Administrador criado: ${admin.name} <${admin.email}>`)
})
